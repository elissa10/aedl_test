export const defaultStart = 0;
export const defaultEnd = 12;
export const firstSlot = -30; // 00:00, relative to the existing 15:00 booking index.
export const lastSlot = 18;   // 24:00.
export const scheduleKey = 'aedl-booking-schedule-v1';
export const bookingKey = 'aedl-booking-preview-v1';
export const weekdays = ['일', '월', '화', '수', '목', '금', '토'];

const scheduleRef = doc(db, 'aedl', 'bookingSchedule');
let schedule = null;
let listening = false;
export function readSchedule() { return schedule; }
export async function initializeSchedule() {
  if (listening) return;
  const snapshot = await getDoc(scheduleRef);
  schedule = snapshot.exists() ? snapshot.data() : null;
  listening = true;
  onSnapshot(scheduleRef, snapshot => {
    schedule = snapshot.exists() ? snapshot.data() : null;
    window.dispatchEvent(new Event('aedl-schedule-changed'));
  }, error => console.error('예약 설정을 불러오지 못했습니다.', error));
}

export function withBookingLock(commit) {
  return navigator.locks ? navigator.locks.request(bookingKey, commit) : Promise.resolve().then(commit);
}

export function saveSchedule(draft) {
  return runTransaction(db, async transaction => {
    const snapshot = await transaction.get(scheduleRef);
    const current = snapshot.exists() ? snapshot.data() : null;
    if ((current?.revision ?? 0) !== draft.revision) {
      throw new Error('다른 탭에서 일정이 변경되었습니다. 새로고침 후 다시 설정해 주세요.');
    }
    const bookings = JSON.parse(localStorage.getItem(bookingKey) || '[]');
    for (const booking of bookings) {
      const override = draft.days[booking.day];
      if (booking.status !== 'confirmed' || !override ||
          JSON.stringify(override) === JSON.stringify(current?.days[booking.day])) continue;
      const { open } = bookingDay(booking.day, draft);
      if (!slotsBetween(booking.start, booking.start + booking.count).every(slot => open.has(slot))) {
        throw new Error('이미 예약된 시간은 차단할 수 없습니다. 날짜별 일정을 확인해 주세요.');
      }
    }
    const updated = { ...draft, revision: draft.revision + 1 };
    transaction.set(scheduleRef, updated);
    schedule = updated;
    return updated;
  });
}

export function slotsBetween(start, end) {
  return Array.from({ length: Math.max(0, end - start) }, (_, index) => start + index);
}

export function bookingDay(day, settings = readSchedule()) {
  const date = new Date(day + 'T12:00:00Z');
  const weekday = date.getUTCDay();
  const dayOfMonth = date.getUTCDate();
  if (!settings) {
    return { start: defaultStart, end: defaultEnd, open: new Set() };
  }

  const override = settings.days[day];
  if (override) {
    const { start, end, blocked } = override;
    return { start, end, open: new Set(slotsBetween(start, end).filter(slot => !blocked.includes(slot))) };
  }

  const week = Math.ceil(dayOfMonth / 7);
  const rules = settings.rules.filter(rule => rule.weekday === weekday && (rule.repeat === 'weekly' || rule.week === week));
  if (!rules.length) return { start: defaultStart, end: defaultEnd, open: new Set() };
  return {
    start: Math.min(...rules.map(rule => rule.start)),
    end: Math.max(...rules.map(rule => rule.end)),
    open: new Set(rules.flatMap(rule => slotsBetween(rule.start, rule.end))),
  };
}
import { db } from './db.js';
import { doc, getDoc, onSnapshot, runTransaction } from 'https://www.gstatic.com/firebasejs/13.4.0/firebase-firestore.js';

