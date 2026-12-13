import { bookingDay, bookingKey as storageKey, readSchedule, slotsBetween, withBookingLock } from './booking-schedule.js';
const clock = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Asia/Seoul', year: 'numeric', month: '2-digit', day: '2-digit',
});
const startTime = 15 * 60;
export const slotCount = 12;
export const options = [
  { label: '체험수업+상담(3시간)', count: 6 },
  { label: '체험수업(2시간)', count: 4 },
  { label: '상담(1시간)', count: 2 },
];

export function dateKey(date = new Date()) {
  return clock.format(date);
}

export function shiftDate(key, days) {
  const date = new Date(key + 'T12:00:00Z');
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

export function dateLabel(key) {
  return new Date(key + 'T12:00:00+09:00').toLocaleDateString('ko-KR', {
    timeZone: 'Asia/Seoul', month: 'long', day: 'numeric', weekday: 'long',
  });
}

export function timeLabel(slot) {
  const minutes = startTime + slot * 30;
  return String(Math.floor(minutes / 60)).padStart(2, '0') + ':' + String(minutes % 60).padStart(2, '0');
}

export function readBookings() {
  const saved = JSON.parse(localStorage.getItem(storageKey) ?? '[]');
  return Array.isArray(saved) ? saved : [];
}

export function availableRange(bookings, day, start, count, except = null, now = new Date(), settings = readSchedule()) {
  if (!day || day <= dateKey(now) || day > shiftDate(dateKey(now), 60) ||
      !Number.isInteger(start) || !Number.isInteger(count) || count < 1 || count > slotCount) return false;
  const { open } = bookingDay(day, settings);
  if (!slotsBetween(start, start + count).every(slot => open.has(slot))) return false;
  return !bookings.some(booking => booking.number !== except
    && booking.status === 'confirmed' && booking.day === day
    && start < booking.start + booking.count && start + count > booking.start);
}

async function digest(password, salt) {
  const bytes = new TextEncoder().encode(salt + ':' + password);
  const hash = await crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(hash), value => value.toString(16).padStart(2, '0')).join('');
}

function newNumber(bookings, day) {
  const used = new Set(bookings.map(booking => booking.number));
  const prefix = 'AEDL-' + day.replaceAll('-', '') + '-';
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';
  const free = [...alphabet].flatMap(first => [...alphabet].map(second => prefix + first + second))
    .filter(number => !used.has(number));
  if (!free.length) throw new Error('이 날짜의 예약번호를 더 발급할 수 없습니다.');
  return free[crypto.getRandomValues(new Uint32Array(1))[0] % free.length];
}

function save(change) {
  const commit = () => {
    const bookings = readBookings();
    const result = change(bookings);
    localStorage.setItem(storageKey, JSON.stringify(bookings));
    return result;
  };
  return withBookingLock(commit);
}

export async function createBooking({ day, start, count, name, phone, password }) {
  const salt = crypto.randomUUID();
  const passwordHash = await digest(password, salt);
  return save(bookings => {
    if (!availableRange(bookings, day, start, count)) throw new Error('선택한 시간은 마감되었습니다. 다른 시간을 선택해 주세요.');
    const booking = {
      number: newNumber(bookings, day), day, start, count, name, phone,
      salt, passwordHash, status: 'confirmed',
    };
    bookings.push(booking);
    return booking;
  });
}

export async function findBookingsByName(name, password) {
  const normalizedName = name.trim().normalize('NFC');
  const sameName = readBookings().filter(booking => booking.name.trim().normalize('NFC') === normalizedName);
  const matches = await Promise.all(sameName.map(async booking =>
    (await digest(password, booking.salt)) === booking.passwordHash ? booking : null
  ));
  const verified = matches.filter(Boolean).reverse();
  if (!verified.length) throw new Error('이름과 예약 비밀번호를 확인해 주세요.');
  return verified;
}

export function changeBooking(number, day, start, count) {
  return save(bookings => {
    const booking = bookings.find(item => item.number === number);
    if (booking?.status !== 'confirmed' || booking.day <= dateKey()) {
      throw new Error('변경할 수 있는 예약이 없습니다.');
    }
    if (!options.some(option => option.count === count)) {
      throw new Error('이용 시간을 선택해 주세요.');
    }
    if (!availableRange(bookings, day, start, count, number)) {
      throw new Error('선택한 시간은 마감되었습니다. 다른 시간을 선택해 주세요.');
    }
    Object.assign(booking, { day, start, count });
    return booking;
  });
}

export function cancelBooking(number) {
  return save(bookings => {
    const booking = bookings.find(item => item.number === number);
    if (booking?.status !== 'confirmed' || booking.day <= dateKey()) {
      throw new Error('취소할 수 있는 예약이 없습니다.');
    }
    booking.status = 'cancelled';
    return booking;
  });
}
