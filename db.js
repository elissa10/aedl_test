import { initializeApp } from 'https://www.gstatic.com/firebasejs/13.4.0/firebase-app.js';
import { getAuth, signInAnonymously, signInWithEmailAndPassword, signOut } from 'https://www.gstatic.com/firebasejs/13.4.0/firebase-auth.js';
import { addDoc, collection, doc, getDocs, getFirestore, query, runTransaction, serverTimestamp, where } from 'https://www.gstatic.com/firebasejs/13.4.0/firebase-firestore.js';

const firebaseConfig = {
    apiKey: "AIzaSyBTpeWENmozkYrGIHHe0kMLGPLYu8pCFqI",
    authDomain: "mytest-3d245.firebaseapp.com",
    projectId: "mytest-3d245",
    storageBucket: "mytest-3d245.firebasestorage.app",
    messagingSenderId: "198647397616",
    appId: "1:198647397616:web:7e07e2cdc1ff00cc71d635",
    measurementId: "G-3L39FSV0F9"
  // apiKey: "AIzaSyC5Kj8_LTQMMAUCD1VN_WUsw9f6mwc5PCo",
  // authDomain: "aedl-bcf39.firebaseapp.com",
  // projectId: "aedl-bcf39",
  // storageBucket: "aedl-bcf39.firebasestorage.app",
  // messagingSenderId: "548720779557",
  // appId: "1:548720779557:web:e04f861cfff0d91f597acc",
  // measurementId: "G-5RDV6JQSLG"
};

const app = initializeApp(firebaseConfig);
const auth = getAuth(app);
const db = getFirestore(app);
export { app, db };

export async function getEditorUser() {
  await auth.authStateReady();
  return auth.currentUser && !auth.currentUser.isAnonymous ? auth.currentUser : null;
}

export async function signInEditor(email, password) {
  return signInWithEmailAndPassword(auth, email, password);
}

export async function signOutEditor() {
  await signOut(auth);
}

export async function createTodo(text) {
  const { user } = await signInAnonymously(auth);
  const document = await addDoc(collection(db, 'todos'), {
    text,
    done: false,
    uid: user.uid,
    createdAt: serverTimestamp(),
  });
  return document.id;
}

async function bookingUser() {
  await auth.authStateReady();
  return auth.currentUser ?? (await signInAnonymously(auth)).user;
}

function activeDocuments(name) {
  return getDocs(query(collection(db, name), where('active', '==', true)));
}

export async function loadBookingCatalog() {
  const [types, slots] = await Promise.all([activeDocuments('bookingTypes'), activeDocuments('slots')]);
  return {
    bookingTypes: types.docs.map(doc => ({ ...doc.data(), id: doc.id })),
    slots: slots.docs.map(doc => {
      const slot = doc.data();
      return { ...slot, id: doc.id, startAt: slot.startAt.toDate().toISOString(), endAt: slot.endAt.toDate().toISOString() };
    }),
  };
}

export async function createBooking({ slotId, name, phone }) {
  const { uid } = await bookingUser();
  const slotRef = doc(db, 'slots', slotId);
  const bookingRef = doc(collection(db, 'bookings'));

  await runTransaction(db, async transaction => {
    const slot = (await transaction.get(slotRef)).data();
    if (!slot?.active || slot.startAt.toMillis() <= Date.now() || slot.reservedCount >= slot.capacity) {
      throw Object.assign(new Error('예약할 수 없는 시간대입니다. 다른 시간을 선택해 주세요.'), { code: 'booking/slot-unavailable' });
    }
    const { bookingTypeId, startAt, endAt } = slot;
    const type = (await transaction.get(doc(db, 'bookingTypes', bookingTypeId))).data();
    if (!type?.active) {
      throw Object.assign(new Error('현재 예약할 수 없는 항목입니다.'), { code: 'booking/slot-unavailable' });
    }
    transaction.set(bookingRef, {
      uid, slotId, bookingTypeId, title: type.title, startAt, endAt, name, phone, status: 'confirmed',
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    transaction.update(slotRef, {
      reservedCount: slot.reservedCount + 1,
      lastBookingId: bookingRef.id,
    });
  });
  return bookingRef.id;
}

export async function loadMyBookings() {
  const { uid } = await bookingUser();
  const snapshot = await getDocs(query(collection(db, 'bookings'), where('uid', '==', uid)));
  return snapshot.docs.map(doc => ({ ...doc.data(), id: doc.id }))
    .sort((a, b) => (b.createdAt?.toMillis() ?? 0) - (a.createdAt?.toMillis() ?? 0));
}
