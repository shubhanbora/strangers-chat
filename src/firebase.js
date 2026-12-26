import { initializeApp } from 'firebase/app';
import { getAuth, GoogleAuthProvider } from 'firebase/auth';
import { getFirestore } from 'firebase/firestore';

// Firebase web config is public by design — security comes from firestore.rules,
// never from hiding this key. Values can be overridden with VITE_FIREBASE_* env vars.
const firebaseConfig = {
  apiKey: import.meta.env.VITE_FIREBASE_API_KEY || 'AIzaSyCXN_5YMXqXKgia12fP39Ld0fUj2BLUQBQ',
  authDomain: import.meta.env.VITE_FIREBASE_AUTH_DOMAIN || 'omegle-1e1db.firebaseapp.com',
  projectId: import.meta.env.VITE_FIREBASE_PROJECT_ID || 'omegle-1e1db',
  storageBucket: import.meta.env.VITE_FIREBASE_STORAGE_BUCKET || 'omegle-1e1db.firebasestorage.app',
  messagingSenderId: import.meta.env.VITE_FIREBASE_MESSAGING_SENDER_ID || '238599831432',
  appId: import.meta.env.VITE_FIREBASE_APP_ID || '1:238599831432:web:2559a831013623cbfa843d',
  measurementId: import.meta.env.VITE_FIREBASE_MEASUREMENT_ID || 'G-T5D8VYESH7',
};

export const app = initializeApp(firebaseConfig);
export const auth = getAuth(app);
export const db = getFirestore(app);
export const googleProvider = new GoogleAuthProvider();
