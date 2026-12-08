import { getApps, initializeApp, type FirebaseApp, type FirebaseOptions } from 'firebase/app';
import { getDatabase, type Database } from 'firebase/database';
import { getFirestore, type Firestore } from 'firebase/firestore';

const projectId = import.meta.env.VITE_FIREBASE_PROJECT_ID;
const databaseURL =
  import.meta.env.VITE_FIREBASE_DATABASE_URL ||
  (projectId ? `https://${projectId}-default-rtdb.firebaseio.com` : undefined);

const firebaseConfig: FirebaseOptions = {
  apiKey: import.meta.env.VITE_FIREBASE_API_KEY,
  authDomain: import.meta.env.VITE_FIREBASE_AUTH_DOMAIN,
  projectId,
  storageBucket: import.meta.env.VITE_FIREBASE_STORAGE_BUCKET,
  messagingSenderId: import.meta.env.VITE_FIREBASE_MESSAGING_SENDER_ID,
  appId: import.meta.env.VITE_FIREBASE_APP_ID,
  ...(databaseURL ? { databaseURL } : {}),
};

/**
 * Firebase is optional for local-only installs. When the env keys are absent
 * the cloud helpers fall back to the bundled catalog instead of crashing.
 */
export const isFirebaseConfigured = (): boolean =>
  Boolean(firebaseConfig.apiKey && firebaseConfig.projectId && firebaseConfig.appId);

let app: FirebaseApp | null = null;
let firestore: Firestore | null = null;
let rtdb: Database | null = null;

export function getFirebaseApp(): FirebaseApp | null {
  if (!isFirebaseConfigured()) return null;
  if (!app) {
    app = getApps()[0] ?? initializeApp(firebaseConfig);
  }
  return app;
}

export function getFirebaseDb(): Firestore | null {
  if (!isFirebaseConfigured()) return null;
  if (!firestore) {
    const instance = getFirebaseApp();
    if (!instance) return null;
    firestore = getFirestore(instance);
  }
  return firestore;
}

export function getFirebaseRtdb(): Database | null {
  if (!isFirebaseConfigured() || !firebaseConfig.databaseURL) return null;
  if (!rtdb) {
    const instance = getFirebaseApp();
    if (!instance) return null;
    rtdb = getDatabase(instance);
  }
  return rtdb;
}
