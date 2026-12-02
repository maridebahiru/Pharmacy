export const PHARMACY_UNITS = [
  'Tablet',
  'Capsule',
  'Syrup',
  'Bottle',
  'Vial',
  'Ampoule',
  'Tube',
  'Cream',
  'Drops',
  'Sachet',
  'Box',
  'Strip',
  'Pack',
] as const;

export const DEFAULT_REORDER_LEVEL = 10;
export const EXPIRY_WARNING_DAYS = 90;

export interface MedicationBatch {
  id: string;
  batchNumber: string;
  expiryDate: string;
  quantity: number;
  purchasePrice?: number;
  sellingPrice?: number;
  receivedAt?: string;
}

export interface Medication {
  id: string;
  code?: string;
  name: string;
  drugName?: string;
  genericName?: string;
  category: string;
  manufacturer?: string;
  unit?: string;
  packSize?: string;
  batchNumber?: string;
  expiryDate?: string;
  batches?: MedicationBatch[];
  reorderLevel?: number;
  prescriptionRequired?: boolean;
  storageNotes?: string;
  purchasePrice?: number;
  sellingPrice?: number;
  price: number;
  profitPerUnit?: number;
  interestPercent?: number;
  stock: number;
  createdAt?: any;
  updatedAt?: any;
}

export type ExpiryStatus = 'expired' | 'expiring_soon' | 'valid' | 'unknown';

export interface MedicationDisplayStatus {
  activeBatch: MedicationBatch | null;
  expiryStatus: ExpiryStatus;
  sellableStock: number;
  expiredStock: number;
  expiringSoonStock: number;
  totalStock: number;
  reorderLevel: number;
  isOutOfStock: boolean;
  isLowStock: boolean;
}

export function createBatchId(): string {
  return `batch_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
}

export function normalizeBatches(med: Medication): MedicationBatch[] {
  if (Array.isArray(med.batches) && med.batches.length > 0) {
    return med.batches.map((b, idx) => ({
      id: b.id || `${med.id}_batch_${idx}`,
      batchNumber: b.batchNumber || med.batchNumber || 'DEFAULT',
      expiryDate: b.expiryDate || med.expiryDate || '',
      quantity: Math.max(0, Number(b.quantity) || 0),
      purchasePrice: b.purchasePrice ?? med.purchasePrice,
      sellingPrice: b.sellingPrice ?? med.sellingPrice ?? med.price,
      receivedAt: b.receivedAt,
    }));
  }

  return [
    {
      id: `${med.id}_default_batch`,
      batchNumber: med.batchNumber || 'DEFAULT',
      expiryDate: med.expiryDate || '',
      quantity: Math.max(0, Number(med.stock) || 0),
      purchasePrice: med.purchasePrice,
      sellingPrice: med.sellingPrice ?? med.price,
    },
  ];
}

export function sortBatchesFEFO(batches: MedicationBatch[]): MedicationBatch[] {
  return [...batches].sort((a, b) => {
    const expA = (a.expiryDate || '').trim();
    const expB = (b.expiryDate || '').trim();
    if (!expA && !expB) return 0;
    if (!expA) return 1;
    if (!expB) return -1;
    return expA.localeCompare(expB);
  });
}

export function getTotalBatchStock(batches: MedicationBatch[]): number {
  return batches.reduce((sum, b) => sum + Math.max(0, Number(b.quantity) || 0), 0);
}

export function getDaysUntilExpiry(expiryDate?: string): number | null {
  if (!expiryDate || !expiryDate.trim()) return null;
  const trimmed = expiryDate.trim();
  let expDate: Date;

  if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) {
    const [y, m, d] = trimmed.split('-').map(Number);
    expDate = new Date(y, m - 1, d);
  } else {
    expDate = new Date(trimmed);
  }

  if (isNaN(expDate.getTime())) return null;

  const now = new Date();
  const todayMidnight = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const expMidnight = new Date(expDate.getFullYear(), expDate.getMonth(), expDate.getDate());

  const diffMs = expMidnight.getTime() - todayMidnight.getTime();
  return Math.round(diffMs / (1000 * 60 * 60 * 24));
}

export function getExpiryStatus(
  expiryDate?: string,
  warningDays: number = EXPIRY_WARNING_DAYS
): ExpiryStatus {
  const days = getDaysUntilExpiry(expiryDate);
  if (days === null) return 'unknown';
  if (days <= 0) return 'expired';
  if (days <= warningDays) return 'expiring_soon';
  return 'valid';
}

export function getNextActiveBatch(batches: MedicationBatch[]): MedicationBatch | null {
  const sorted = sortBatchesFEFO(batches);
  const nonExpiredInStock = sorted.find(
    (b) => b.quantity > 0 && getExpiryStatus(b.expiryDate) !== 'expired'
  );
  if (nonExpiredInStock) return nonExpiredInStock;

  const anyInStock = sorted.find((b) => b.quantity > 0);
  if (anyInStock) return anyInStock;

  return sorted[0] || null;
}

export function getMedicationDisplayStatus(med: Medication): MedicationDisplayStatus {
  const batches = sortBatchesFEFO(normalizeBatches(med));
  let sellableStock = 0;
  let expiredStock = 0;
  let expiringSoonStock = 0;

  batches.forEach((b) => {
    const qty = Math.max(0, Number(b.quantity) || 0);
    if (qty <= 0) return;

    const status = getExpiryStatus(b.expiryDate, EXPIRY_WARNING_DAYS);
    if (status === 'expired') {
      expiredStock += qty;
    } else {
      sellableStock += qty;
      if (status === 'expiring_soon') {
        expiringSoonStock += qty;
      }
    }
  });

  const totalStock = sellableStock + expiredStock;
  const activeBatch = getNextActiveBatch(batches);
  const activeStatus = activeBatch ? getExpiryStatus(activeBatch.expiryDate) : 'unknown';

  const expiryStatus: ExpiryStatus =
    sellableStock === 0 && expiredStock > 0 ? 'expired' : activeStatus;

  const reorderLevel = Math.max(0, Number(med.reorderLevel ?? DEFAULT_REORDER_LEVEL) || 0);
  const isOutOfStock = sellableStock <= 0;
  const isLowStock = sellableStock > 0 && sellableStock <= reorderLevel;

  return {
    activeBatch,
    expiryStatus,
    sellableStock,
    expiredStock,
    expiringSoonStock,
    totalStock,
    reorderLevel,
    isOutOfStock,
    isLowStock,
  };
}
