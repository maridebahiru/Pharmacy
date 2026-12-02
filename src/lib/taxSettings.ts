import { doc, getDoc, setDoc, serverTimestamp } from 'firebase/firestore';
import { db, handleFirestoreError, OperationType } from './firebase';
import { COLLECTIONS, STORAGE_KEYS } from './collections';

export interface TaxSettings {
  vatEnabled: boolean;
  vatRate: number;
  incomeTaxRate: number;
}

const DEFAULT_TAX_SETTINGS: TaxSettings = {
  vatEnabled: false,
  vatRate: 0,
  incomeTaxRate: 35,
};

export async function getTaxSettings(): Promise<TaxSettings> {
  try {
    const snap = await getDoc(doc(db, COLLECTIONS.SETTINGS, 'tax'));
    if (snap.exists()) {
      const data = snap.data();
      const settings: TaxSettings = {
        vatEnabled: false,
        vatRate: 0,
        incomeTaxRate: Number(data.incomeTaxRate ?? 35),
      };
      try {
        localStorage.setItem(STORAGE_KEYS.TAX_SETTINGS, JSON.stringify(settings));
      } catch {
        // ignore storage errors
      }
      return settings;
    }
  } catch (error) {
    console.warn('Could not read tax settings from Firestore, falling back to local cache:', error);
  }

  try {
    const cached = localStorage.getItem(STORAGE_KEYS.TAX_SETTINGS);
    if (cached) {
      const parsed = JSON.parse(cached);
      return {
        vatEnabled: false,
        vatRate: 0,
        incomeTaxRate: Number(parsed.incomeTaxRate ?? 35),
      };
    }
  } catch {
    // ignore cache errors
  }

  return { ...DEFAULT_TAX_SETTINGS };
}

export async function saveTaxSettings(settings: TaxSettings): Promise<void> {
  const clean: TaxSettings = {
    vatEnabled: false,
    vatRate: 0,
    incomeTaxRate: Math.max(0, Math.min(100, Number(settings.incomeTaxRate) || 0)),
  };

  try {
    await setDoc(doc(db, COLLECTIONS.SETTINGS, 'tax'), {
      ...clean,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `${COLLECTIONS.SETTINGS}/tax`);
  }

  try {
    localStorage.setItem(STORAGE_KEYS.TAX_SETTINGS, JSON.stringify(clean));
    window.dispatchEvent(new CustomEvent('taxSettingsChanged', { detail: clean }));
  } catch {
    // ignore storage errors
  }
}
