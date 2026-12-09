import { initializeApp } from 'https://www.gstatic.com/firebasejs/11.10.0/firebase-app.js';
import { getAuth, GoogleAuthProvider, signInWithPopup, onAuthStateChanged } from 'https://www.gstatic.com/firebasejs/11.10.0/firebase-auth.js';
import { getFirestore, doc, runTransaction, serverTimestamp, getDocFromServer, onSnapshot } from 'https://www.gstatic.com/firebasejs/11.10.0/firebase-firestore.js';
import { calendarPatch, timerPatch } from './timer.js?v=firebase-2';

export function connectCloud({ onData, onStatus }) {
  const app = initializeApp({ apiKey: 'AIzaSyAYu4teVOnU2Hzg_ImPRGxMIiCu7gMOwQg', authDomain: 'maxbye-b0852.firebaseapp.com', projectId: 'maxbye-b0852', storageBucket: 'maxbye-b0852.firebasestorage.app', messagingSenderId: '57012876259', appId: '1:57012876259:web:c028eede6f0ddaa015a6d6' });
  const auth = getAuth(app), db = getFirestore(app), target = doc(db, 'calendar', 'calendar');
  const owner = user => user?.email?.toLowerCase() === 'maxbye@gmail.com' && user.emailVerified;
  let ready = false, generation = 0, unsubscribe, busy = false, connectedUID;
  const status = text => onStatus(text, { signedIn: owner(auth.currentUser), ready, busy });
  const normalStatus = () => status(!owner(auth.currentUser) ? 'Sign in to load your timer and calendar.' : !navigator.onLine ? 'Offline. Your timer continues; reconnect to save progress.' : !ready ? 'Loading from Firebase…' : busy ? 'Saving to Firebase…' : 'Saved to Firebase.');
  const fail = error => status(error.code === 'permission-denied' ? 'Firebase access denied. Reconnect to retry.' : 'Could not save to Firebase. Your last confirmed timer is unchanged. Reconnect to retry.');
  function apply(snapshot) { ready = true; onData(snapshot.data() || {}); normalStatus(); }
  async function connect(user) {
    const token = ++generation;
    const keepConfirmed = owner(user) && connectedUID === user.uid;
    connectedUID = owner(user) ? user.uid : undefined;
    unsubscribe?.(); unsubscribe = undefined; ready = false;
    if (!keepConfirmed) onData({});
    normalStatus();
    if (!owner(user)) { if (user) status('Please use your verified maxbye@gmail.com account.'); return; }
    try {
      const snapshot = await getDocFromServer(target);
      if (token !== generation) return;
      apply(snapshot);
      unsubscribe = onSnapshot(target, { includeMetadataChanges: true }, snapshot => {
        if (token !== generation || snapshot.metadata.fromCache || snapshot.metadata.hasPendingWrites) return;
        apply(snapshot);
      }, error => { if (token === generation) { ready = false; fail(error); } });
    } catch (error) { if (token === generation) fail(error); }
  }
  onAuthStateChanged(auth, connect, error => { generation++; ready = false; connectedUID = undefined; unsubscribe?.(); onData({}); fail(error); });
  window.addEventListener('offline', normalStatus);
  window.addEventListener('online', () => void connect(auth.currentUser));
  return {
    get writable() { return owner(auth.currentUser) && ready && navigator.onLine && !busy; },
    async login() {
      try {
        if (owner(auth.currentUser)) { await connect(auth.currentUser); return; }
        const provider = new GoogleAuthProvider();
        provider.setCustomParameters({ prompt: 'select_account', login_hint: 'maxbye@gmail.com' });
        await signInWithPopup(auth, provider);
      } catch (error) { fail(error); }
    },
    async save(session) { return write(current => calendarPatch(current, session)); },
    async updateTimer(change) { return write(current => timerPatch(current, change)); },
  };
  async function write(patchFor) {
      if (!owner(auth.currentUser) || !ready || !navigator.onLine || busy) return false;
      const token = generation, uid = auth.currentUser.uid;
      let failure;
      busy = true; normalStatus();
      try {
        await runTransaction(db, async transaction => {
          const current = await transaction.get(target);
          if (token !== generation || auth.currentUser?.uid !== uid || !owner(auth.currentUser)) throw new Error('Account changed');
          const patch = patchFor(current.data() || {});
          if (patch) transaction.set(target, { ...patch, updatedAt: serverTimestamp() }, { merge: true });
        });
        const confirmed = await getDocFromServer(target);
        if (token !== generation) return false;
        apply(confirmed);
        return true;
      } catch (error) {
        if (token === generation && error.code === 'state-conflict') {
          try {
            const latest = await getDocFromServer(target);
            if (token === generation) apply(latest);
            return false;
          } catch (refreshError) { error = refreshError; }
        }
        failure = error; if (token === generation) ready = false; return false;
      }
      finally { busy = false; if (token === generation) { if (failure) fail(failure); else normalStatus(); } }
  }
}
