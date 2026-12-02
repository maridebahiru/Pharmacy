import {
  collection,
  doc,
  runTransaction,
  serverTimestamp,
  addDoc,
} from 'firebase/firestore';
import { db, handleFirestoreError, OperationType } from './firebase';
import { COLLECTIONS } from './collections';
import { logActivity } from './activityLogger';
import {
  Medication,
  MedicationBatch,
  normalizeBatches,
  sortBatchesFEFO,
  getTotalBatchStock,
  getNextActiveBatch,
  getExpiryStatus,
} from './pharmacyUtils';

export interface DispenseCartItem {
  product: Medication;
  quantity: number;
}

interface ProcessMedicationSaleInput {
  cart: DispenseCartItem[];
  buyerName: string;
  customerPhone: string;
  initialDeposit: number;
  paymentMethod: string;
  sentToCashRegister: boolean;
  userProfile: {
    uid: string;
    name: string;
    role: string;
  };
  sourceLabel?: string;
}

export async function processMedicationSale({
  cart,
  buyerName,
  customerPhone,
  initialDeposit,
  paymentMethod,
  sentToCashRegister,
  userProfile,
  sourceLabel = 'POS',
}: ProcessMedicationSaleInput) {
  if (!cart || cart.length === 0) {
    throw new Error('Dispensing cart is empty.');
  }

  const cleanBuyer = buyerName.trim() || 'Walk-in Customer';
  const cleanPhone = customerPhone.trim();
  const todayStr = new Date().toISOString().split('T')[0];

  const dispensedSummary: Array<{
    productId: string;
    productName: string;
    category: string;
    quantity: number;
    unitPrice: number;
    unitCost: number;
    subtotal: number;
    vatAmount: number;
    totalPrice: number;
    batchNumber: string;
    expiryDate: string;
  }> = [];

  try {
    await runTransaction(db, async (transaction) => {
      // 1. Read all medications first (Firestore transaction requirement)
      const medSnapshots = await Promise.all(
        cart.map((item) =>
          transaction.get(doc(db, COLLECTIONS.MEDICATIONS, item.product.id))
        )
      );

      // 2. Validate FEFO non-expired stock and compute deductions
      const updates: Array<{
        ref: ReturnType<typeof doc>;
        updatedBatches: MedicationBatch[];
        newTotalStock: number;
        nextActive: MedicationBatch | null;
      }> = [];

      cart.forEach((item, idx) => {
        const snap = medSnapshots[idx];
        if (!snap.exists()) {
          throw new Error(`Medication "${item.product.drugName || item.product.name}" no longer exists.`);
        }

        const medData = { id: snap.id, ...snap.data() } as Medication;
        const sortedBatches = sortBatchesFEFO(normalizeBatches(medData));

        let remainingToDeduct = Math.max(1, Math.floor(item.quantity));
        const usedBatchNumbers: string[] = [];
        let primaryExpiry = '';

        const updatedBatches = sortedBatches.map((batch) => {
          if (remainingToDeduct <= 0) return batch;
          if (batch.quantity <= 0) return batch;
          if (getExpiryStatus(batch.expiryDate) === 'expired') return batch;

          const take = Math.min(batch.quantity, remainingToDeduct);
          if (take > 0) {
            usedBatchNumbers.push(batch.batchNumber);
            if (!primaryExpiry && batch.expiryDate) {
              primaryExpiry = batch.expiryDate;
            }
            remainingToDeduct -= take;
            return {
              ...batch,
              quantity: batch.quantity - take,
            };
          }
          return batch;
        });

        if (remainingToDeduct > 0) {
          throw new Error(
            `Insufficient non-expired stock for "${medData.drugName || medData.name}". Expired batches cannot be dispensed.`
          );
        }

        const newTotalStock = getTotalBatchStock(updatedBatches);
        const nextActive = getNextActiveBatch(updatedBatches);

        updates.push({
          ref: doc(db, COLLECTIONS.MEDICATIONS, item.product.id),
          updatedBatches,
          newTotalStock,
          nextActive,
        });

        const unitPrice = Number(medData.price || medData.sellingPrice || 0);
        const unitCost = Number(medData.purchasePrice ?? unitPrice * 0.7);
        const subtotal = unitPrice * item.quantity;
        const vatAmount = 0;
        const totalPrice = subtotal;

        dispensedSummary.push({
          productId: medData.id,
          productName: medData.drugName || medData.name,
          category: medData.category || 'Uncategorized',
          quantity: item.quantity,
          unitPrice,
          unitCost,
          subtotal,
          vatAmount,
          totalPrice,
          batchNumber: usedBatchNumbers.join(', ') || medData.batchNumber || 'N/A',
          expiryDate: primaryExpiry || medData.expiryDate || '',
        });
      });

      // 3. Apply stock deductions and write sale records atomically
      updates.forEach((u) => {
        transaction.update(u.ref, {
          batches: u.updatedBatches,
          stock: u.newTotalStock,
          batchNumber: u.nextActive?.batchNumber || u.updatedBatches[0]?.batchNumber || '',
          expiryDate: u.nextActive?.expiryDate || u.updatedBatches[0]?.expiryDate || '',
          updatedAt: serverTimestamp(),
        });
      });

      dispensedSummary.forEach((line) => {
        const saleRef = doc(collection(db, COLLECTIONS.SALES));
        transaction.set(saleRef, {
          productId: line.productId,
          productName: line.productName,
          category: line.category,
          quantity: line.quantity,
          unitPrice: line.unitPrice,
          unitCost: line.unitCost,
          subtotal: line.subtotal,
          vatRate: 0,
          vatAmount: 0,
          totalPrice: line.totalPrice,
          adjustedTotal: line.totalPrice,
          returnedQty: 0,
          refundAmount: 0,
          status: 'completed',
          isDeleted: false,
          paymentMethod,
          sentToCashRegister: Boolean(sentToCashRegister),
          buyerName: cleanBuyer,
          customerPhone: cleanPhone,
          sellerId: userProfile.uid,
          sellerName: userProfile.name,
          batchNumber: line.batchNumber,
          expiryDate: line.expiryDate,
          source: sourceLabel,
          date: todayStr,
          timestamp: serverTimestamp(),
          items: [
            {
              productId: line.productId,
              productName: line.productName,
              quantity: line.quantity,
              unitPrice: line.unitPrice,
              totalPrice: line.totalPrice,
              batchNumber: line.batchNumber,
              expiryDate: line.expiryDate,
              returnedQty: 0,
            },
          ],
        });
      });
    });

    const overallSubtotal = dispensedSummary.reduce((s, l) => s + l.subtotal, 0);
    const overallVat = dispensedSummary.reduce((s, l) => s + l.vatAmount, 0);
    const overallTotal = overallSubtotal + overallVat;

    // Create Accounts Receivable record for Loan / Credit sales
    if (paymentMethod === 'Loan / Credit') {
      const paid = Math.max(0, Math.min(overallTotal, Number(initialDeposit) || 0));
      const balanceRemaining = Math.max(0, overallTotal - paid);
      if (balanceRemaining > 0) {
        const dueDate = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000)
          .toISOString()
          .split('T')[0];

        await addDoc(collection(db, COLLECTIONS.RECEIVABLES), {
          customerName: cleanBuyer,
          customerPhone: cleanPhone || 'N/A',
          productNames: dispensedSummary.map((d) => `${d.productName} (x${d.quantity})`).join(', '),
          totalAmount: overallTotal,
          amountPaid: paid,
          balanceRemaining,
          dueDate,
          status: paid > 0 ? 'Partially Paid' : 'Unpaid',
          sellerId: userProfile.uid,
          createdAt: serverTimestamp(),
          paymentHistory:
            paid > 0
              ? [
                  {
                    amount: paid,
                    paymentMethod: 'Initial Deposit',
                    date: todayStr,
                    notes: 'Down payment at POS checkout',
                  },
                ]
              : [],
        });
      }
    }

    await logActivity(
      'CREATE_SALE',
      `Dispensed ${dispensedSummary.map((i) => `${i.productName} x${i.quantity}`).join(', ')} to ${cleanBuyer} (${paymentMethod}, Total: Br ${overallTotal.toFixed(2)})`,
      { uid: userProfile.uid, name: userProfile.name },
      {
        source: sourceLabel,
        paymentMethod,
        totalAmount: overallTotal,
        itemCount: dispensedSummary.length,
      }
    );

    window.dispatchEvent(new Event('inventory-updated'));

    return {
      items: dispensedSummary.map((l) => ({
        productName: l.productName,
        quantity: l.quantity,
        unitPrice: l.unitPrice,
        totalPrice: l.subtotal,
        batchNumber: l.batchNumber,
        expiryDate: l.expiryDate,
      })),
      buyerName: cleanBuyer,
      sellerName: userProfile.name,
      paymentMethod,
      subtotal: overallSubtotal,
      vatRate: 0,
      vatAmount: 0,
      totalAmount: overallSubtotal,
      timestamp: new Date(),
    };
  } catch (error: any) {
    if (error?.code === 'permission-denied' || String(error?.message).includes('Missing or insufficient permissions')) {
      handleFirestoreError(error, OperationType.WRITE, COLLECTIONS.SALES);
    }
    throw error;
  }
}
