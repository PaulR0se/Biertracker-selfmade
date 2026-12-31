// Quelle für vendor/firebase.js: nur die Teile des Firebase-SDK, die die App braucht.
// Neu bauen mit: npm run build:firebase
export { initializeApp } from "firebase/app";
export {
  browserLocalPersistence, connectAuthEmulator, createUserWithEmailAndPassword, deleteUser, EmailAuthProvider,
  indexedDBLocalPersistence, initializeAuth, onAuthStateChanged, reauthenticateWithCredential, sendPasswordResetEmail,
  signInWithEmailAndPassword, signOut,
} from "firebase/auth";
export {
  clearIndexedDbPersistence, collection, connectFirestoreEmulator, deleteField, doc, getDoc, getDocFromServer, getDocs,
  getDocsFromServer, initializeFirestore, onSnapshot, persistentLocalCache, persistentMultipleTabManager, terminate,
  updateDoc, waitForPendingWrites, writeBatch,
} from "firebase/firestore";
