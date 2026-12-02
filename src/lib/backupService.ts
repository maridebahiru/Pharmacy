import { collection, doc, getDocs, writeBatch } from 'firebase/firestore';
import { db, handleFirestoreError, OperationType } from './firebase';
import { COLLECTIONS, STORAGE_KEYS } from './collections';

export interface AutoBackupConfig {
  enabled: boolean;
  frequency: 'daily' | 'weekly' | 'monthly';
  lastBackupDate: string | null;
}

export interface BackupDataPayload {
  version: string;
  timestamp: string;
  data: {
    products: any[];
    sales: any[];
    categories: any[];
    expenses: any[];
    payables: any[];
    receivables: any[];
    returns: any[];
    settings?: any[];
  };
}

const DEFAULT_BACKUP_CONFIG: AutoBackupConfig = {
  enabled: false,
  frequency: 'daily',
  lastBackupDate: null,
};

export function getAutoBackupConfig(): AutoBackupConfig {
  try {
    const raw = localStorage.getItem(STORAGE_KEYS.AUTO_BACKUP_CONFIG);
    if (raw) {
      const parsed = JSON.parse(raw);
      return {
        enabled: Boolean(parsed.enabled),
        frequency:
          parsed.frequency === 'weekly' || parsed.frequency === 'monthly'
            ? parsed.frequency
            : 'daily',
        lastBackupDate: parsed.lastBackupDate || null,
      };
    }
  } catch {
    // ignore storage errors
  }
  return { ...DEFAULT_BACKUP_CONFIG };
}

export function saveAutoBackupConfig(config: AutoBackupConfig): void {
  try {
    localStorage.setItem(STORAGE_KEYS.AUTO_BACKUP_CONFIG, JSON.stringify(config));
  } catch {
    // ignore storage errors
  }
}

export async function createFullBackup(downloadJson: boolean = true): Promise<BackupDataPayload> {
  try {
    const [
      medsSnap,
      salesSnap,
      catsSnap,
      expensesSnap,
      payablesSnap,
      receivablesSnap,
      returnsSnap,
      settingsSnap,
    ] = await Promise.all([
      getDocs(collection(db, COLLECTIONS.MEDICATIONS)),
      getDocs(collection(db, COLLECTIONS.SALES)),
      getDocs(collection(db, COLLECTIONS.CATEGORIES)),
      getDocs(collection(db, COLLECTIONS.EXPENSES)),
      getDocs(collection(db, COLLECTIONS.PAYABLES)),
      getDocs(collection(db, COLLECTIONS.RECEIVABLES)),
      getDocs(collection(db, COLLECTIONS.RETURNS)),
      getDocs(collection(db, COLLECTIONS.SETTINGS)),
    ]);

    const mapSnap = (snap: any) =>
      snap.docs.map((d: any) => ({ id: d.id, ...d.data() }));

    const payload: BackupDataPayload = {
      version: '1.0',
      timestamp: new Date().toISOString(),
      data: {
        products: mapSnap(medsSnap),
        sales: mapSnap(salesSnap),
        categories: mapSnap(catsSnap),
        expenses: mapSnap(expensesSnap),
        payables: mapSnap(payablesSnap),
        receivables: mapSnap(receivablesSnap),
        returns: mapSnap(returnsSnap),
        settings: mapSnap(settingsSnap),
      },
    };

    if (downloadJson) {
      const blob = new Blob([JSON.stringify(payload, null, 2)], {
        type: 'application/json',
      });
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = `pharmacy_backup_${new Date().toISOString().split('T')[0]}.json`;
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      URL.revokeObjectURL(url);
    }

    return payload;
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, 'backup_export');
  }
}

export async function restoreBackupData(
  payload: BackupDataPayload
): Promise<{ details: string }> {
  if (!payload?.data) {
    throw new Error('Invalid backup payload.');
  }

  const collectionMap: Array<{ key: keyof BackupDataPayload['data']; col: string }> = [
    { key: 'products', col: COLLECTIONS.MEDICATIONS },
    { key: 'categories', col: COLLECTIONS.CATEGORIES },
    { key: 'sales', col: COLLECTIONS.SALES },
    { key: 'expenses', col: COLLECTIONS.EXPENSES },
    { key: 'payables', col: COLLECTIONS.PAYABLES },
    { key: 'receivables', col: COLLECTIONS.RECEIVABLES },
    { key: 'returns', col: COLLECTIONS.RETURNS },
    { key: 'settings', col: COLLECTIONS.SETTINGS },
  ];

  let restoredCount = 0;

  try {
    for (const mapping of collectionMap) {
      const records = payload.data[mapping.key];
      if (!Array.isArray(records) || records.length === 0) continue;

      const chunkSize = 400;
      for (let i = 0; i < records.length; i += chunkSize) {
        const chunk = records.slice(i, i + chunkSize);
        const batch = writeBatch(db);
        chunk.forEach((rec) => {
          const { id, ...rest } = rec;
          const ref = id
            ? doc(db, mapping.col, String(id))
            : doc(collection(db, mapping.col));
          batch.set(ref, rest, { merge: true });
          restoredCount++;
        });
        await batch.commit();
      }
    }

    window.dispatchEvent(new Event('inventory-updated'));
    return {
      details: `Restored ${restoredCount} record(s) from backup dated ${new Date(payload.timestamp).toLocaleDateString()}.`,
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, 'backup_restore');
  }
}

export async function checkAndTriggerAutoBackup(): Promise<void> {
  const config = getAutoBackupConfig();
  if (!config.enabled) return;

  const now = Date.now();
  const last = config.lastBackupDate ? new Date(config.lastBackupDate).getTime() : 0;
  const intervalDays =
    config.frequency === 'monthly' ? 30 : config.frequency === 'weekly' ? 7 : 1;
  const intervalMs = intervalDays * 24 * 60 * 60 * 1000;

  if (!last || now - last >= intervalMs) {
    const payload = await createFullBackup(false);
    saveAutoBackupConfig({ ...config, lastBackupDate: payload.timestamp });
  }
}
