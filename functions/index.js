'use strict';

const { createHash, randomBytes, scrypt, timingSafeEqual } = require('node:crypto');
const { promisify } = require('node:util');
const { initializeApp } = require('firebase-admin/app');
const { FieldValue, Timestamp, getFirestore } = require('firebase-admin/firestore');
const { HttpsError, onCall } = require('firebase-functions/v2/https');

initializeApp();
const db = getFirestore();
const deriveKey = promisify(scrypt);
const activeStatuses = new Set(['pending', 'confirmed']);
const region = 'asia-northeast3';
const hashId = value => createHash('sha256').update(value).digest('hex').slice(0, 32);
const iso = value => value.toDate().toISOString();
const error = (code, message) => { throw new HttpsError(code, message); };

function identifier(value, pattern = /^[a-zA-Z0-9_-]{1,128}$/) {
  if (typeof value !== 'string' || !pattern.test(value)) {
    error('invalid-argument', '예약 번호 또는 시간대를 확인해 주세요.');
  }
  return value;
}

function passwordValue(value) {
  if (typeof value !== 'string' || value.length < 8 || value.length > 64 || !value.trim()) {
    error('invalid-argument', '예약 비밀번호를 8~64자로 입력해 주세요.');
  }
  return value;
}

function applicant(data) {
  const name = typeof data.name === 'string' ? data.name.trim() : '';
  const phone = typeof data.phone === 'string' ? data.phone.replace(/[\s-]/g, '') : '';
  if (!name || name.length > 60) error('invalid-argument', '예약자 이름을 입력해 주세요.');
  if (!/^\d{9,11}$/.test(phone)) error('invalid-argument', '올바른 연락처를 입력해 주세요.');
  return { name, phone };
}

async function passwordMatches(password, secret) {
  if (!secret) return false;
  const expected = Buffer.from(secret.digest, 'hex');
  const actual = await deriveKey(password, secret.salt, 64);
  return expected.length === actual.length && timingSafeEqual(expected, actual);
}

function slotView(doc) {
  const { bookingTypeId, startAt, endAt, capacity, reservedCount } = doc.data();
  return { id: doc.id, bookingTypeId, startAt: iso(startAt), endAt: iso(endAt), capacity, reservedCount, active: true };
}

function bookingView(id, booking) {
  const { bookingTypeId, slotId, title, status, name, phone, startAt, endAt, changeDeadline, cancelDeadline } = booking;
  return { id, bookingTypeId, slotId, title, status, name, phone,
    startAt: iso(startAt), endAt: iso(endAt), changeDeadline: iso(changeDeadline), cancelDeadline: iso(cancelDeadline) };
}

async function catalog() {
  const [types, slots] = await Promise.all([
    db.collection('bookingTypes').where('active', '==', true).get(),
    db.collection('slots').where('active', '==', true).get(),
  ]);
  const bookingTypes = types.docs.map(doc => {
    const { title, description = '', confirmationMode } = doc.data();
    return { id: doc.id, title, description, confirmationMode, active: true };
  });
  const typeIds = new Set(bookingTypes.map(type => type.id));
  return { bookingTypes, slots: slots.docs.filter(doc => typeIds.has(doc.get('bookingTypeId'))).map(slotView) };
}

async function bookableSlot(transaction, typeId, slotId, phone) {
  const slotRef = db.collection('slots').doc(slotId);
  const [typeDoc, slotDoc, reservations] = await Promise.all([
    transaction.get(db.collection('bookingTypes').doc(typeId)),
    transaction.get(slotRef),
    transaction.get(db.collection('bookings').where('slotId', '==', slotId)),
  ]);
  const type = typeDoc.data();
  const slot = slotDoc.data();
  if (!type?.active || !slot?.active || slot.bookingTypeId !== typeId ||
      slot.startAt.toMillis() <= Date.now() || slot.reservedCount >= slot.capacity) {
    error('failed-precondition', '현재 예약할 수 없는 시간대입니다.');
  }
  if (reservations.docs.some(doc => doc.get('phone') === phone && activeStatuses.has(doc.get('status')))) {
    error('already-exists', '동일한 시간대에 이미 신청한 예약이 있습니다.');
  }
  return { type, slot, slotRef };
}

function scheduledFields(type, slot, slotId) {
  return {
    slotId,
    title: type.title,
    startAt: slot.startAt,
    endAt: slot.endAt,
    status: type.confirmationMode === 'auto' ? 'confirmed' : 'pending',
    changeDeadline: Timestamp.fromMillis(slot.startAt.toMillis() - (type.changeCutoffMinutes ?? 60) * 60000),
    cancelDeadline: Timestamp.fromMillis(slot.startAt.toMillis() - (type.cancelCutoffMinutes ?? 60) * 60000),
    updatedAt: FieldValue.serverTimestamp(),
  };
}

