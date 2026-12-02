import React, { createContext, useContext, useEffect, useState } from 'react';
import {
  User,
  onAuthStateChanged,
  signInWithEmailAndPassword,
  sendEmailVerification,
  signOut,
} from 'firebase/auth';
import { doc, getDoc, setDoc, serverTimestamp } from 'firebase/firestore';
import { auth, db } from '../lib/firebase';
import { logActivity } from '../lib/activityLogger';
import { COLLECTIONS, STORAGE_KEYS } from '../lib/collections';

export const BOOTSTRAP_ADMIN_EMAIL = 'maridebahiru93@gmail.com';

export interface UserProfile {
  uid: string;
  email: string;
  role: 'admin' | 'seller' | 'temporary';
  name: string;
}

interface AuthContextType {
  user: User | null;
  userProfile: UserProfile | null;
  loading: boolean;
  login: (email: string, password: string) => Promise<void>;
  resendVerificationEmail: () => Promise<void>;
  logout: () => Promise<void>;
  refreshUserProfile: () => Promise<void>;
}

const AuthContext = createContext<AuthContextType | undefined>(undefined);

export const useAuth = () => {
  const context = useContext(AuthContext);
  if (context === undefined) {
    throw new Error('useAuth must be used within an AuthProvider');
  }
  return context;
};

export const AuthProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [userProfile, setUserProfileState] = useState<UserProfile | null>(() => {
    try {
      const saved = localStorage.getItem(STORAGE_KEYS.USER_PROFILE);
      if (saved) {
        return JSON.parse(saved);
      }
    } catch {
      // ignore storage errors
    }
    return null;
  });

  const [user, setUser] = useState<User | null>(() => auth.currentUser);
  const [loading, setLoading] = useState(true);

  const setUserProfile = (profile: UserProfile | null) => {
    setUserProfileState(profile);
    try {
      if (profile) {
        localStorage.setItem(STORAGE_KEYS.USER_PROFILE, JSON.stringify(profile));
      } else {
        localStorage.removeItem(STORAGE_KEYS.USER_PROFILE);
      }
    } catch {
      // ignore storage errors
    }
  };

  const createFallbackProfile = (u: User): UserProfile => {
    const fallbackName = u.displayName || u.email?.split('@')[0] || 'Staff';
    const isBootstrapAdmin =
      (u.email || '').trim().toLowerCase() === BOOTSTRAP_ADMIN_EMAIL;
    return {
      uid: u.uid,
      email: u.email || '',
      role: isBootstrapAdmin ? 'admin' : 'seller',
      name: fallbackName,
    };
  };

  const fetchUserProfile = async (userId: string, currentUser?: User) => {
    const activeUser = currentUser || auth.currentUser;
    try {
      const userDoc = await getDoc(doc(db, COLLECTIONS.USERS, userId));
      if (userDoc.exists()) {
        const profileData = userDoc.data() as UserProfile;
        setUserProfile(profileData);
        return profileData;
      }

      // Auto-provision user profile on first verified sign-in
      if (activeUser && activeUser.emailVerified && activeUser.email) {
        const bootstrapProfile = createFallbackProfile(activeUser);
        await setDoc(doc(db, COLLECTIONS.USERS, userId), {
          uid: bootstrapProfile.uid,
          email: bootstrapProfile.email,
          name: bootstrapProfile.name,
          role: bootstrapProfile.role,
          createdAt: serverTimestamp(),
        });
        setUserProfile(bootstrapProfile);
        return bootstrapProfile;
      }
    } catch (error) {
      console.error('Error fetching user profile from Firestore:', error);
    }

    if (activeUser) {
      const fallback = createFallbackProfile(activeUser);
      setUserProfile(fallback);
      return fallback;
    }
    return null;
  };

  const refreshUserProfile = async () => {
    if (auth.currentUser) {
      await auth.currentUser.reload();
      await auth.currentUser.getIdToken(true);
      setUser(auth.currentUser);
      await fetchUserProfile(auth.currentUser.uid, auth.currentUser);
    }
  };

  useEffect(() => {
    let isMounted = true;
    const fallbackTimer = setTimeout(() => {
      if (isMounted) {
        setLoading(false);
      }
    }, 3000);

    const unsubscribe = onAuthStateChanged(
      auth,
      async (u) => {
        try {
          if (u) {
            if (isMounted) setUser(u);
            await fetchUserProfile(u.uid, u);
          } else {
            if (isMounted) {
              setUser(null);
              setUserProfile(null);
            }
          }
        } catch (err) {
          console.error('Auth state initialization error:', err);
        } finally {
          clearTimeout(fallbackTimer);
          if (isMounted) {
            setLoading(false);
          }
        }
      },
      (error) => {
        console.error('Firebase auth listener error:', error);
        clearTimeout(fallbackTimer);
        if (isMounted) {
          setLoading(false);
        }
      }
    );

    return () => {
      isMounted = false;
      clearTimeout(fallbackTimer);
      unsubscribe();
    };
  }, []);

  const login = async (email: string, password: string) => {
    const result = await signInWithEmailAndPassword(auth, email.trim(), password);
    const profile = await fetchUserProfile(result.user.uid, result.user);
    if (result.user.emailVerified) {
      logActivity(
        'LOGIN',
        `User logged in: ${profile?.name || result.user.email} (${profile?.role || 'user'})`,
        {
          uid: result.user.uid,
          name: profile?.name || result.user.email || 'User',
        }
      );
    }
  };

  const resendVerificationEmail = async () => {
    if (!auth.currentUser) {
      throw new Error('No signed-in user to verify.');
    }
    await sendEmailVerification(auth.currentUser);
  };

  const logout = async () => {
    if (userProfile && auth.currentUser?.emailVerified) {
      logActivity('LOGOUT', `User signed out: ${userProfile.name} (${userProfile.role})`, {
        uid: userProfile.uid,
        name: userProfile.name,
      });
    }
    try {
      await signOut(auth);
    } catch (e) {
      console.log('Signout notice:', e);
    }
    setUser(null);
    setUserProfile(null);
  };

  const value = {
    user,
    userProfile,
    loading,
    login,
    resendVerificationEmail,
    logout,
    refreshUserProfile,
  };

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
};
