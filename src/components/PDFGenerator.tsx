import { jsPDF } from 'jspdf';

interface SaleItem {
  productName: string;
  quantity: number;
  unitPrice: number;
  totalPrice: number;
  batchNumber?: string;
  expiryDate?: string;
}

interface SaleData {
  items?: SaleItem[];
  productName?: string;
  quantity?: number;
  unitPrice?: number;
  totalPrice?: number;
  batchNumber?: string;
  expiryDate?: string;
  buyerName: string;
  sellerName?: string;
  timestamp: any;
  subtotal?: number;
  vatRate?: number;
  vatAmount?: number;
  totalAmount?: number;
  paymentMethod?: string;
}

export const generateSaleReceipt = (saleData: SaleData, userProfile: any) => {
  const doc = new jsPDF();

  let saleDate: Date;
  if (!saleData.timestamp) {
    saleDate = new Date();
  } else if (typeof saleData.timestamp?.toDate === 'function') {
    saleDate = saleData.timestamp.toDate();
  } else if (saleData.timestamp instanceof Date) {
    saleDate = saleData.timestamp;
  } else {
    saleDate = new Date(saleData.timestamp);
  }

  // Header
  doc.setFontSize(20);
  doc.text('PHARMACY DISPENSING RECEIPT', 105, 20, { align: 'center' });

  // Pharmacy info
  doc.setFontSize(12);
  doc.text('PHARMACY Managment', 20, 38);
  doc.setFontSize(10);
  doc.text('Licensed Pharmacy & Medication Dispensary', 20, 46);

  // Receipt details
  doc.text(`Receipt Date: ${saleDate.toLocaleDateString()}`, 20, 62);
  doc.text(`Receipt Time: ${saleDate.toLocaleTimeString()}`, 20, 70);
  doc.text(`Dispenser: ${saleData.sellerName || userProfile?.name || 'N/A'}`, 20, 78);
  doc.text(`Patient / Customer: ${saleData.buyerName || 'Walk-in Customer'}`, 20, 86);
  if (saleData.paymentMethod) {
    doc.text(`Payment Method: ${saleData.paymentMethod}`, 20, 94);
  }

  doc.line(20, 102, 190, 102);

  // Medication details header
  doc.setFontSize(12);
  doc.text('DISPENSED MEDICATIONS', 20, 114);

  doc.setFontSize(9);
  doc.text('Medication / Batch', 20, 126);
  doc.text('Qty', 105, 126);
  doc.text('Unit Price', 128, 126);
  doc.text('Total', 162, 126);

  doc.line(20, 130, 190, 130);

  let yPosition = 142;
  let grandTotal = 0;

  if (saleData.items && saleData.items.length > 0) {
    saleData.items.forEach((item) => {
      doc.setFontSize(9.5);
      doc.text(item.productName, 20, yPosition);
      doc.text(item.quantity.toString(), 105, yPosition);
      doc.text(`Br ${item.unitPrice.toFixed(2)}`, 128, yPosition);
      doc.text(`Br ${item.totalPrice.toFixed(2)}`, 162, yPosition);
      grandTotal += item.totalPrice;
      if (item.batchNumber || item.expiryDate) {
        yPosition += 5;
        doc.setFontSize(8);
        doc.text(
          `Batch: ${item.batchNumber || 'N/A'}${item.expiryDate ? ` | Exp: ${item.expiryDate}` : ''}`,
          22,
          yPosition
        );
      }
      yPosition += 10;
    });
  } else {
    doc.setFontSize(9.5);
    doc.text(saleData.productName || '', 20, yPosition);
    doc.text((saleData.quantity || 0).toString(), 105, yPosition);
    doc.text(`Br ${(saleData.unitPrice || 0).toFixed(2)}`, 128, yPosition);
    doc.text(`Br ${(saleData.totalPrice || 0).toFixed(2)}`, 162, yPosition);
    grandTotal = saleData.totalPrice || 0;
    if (saleData.batchNumber || saleData.expiryDate) {
      yPosition += 5;
      doc.setFontSize(8);
      doc.text(
        `Batch: ${saleData.batchNumber || 'N/A'}${saleData.expiryDate ? ` | Exp: ${saleData.expiryDate}` : ''}`,
        22,
        yPosition
      );
    }
    yPosition += 10;
  }

  doc.line(20, yPosition, 190, yPosition);
  yPosition += 12;

  doc.setFontSize(11);
  const subtotal = saleData.subtotal ?? grandTotal;
  const finalTotal = saleData.totalAmount ?? subtotal;

  doc.setFontSize(13);
  doc.text(`TOTAL AMOUNT: Br ${finalTotal.toFixed(2)}`, 105, yPosition + 4, { align: 'center' });

  yPosition += 24;
  doc.setFontSize(10);
  doc.text('Thank you! Wishing you good health.', 105, yPosition, { align: 'center' });
  doc.setFontSize(8.5);
  doc.text('Please follow dosage instructions from your pharmacist/physician.', 105, yPosition + 8, { align: 'center' });

  const filename = `pharmacy_receipt_${Date.now()}.pdf`;
  doc.save(filename);
};