async function createBooking(data, uid) {
  const bookingTypeId = identifier(data.bookingTypeId);
  const slotId = identifier(data.slotId);
  const requestId = identifier(data.requestId, /^[a-f0-9]{32}$/);
  const password = passwordValue(data.password);
  const person = applicant(data);
  const id = hashId(JSON.stringify([uid, requestId]));
  const ref = db.collection('bookings').doc(id);
  const secretRef = db.collection('bookingSecrets').doc(id);
  const salt = randomBytes(16).toString('hex');
  const digest = (await deriveKey(password, salt, 64)).toString('hex');

  return db.runTransaction(async transaction => {
    const old = (await transaction.get(ref)).data();
    if (old) {
      const secret = (await transaction.get(secretRef)).data();
      if (old.bookingTypeId !== bookingTypeId || old.slotId !== slotId ||
          old.name !== person.name || old.phone !== person.phone || !await passwordMatches(password, secret)) {
        error('already-exists', '이미 처리된 신청입니다. 예약 정보를 다시 확인해 주세요.');
      }
      return bookingView(id, old);
    }
    const { type, slot, slotRef } = await bookableSlot(transaction, bookingTypeId, slotId, person.phone);
    const booking = {
      ...person, bookingTypeId, uid, requestId, ...scheduledFields(type, slot, slotId),
      createdAt: FieldValue.serverTimestamp(),
    };
    transaction.create(ref, booking);
    transaction.create(secretRef, { salt, digest });
    transaction.update(slotRef, { reservedCount: FieldValue.increment(1), updatedAt: FieldValue.serverTimestamp() });
    return bookingView(id, booking);
  });
}

async function verifyBooking(data, uid) {
  const id = identifier(data.id, /^[a-f0-9]{32}$/);
  const password = passwordValue(data.password);
  const secretRef = db.collection('bookingSecrets').doc(id);
  const callerLimit = db.collection('bookingAttempts').doc(hashId(uid));
  const secret = await db.runTransaction(async transaction => {
    const [secretDoc, limitDoc] = await Promise.all([transaction.get(secretRef), transaction.get(callerLimit)]);
    const now = Date.now();
    const count = record => record?.windowEnd > now ? record.attempts : 0;
    const caller = limitDoc.data();
    const secret = secretDoc.data();
    if (count(caller) >= 20 || count(secret) >= 10) {
      error('resource-exhausted', '시도 횟수가 많습니다. 잠시 뒤 다시 시도해 주세요.');
    }
    const next = record => ({
      attempts: count(record) + 1,
      windowEnd: record?.windowEnd > now ? record.windowEnd : now + 10 * 60000,
    });
    transaction.set(callerLimit, next(caller));
    if (secret) transaction.update(secretRef, next(secret));
    return secret;
  });

  if (!await passwordMatches(password, secret)) {
    error('permission-denied', '예약번호 또는 비밀번호를 확인해 주세요.');
  }
  return db.collection('bookings').doc(id);
}

async function manageBooking(action, data, uid) {
  const ref = await verifyBooking(data, uid);
  if (action === 'lookup') {
    const doc = await ref.get();
    if (!doc.exists) error('not-found', '예약 정보를 확인할 수 없습니다.');
    return bookingView(ref.id, doc.data());
  }

  return db.runTransaction(async transaction => {
    const booking = (await transaction.get(ref)).data();
    const changing = action === 'change';
    const deadline = changing ? booking?.changeDeadline : booking?.cancelDeadline;
    if (!booking || !activeStatuses.has(booking.status) || deadline.toMillis() <= Date.now()) {
      error('failed-precondition', '예약을 변경하거나 취소할 수 없는 상태입니다.');
    }
    const oldSlotRef = db.collection('slots').doc(booking.slotId);
    let fields = { status: 'cancelled', updatedAt: FieldValue.serverTimestamp() };
    if (changing) {
      const slotId = identifier(data.slotId);
      if (slotId === booking.slotId) error('invalid-argument', '다른 시간대를 선택해 주세요.');
      const { type, slot, slotRef } = await bookableSlot(transaction, booking.bookingTypeId, slotId, booking.phone);
      fields = scheduledFields(type, slot, slotId);
      transaction.update(slotRef, { reservedCount: FieldValue.increment(1), updatedAt: FieldValue.serverTimestamp() });
    }
    transaction.update(oldSlotRef, { reservedCount: FieldValue.increment(-1), updatedAt: FieldValue.serverTimestamp() });
    transaction.update(ref, fields);
    return bookingView(ref.id, { ...booking, ...fields });
  });
}

exports.booking = onCall({ region, maxInstances: 10 }, async request => {
  const data = request.data ?? {};
  if (data.action === 'catalog') return catalog();
  if (!request.auth) error('unauthenticated', '예약 서비스를 이용하려면 인증이 필요합니다.');
  if (data.action === 'create') return createBooking(data, request.auth.uid);
  if (['lookup', 'change', 'cancel'].includes(data.action)) {
    return manageBooking(data.action, data, request.auth.uid);
  }
  error('invalid-argument', '지원하지 않는 예약 작업입니다.');
});
