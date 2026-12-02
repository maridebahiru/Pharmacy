import {
  collection,
  getDocs,
  addDoc,
  updateDoc,
  deleteDoc,
  doc,
  query,
  where,
  writeBatch,
  serverTimestamp,
} from 'firebase/firestore';
import { db, handleFirestoreError, OperationType } from './firebase';
import { COLLECTIONS } from './collections';

const DEFAULT_DOSAGE_CATEGORIES = [
  'Tablet',
  'Capsule',
  'Syrup',
  'Injection',
  'Cream / Ointment',
  'Drops',
  'Inhaler',
  'Suppository',
];

export async function getCategories(): Promise<string[]> {
  try {
    const snapshot = await getDocs(collection(db, COLLECTIONS.CATEGORIES));
    if (snapshot.empty) {
      // Seed defaults if collection is empty
      try {
        const batch = writeBatch(db);
        DEFAULT_DOSAGE_CATEGORIES.forEach((cat) => {
          const ref = doc(collection(db, COLLECTIONS.CATEGORIES));
          batch.set(ref, { name: cat, createdAt: serverTimestamp() });
        });
        await batch.commit();
        return [...DEFAULT_DOSAGE_CATEGORIES].sort((a, b) => a.localeCompare(b));
      } catch {
        return [...DEFAULT_DOSAGE_CATEGORIES].sort((a, b) => a.localeCompare(b));
      }
    }

    const names = snapshot.docs
      .map((d) => String(d.data().name || '').trim())
      .filter(Boolean);
    return Array.from(new Set(names)).sort((a, b) => a.localeCompare(b));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, COLLECTIONS.CATEGORIES);
  }
}

export async function addCategory(name: string): Promise<string> {
  const trimmed = name.trim();
  if (!trimmed) {
    throw new Error('Category name cannot be empty.');
  }

  try {
    const snapshot = await getDocs(collection(db, COLLECTIONS.CATEGORIES));
    const existing = snapshot.docs.find(
      (d) => String(d.data().name || '').trim().toLowerCase() === trimmed.toLowerCase()
    );
    if (existing) {
      return String(existing.data().name).trim();
    }

    await addDoc(collection(db, COLLECTIONS.CATEGORIES), {
      name: trimmed,
      createdAt: serverTimestamp(),
    });

    return trimmed;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, COLLECTIONS.CATEGORIES);
  }
}

export async function updateCategory(oldName: string, newName: string): Promise<void> {
  const trimmedNew = newName.trim();
  if (!trimmedNew) {
    throw new Error('Category name cannot be empty.');
  }

  try {
    const catQuery = query(
      collection(db, COLLECTIONS.CATEGORIES),
      where('name', '==', oldName)
    );
    const catSnap = await getDocs(catQuery);

    for (const d of catSnap.docs) {
      await updateDoc(doc(db, COLLECTIONS.CATEGORIES, d.id), {
        name: trimmedNew,
        updatedAt: serverTimestamp(),
      });
    }

    const medQuery = query(
      collection(db, COLLECTIONS.MEDICATIONS),
      where('category', '==', oldName)
    );
    const medSnap = await getDocs(medQuery);

    if (!medSnap.empty) {
      const batch = writeBatch(db);
      medSnap.docs.forEach((m) => {
        batch.update(doc(db, COLLECTIONS.MEDICATIONS, m.id), {
          category: trimmedNew,
          updatedAt: serverTimestamp(),
        });
      });
      await batch.commit();
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, COLLECTIONS.CATEGORIES);
  }
}

export async function deleteCategory(name: string): Promise<void> {
  try {
    const catQuery = query(
      collection(db, COLLECTIONS.CATEGORIES),
      where('name', '==', name)
    );
    const catSnap = await getDocs(catQuery);

    for (const d of catSnap.docs) {
      await deleteDoc(doc(db, COLLECTIONS.CATEGORIES, d.id));
    }

    const medQuery = query(
      collection(db, COLLECTIONS.MEDICATIONS),
      where('category', '==', name)
    );
    const medSnap = await getDocs(medQuery);

    if (!medSnap.empty) {
      const batch = writeBatch(db);
      medSnap.docs.forEach((m) => {
        batch.update(doc(db, COLLECTIONS.MEDICATIONS, m.id), {
          category: 'Uncategorized',
          updatedAt: serverTimestamp(),
        });
      });
      await batch.commit();
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, COLLECTIONS.CATEGORIES);
  }
}
