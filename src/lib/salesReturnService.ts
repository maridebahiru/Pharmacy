import {
  collection,
  doc,
  runTransaction,
  serverTimestamp,
} from 'firebase/firestore';
import { db, handleFirestoreError, OperationType } from './firebase';
import { COLLECTIONS } from './collections';
import { logActivity } from './activityLogger';
import {
  Medication,
  normalizeBatches,
  sortBatchesFEFO,
  getTotalBatchStock,
  getNextActiveBatch,
  createBatchId,
} from './pharmacyUtils';

export type ReturnReason = 'damaged' | 'wrong_item' | 'customer_changed_mind' | 'other';

export interface SaleItemData {
  productId: string;
  productName: string;
  quantity: number;
  unitPrice: number;
  returnedQty?: number;
  batchNumber?: string;
  expiryDate?: string;
}

export interface ReturnItemRequest {
  productId: string;
  productName: string;
  quantity: number;
  unitPrice: number;
  restock: boolean;
}

export function extractSaleItems(sale: any): SaleItemData[] {
  if (Array.isArray(sale?.items) && sale.items.length > 0) {
    return sale.items.map((it: any) => ({
      productId: it.productId || sale.productId || '',
      productName: it.productName || sale.productName || 'Unknown Medication',
      quantity: Number(it.quantity) || 0,
      unitPrice: Number(it.unitPrice) || 0,
      returnedQty: Number(it.returnedQty ?? sale.returnedQty ?? 0),
      batchNumber: it.batchNumber || sale.batchNumber,
      expiryDate: it.expiryDate || sale.expiryDate,
    }));
  }

  return [
    {
      productId: sale?.productId || '',
      productName: sale?.productName || 'Unknown Medication',
      quantity: Number(sale?.quantity) || 0,
      unitPrice: Number(sale?.unitPrice) || 0,
      returnedQty: Number(sale?.returnedQty) || 0,
      batchNumber: sale?.batchNumber,
      expiryDate: sale?.expiryDate,
    },
  ];
}

function restoreQuantityToBatches(
  medData: Medication,
  qtyToRestore: number,
  targetBatchNumber?: string,
  fallbackExpiryDate?: string
) {
  const existing = normalizeBatches(medData);
  if (qtyToRestore <= 0) {
    return {
      updatedBatches: existing,
      newStock: getTotalBatchStock(existing),
      nextActive: getNextActiveBatch(existing),
    };
  }

  let matched = false;
  const updated = existing.map((b) => {
    if (!matched && targetBatchNumber && b.batchNumber === targetBatchNumber) {
      matched = true;
      return { ...b, quantity: (Number(b.quantity) || 0) + qtyToRestore };
    }
    return b;
  });

  if (!matched) {
    if (updated.length > 0) {
      updated[0] = {
        ...updated[0],
        quantity: (Number(updated[0].quantity) || 0) + qtyToRestore,
      };
    } else {
      updated.push({
        id: createBatchId(),
        batchNumber: targetBatchNumber || medData.batchNumber || 'RESTOCK',
        expiryDate: fallbackExpiryDate || medData.expiryDate || '',
        quantity: qtyToRestore,
      });
    }
  }

  const sorted = sortBatchesFEFO(updated);
  return {
    updatedBatches: sorted,
    newStock: getTotalBatchStock(sorted),
    nextActive: getNextActiveBatch(sorted),
  };
}

