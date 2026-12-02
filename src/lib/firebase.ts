import { initializeApp, deleteApp } from 'firebase/app';
import { getAnalytics, isSupported as isAnalyticsSupported } from 'firebase/analytics';
import {
  getAuth,
  createUserWithEmailAndPassword,
  sendEmailVerification,
  updateProfile,
  signOut,
} from 'firebase/auth';
import { getFirestore, doc, getDocFromServer } from 'firebase/firestore';

const firebaseConfig = {
  apiKey: "AIzaSyBkQrmY01wtEuw1l2qV4rvjYPBbvGMVeeo",
  authDomain: "pharmacy-7e0bc.firebaseapp.com",
  projectId: "pharmacy-7e0bc",
  storageBucket: "pharmacy-7e0bc.firebasestorage.app",
  messagingSenderId: "110974720471",
  appId: "1:110974720471:web:f35d0cce053238e7f29392",
  measurementId: "G-XYEBHN5RRD",
};

const app = initializeApp(firebaseConfig);
export const auth = getAuth(app);
export const db = getFirestore(app);
export const activeFirebaseProjectId = firebaseConfig.projectId;

if (typeof window !== 'undefined') {
  isAnalyticsSupported()
    .then((supported) => {
      if (supported) {
        getAnalytics(app);
      }
    })
    .catch(() => undefined);
}

export function formatFirebaseAuthError(err: any): {
  code: string;
  message: string;
  isPasswordDisabled: boolean;
} {
  const code = String(err?.code || '');
  const raw = String(err?.message || '');
  const isPasswordDisabled =
    code === 'auth/operation-not-allowed' ||
    code === 'auth/configuration-not-found' ||
    code === 'auth/admin-restricted-operation' ||
    raw.includes('PASSWORD_LOGIN_DISABLED');

  if (isPasswordDisabled) {
    return {
      code: code || 'PASSWORD_LOGIN_DISABLED',
      isPasswordDisabled: true,
      message: `Email/Password sign-up or login is disabled on Firebase project "${activeFirebaseProjectId}". Enable Email/Password and "Enable create (sign-up)" in Firebase Console → Authentication.`,
    };
  }
  if (code === 'auth/invalid-credential' || code === 'auth/user-not-found' || code === 'auth/wrong-password') {
    return {
      code,
      isPasswordDisabled: false,
      message: 'Invalid email or password. Please verify your credentials or contact your administrator.',
    };
  }
  if (code === 'auth/invalid-email') {
    return {
      code,
      isPasswordDisabled: false,
      message: 'Please enter a valid email address.',
    };
  }
  if (code === 'auth/email-already-in-use') {
    return {
      code,
      isPasswordDisabled: false,
      message: 'This email is already registered in Firebase Authentication.',
    };
  }
  if (code === 'auth/weak-password') {
    return {
      code,
      isPasswordDisabled: false,
      message: 'Password is too weak. Please use at least 6 characters.',
    };
  }
  if (code === 'auth/too-many-requests') {
    return {
      code,
      isPasswordDisabled: false,
      message: 'Too many attempts. Please wait a few minutes and try again.',
    };
  }
  if (code === 'auth/network-request-failed') {
    return {
      code,
      isPasswordDisabled: false,
      message: 'Network error contacting Firebase. Please check your internet connection and try again.',
    };
  }
  return {
    code,
    isPasswordDisabled: false,
    message: raw || 'Authentication failed. Please try again.',
  };
}

/**
 * Creates a Firebase Auth user on a secondary app instance so the current
 * admin session on the primary `auth` instance remains active.
 */
export async function createStaffAuthAccount(
  email: string,
  password: string,
  displayName: string
): Promise<{ uid: string; email: string }> {
  const secondaryAppName = `staff-creator-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  const secondaryApp = initializeApp(firebaseConfig, secondaryAppName);
  const secondaryAuth = getAuth(secondaryApp);

  try {
    const cleanEmail = email.trim();
    const credential = await createUserWithEmailAndPassword(secondaryAuth, cleanEmail, password);
    if (displayName.trim()) {
      await updateProfile(credential.user, { displayName: displayName.trim() }).catch(() => undefined);
    }
    await sendEmailVerification(credential.user).catch(() => undefined);
    return {
      uid: credential.user.uid,
      email: credential.user.email || cleanEmail,
    };
  } finally {
    await signOut(secondaryAuth).catch(() => undefined);
    await deleteApp(secondaryApp).catch(() => undefined);
  }
}

export enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

export interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    userId?: string | null;
    email?: string | null;
    emailVerified?: boolean | null;
    isAnonymous?: boolean | null;
    tenantId?: string | null;
    providerInfo?: {
      providerId?: string | null;
      email?: string | null;
    }[];
  };
}

export function handleFirestoreError(
  error: unknown,
  operationType: OperationType,
  path: string | null
): never {
  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: auth.currentUser?.uid ?? null,
      email: auth.currentUser?.email ?? null,
      emailVerified: auth.currentUser?.emailVerified ?? null,
      isAnonymous: auth.currentUser?.isAnonymous ?? null,
      tenantId: auth.currentUser?.tenantId ?? null,
      providerInfo:
        auth.currentUser?.providerData?.map((provider) => ({
          providerId: provider.providerId,
          email: provider.email,
        })) || [],
    },
    operationType,
    path,
  };
  console.error('Firestore Error: ', JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}

async function testConnection() {
  try {
    await getDocFromServer(doc(db, 'test', 'connection'));
  } catch (error) {
    if (error instanceof Error && error.message.includes('the client is offline')) {
      console.error('Please check your Firebase configuration.');
    }
  }
}

testConnection();

export default app;
