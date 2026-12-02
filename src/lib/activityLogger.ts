import { collection, addDoc, serverTimestamp } from 'firebase/firestore';
import { auth, db } from './firebase';
import { COLLECTIONS, STORAGE_KEYS } from './collections';

export interface ActivityLogItem {
  id?: string;
  action: string;
  details: string;
  userId?: string;
  userName: string;
  timestamp: any;
  date?: string;
  metadata?: Record<string, any>;
}

export async function logActivity(
  action: string,
  details: string,
  userOverride?: { uid: string; name: string },
  metadata?: Record<string, any>
): Promise<void> {
  try {
    let userId = userOverride?.uid || auth.currentUser?.uid || '';
    let userName = userOverride?.name || auth.currentUser?.displayName || '';

    if (!userId || !userName) {
      try {
        const savedProfile = localStorage.getItem(STORAGE_KEYS.USER_PROFILE);
        if (savedProfile) {
          const parsed = JSON.parse(savedProfile);
          if (!userId && parsed.uid) userId = parsed.uid;
          if (!userName && parsed.name) userName = parsed.name;
        }
      } catch {
        // ignore storage read errors
      }
    }

    if (!userId) {
      // Unauthenticated writes to activityLogs are rejected by security rules
      return;
    }

    const todayStr = new Date().toISOString().split('T')[0];

    await addDoc(collection(db, COLLECTIONS.ACTIVITY_LOGS), {
      action,
      details,
      userId,
      userName: userName || auth.currentUser?.email || 'Staff',
      timestamp: serverTimestamp(),
      date: todayStr,
      metadata: metadata || {},
    });
  } catch (error) {
    console.error('Activity logging error (non-fatal):', error);
  }
}