export async function processSaleReturn({
  saleId,
  itemsToReturn,
  reason,
  reasonNote,
  user,
}: {
  saleId: string;
  itemsToReturn: ReturnItemRequest[];
  reason: ReturnReason;
  reasonNote: string;
  user: { uid: string; name: string; role: string };
}): Promise<{ refundAmount: number; status: string; warnings: string[] }> {
  if (user.role !== 'admin') {
    throw new Error('Only administrators are permitted to process returns.');
  }

  const validReturns = itemsToReturn.filter((i) => i.quantity > 0);
  if (validReturns.length === 0) {
    throw new Error('Select at least 1 item quantity to return.');
  }

  const warnings: string[] = [];
  let computedRefund = 0;
  let finalStatus = 'partially_returned';

  try {
    await runTransaction(db, async (transaction) => {
      const saleRef = doc(db, COLLECTIONS.SALES, saleId);
      const saleSnap = await transaction.get(saleRef);

      if (!saleSnap.exists()) {
        throw new Error('Sale transaction not found.');
      }

      const saleData = saleSnap.data();
      if (saleData.isDeleted) {
        throw new Error('Cannot return items from a deleted sale.');
      }

      const currentItems = extractSaleItems({ id: saleSnap.id, ...saleData });
      const vatRate = Number(saleData.vatRate) || 0;

      // Read medication docs that need restocking
      const restockItems = validReturns.filter((i) => i.restock && i.productId);
      const medSnapshots = await Promise.all(
        restockItems.map((it) => transaction.get(doc(db, COLLECTIONS.MEDICATIONS, it.productId)))
      );

      let subtotalRefund = 0;
      const updatedItems = currentItems.map((item) => {
        const req = validReturns.find(
          (r) => (r.productId && r.productId === item.productId) || r.productName === item.productName
        );
        if (!req) return item;

        const alreadyReturned = Number(item.returnedQty) || 0;
        const maxReturnable = Math.max(0, item.quantity - alreadyReturned);
        const returnQty = Math.min(req.quantity, maxReturnable);
        if (returnQty <= 0) {
          throw new Error(`No returnable units remain for ${item.productName}.`);
        }

        subtotalRefund += item.unitPrice * returnQty;
        return {
          ...item,
          returnedQty: alreadyReturned + returnQty,
        };
      });

      computedRefund = subtotalRefund * (1 + vatRate / 100);
      const prevReturnedQty = Number(saleData.returnedQty) || 0;
      const addedReturnedQty = validReturns.reduce((s, r) => s + r.quantity, 0);
      const totalReturnedQty = prevReturnedQty + addedReturnedQty;
      const prevRefundAmount = Number(saleData.refundAmount) || 0;
      const totalRefundAmount = prevRefundAmount + computedRefund;
      const originalTotal = Number(saleData.totalPrice) || 0;
      const adjustedTotal = Math.max(0, originalTotal - totalRefundAmount);

      const allReturned = updatedItems.every((it) => (it.returnedQty || 0) >= it.quantity);
      finalStatus = allReturned ? 'fully_returned' : 'partially_returned';

      // Restock medications
      restockItems.forEach((req, idx) => {
        const medSnap = medSnapshots[idx];
        if (!medSnap.exists()) {
          warnings.push(`Medication "${req.productName}" no longer exists in catalog; stock was not incremented.`);
          return;
        }
        const medData = { id: medSnap.id, ...medSnap.data() } as Medication;
        const saleLine = currentItems.find((ci) => ci.productId === req.productId);
        const restored = restoreQuantityToBatches(
          medData,
          req.quantity,
          saleLine?.batchNumber,
          saleLine?.expiryDate
        );

        transaction.update(doc(db, COLLECTIONS.MEDICATIONS, req.productId), {
          batches: restored.updatedBatches,
          stock: restored.newStock,
          batchNumber: restored.nextActive?.batchNumber || restored.updatedBatches[0]?.batchNumber || '',
          expiryDate: restored.nextActive?.expiryDate || restored.updatedBatches[0]?.expiryDate || '',
          updatedAt: serverTimestamp(),
        });
      });

      transaction.update(saleRef, {
        items: updatedItems,
        returnedQty: totalReturnedQty,
        refundAmount: totalRefundAmount,
        adjustedTotal,
        status: finalStatus,
        updatedAt: serverTimestamp(),
      });

      const quantitiesMap: Record<string, number> = {};
      validReturns.forEach((r) => {
        quantitiesMap[r.productId || r.productName] = r.quantity;
      });

      const anyRestocked = validReturns.some((r) => r.restock);
      const returnRef = doc(collection(db, COLLECTIONS.RETURNS));
      transaction.set(returnRef, {
        saleId,
        items: validReturns.map((r) => ({
          productId: r.productId,
          productName: r.productName,
          quantity: r.quantity,
          unitPrice: r.unitPrice,
          restocked: r.restock,
        })),
        quantities: quantitiesMap,
        refundAmount: computedRefund,
        reason,
        reasonNote: reasonNote || '',
        restocked: anyRestocked,
        date: new Date().toISOString().split('T')[0],
        timestamp: serverTimestamp(),
        processedBy: user.uid,
        processedByName: user.name,
        buyerName: saleData.buyerName || 'Walk-in Customer',
        sellerName: saleData.sellerName || '',
      });
    });

    await logActivity(
      'RETURN_SALE',
      `Processed return for Sale #${saleId.slice(0, 8)}: Refund Br ${computedRefund.toFixed(2)} (${reason})`,
      { uid: user.uid, name: user.name },
      { saleId, refundAmount: computedRefund, reason, status: finalStatus }
    );

    window.dispatchEvent(new Event('inventory-updated'));
    return { refundAmount: computedRefund, status: finalStatus, warnings };
  } catch (error: any) {
    if (error?.code === 'permission-denied' || String(error?.message).includes('Missing or insufficient permissions')) {
      handleFirestoreError(error, OperationType.WRITE, `${COLLECTIONS.SALES}/${saleId}`);
    }
    throw error;
  }
}

export async function deleteSale({
  saleId,
  reason,
  user,
}: {
  saleId: string;
  reason: string;
  user: { uid: string; name: string; role: string };
}): Promise<{ warnings: string[] }> {
  if (user.role !== 'admin') {
    throw new Error('Only administrators can delete sale transactions.');
  }

  const warnings: string[] = [];

  try {
    await runTransaction(db, async (transaction) => {
      const saleRef = doc(db, COLLECTIONS.SALES, saleId);
      const saleSnap = await transaction.get(saleRef);
      if (!saleSnap.exists()) {
        throw new Error('Sale transaction not found.');
      }

      const saleData = saleSnap.data();
      if (saleData.isDeleted) {
        throw new Error('This sale transaction has already been deleted.');
      }

      const items = extractSaleItems({ id: saleSnap.id, ...saleData });
      const itemsToRestore = items
        .map((it) => ({
          ...it,
          toRestore: Math.max(0, (it.quantity || 0) - (it.returnedQty || 0)),
        }))
        .filter((it) => it.toRestore > 0 && it.productId);

      const medSnapshots = await Promise.all(
        itemsToRestore.map((it) =>
          transaction.get(doc(db, COLLECTIONS.MEDICATIONS, it.productId))
        )
      );

      itemsToRestore.forEach((it, idx) => {
        const medSnap = medSnapshots[idx];
        if (!medSnap.exists()) {
          warnings.push(`Medication "${it.productName}" not found; stock could not be restored.`);
          return;
        }

        const medData = { id: medSnap.id, ...medSnap.data() } as Medication;
        const restored = restoreQuantityToBatches(
          medData,
          it.toRestore,
          it.batchNumber,
          it.expiryDate
        );

        transaction.update(doc(db, COLLECTIONS.MEDICATIONS, it.productId), {
          batches: restored.updatedBatches,
          stock: restored.newStock,
          batchNumber: restored.nextActive?.batchNumber || restored.updatedBatches[0]?.batchNumber || '',
          expiryDate: restored.nextActive?.expiryDate || restored.updatedBatches[0]?.expiryDate || '',
          updatedAt: serverTimestamp(),
        });
      });

      transaction.update(saleRef, {
        isDeleted: true,
        status: 'deleted',
        deletedReason: reason,
        deletedBy: user.uid,
        deletedByName: user.name,
        deletedAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    });

    await logActivity(
      'DELETE_SALE',
      `Soft-deleted Sale #${saleId.slice(0, 8)} (Reason: ${reason})`,
      { uid: user.uid, name: user.name },
      { saleId, reason }
    );

    window.dispatchEvent(new Event('inventory-updated'));
    return { warnings };
  } catch (error: any) {
    if (error?.code === 'permission-denied' || String(error?.message).includes('Missing or insufficient permissions')) {
      handleFirestoreError(error, OperationType.DELETE, `${COLLECTIONS.SALES}/${saleId}`);
    }
    throw error;
  }
}
