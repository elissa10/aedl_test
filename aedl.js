import { bookingDay, bookingKey, initializeSchedule, readSchedule, scheduleKey, weekdays } from './booking-schedule.js';
import { timeStrip } from './booking-timeline.js';
import { createHomeRenderer, defaultHome } from './home-content.js?v=16';
import { loadHome } from './home-storage.js?v=4';
import {
  availableRange, cancelBooking, changeBooking, createBooking, dateKey, dateLabel,
  findBookingsByName, options, readBookings, shiftDate, timeLabel,
} from './booking-demo.js?v=4';

const $ = selector => document.querySelector(selector);
const escape = value => String(value ?? '').replace(/[&<>"']/g, character => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
}[character]));
const dialog = $('#booking');
const cancelDialog = $('#cancel-dialog');
const content = $('#booking-content');
const openButton = $('#open-booking');
const defaultCount = options[0].count;
const actionButton = (action, label) => `<button class="outline" type="button" data-action="${action}">${label}</button>`;
const timeRange = (start, count) => timeLabel(start) + '–' + timeLabel(start + count);

let state;
let working = false;
let description = '';
let descriptionFailed = false;

const renderHome = createHomeRenderer(document);
initializeSchedule().catch(error => console.error('예약 설정을 불러오지 못했습니다.', error));
renderHome(defaultHome());
if (window === window.top) {
  loadHome().then(home => {
    if (home) {
      renderHome(home);
      const target = document.getElementById(location.hash.slice(1));
      if (target?.matches('.photo-page[data-page]')) target.scrollIntoView();
    }
  }).catch(error => console.warn('Saved AEDL layout could not be loaded.', error));
}

fetch('./booking-copy.txt')
  .then(response => {
    if (!response.ok) throw new Error('예약 안내를 불러올 수 없습니다.');
    return response.text();
  })
  .then(text => { description = text.trim(); })
  .catch(() => { descriptionFailed = true; })
  .finally(() => {
    if (dialog.open && state.screen === 'create') updateDescription();
  });

function updateDescription() {
  const paragraph = content.querySelector('.description');
  if (!paragraph) return;
  const text = paragraph.querySelector('#booking-description');
  const toggle = paragraph.querySelector('button');
  toggle.hidden = !description || !state.expanded;
  if (!description) {
    text.textContent = descriptionFailed ? '예약 안내를 불러오지 못했습니다.' : '예약 안내를 불러오는 중입니다.';
    return;
  }
  const words = description.split(/\s+/);
  const setWords = (count, shortened = false) => {
    const parts = document.createDocumentFragment();
    words.slice(0, count).forEach((word, index) => {
      if (index) parts.append(' ');
      const span = document.createElement('span');
      span.className = 'description-word';
      span.textContent = word + (shortened && index === count - 1 ? '…' : '');
      parts.append(span);
    });
    if (shortened) parts.append(' ');
    text.replaceChildren(parts);
  };
  setWords(words.length);
  if (state.expanded) return;

  const maxHeight = parseFloat(getComputedStyle(paragraph).lineHeight) * 2 + 1;
  if (paragraph.getBoundingClientRect().height <= maxHeight) return;
  toggle.hidden = false;

  let lower = 0;
  let upper = words.length - 1;
  while (lower < upper) {
    const middle = Math.ceil((lower + upper) / 2);
    setWords(middle, true);
    if (paragraph.getBoundingClientRect().height <= maxHeight) lower = middle;
    else upper = middle - 1;
  }
  setWords(lower, true);
}

function firstMonth() {
  const today = dateKey();
  const bookings = readBookings();
  const next = Array.from({ length: 60 }, (_, i) => shiftDate(today, i + 1))
    .find(day => hasStart(bookings, day, defaultCount));
  return (next ?? today).slice(0, 7);
}

function reset(screen) {
  state = {
    screen, month: firstMonth(), day: '', start: null, count: defaultCount, expanded: false,
    booking: null, matches: [], lookup: 'view', draft: { name: '', phone: '', password: '' }, lookupName: '',
  };
}

function hasStart(bookings, day, count, except) {
  const settings = readSchedule();
  const now = new Date();
  return [...bookingDay(day, settings).open]
    .some(start => availableRange(bookings, day, start, count, except, now, settings));
}

function calendar(bookings, except) {
  const [year, month] = state.month.split('-').map(Number);
  const first = new Date(Date.UTC(year, month - 1, 1)).getUTCDay();
  const count = new Date(Date.UTC(year, month, 0)).getUTCDate();
  const min = dateKey().slice(0, 7);
  const max = shiftDate(dateKey(), 60).slice(0, 7);
  const days = Array.from({ length: count }, (_, index) => {
    const day = state.month + '-' + String(index + 1).padStart(2, '0');
    return `<button type="button" data-action="day" data-value="${day}" aria-label="${dateLabel(day)}"
      aria-pressed="${day === state.day}" ${hasStart(bookings, day, state.count, except) ? '' : 'disabled'}>${index + 1}</button>`;
  });
  return `<section class="rule-top" aria-label="예약 달력">
    <div class="month-head">
      <button class="plain" type="button" data-action="month" data-value="-1" aria-label="이전 달" ${state.month <= min ? 'disabled' : ''}>‹</button>
      <p aria-live="polite">${year}.${String(month).padStart(2, '0')}</p>
      <button class="plain" type="button" data-action="month" data-value="1" aria-label="다음 달" ${state.month >= max ? 'disabled' : ''}>›</button>
    </div>
    <div class="days">${weekdays.map(day => `<span>${day}</span>`).join('')}${'<span aria-hidden="true"></span>'.repeat(first)}${days.join('')}</div>
  </section>`;
}

function schedule(bookings, editing) {
  if (!state.day) return '<p class="booking-note">예약 날짜를 선택해 주세요.</p>';
  const except = editing ? state.booking.number : null;
  const duration = `<fieldset class="durations"><legend class="sr-only">이용 시간</legend>${options.map(option =>
      `<label><input name="duration" type="radio" value="${option.count}" ${state.count === option.count ? 'checked' : ''}>${option.label}</label>`
    ).join('')}</fieldset><p class="booking-note">상담은 체험수업 수강후에만 가능합니다</p>`;
  const settings = readSchedule();
  const { start: first, end } = bookingDay(state.day, settings);
  const now = new Date();
  const strip = timeStrip(first, end, (start, hourClass) => {
    const selected = state.start !== null && start >= state.start && start < state.start + state.count;
    const enabled = availableRange(bookings, state.day, start, state.count, except, now, settings);
    const unavailable = !availableRange(bookings, state.day, start, 1, except, now, settings);
    const booked = bookings.some(booking => booking.number !== except && booking.day === state.day &&
      booking.status === 'confirmed' && start >= booking.start && start < booking.start + booking.count);
    const label = booked ? '예약됨' : unavailable ? '예약 불가' : enabled ? '시작' : '선택한 이용 시간으로 시작할 수 없음';
    return `<button type="button" data-action="time" data-value="${start}" class="${hourClass}${unavailable ? ' unavailable' : ''}${booked ? ' booked' : ''}"
      aria-label="${timeLabel(start)} ${label}" aria-pressed="${selected}" ${enabled ? '' : 'disabled'}>${booked ? '<span aria-hidden="true"></span>' : ''}</button>`;
  });
  return `<section class="schedule rule-top" aria-label="이용 시간">
    <p>${dateLabel(state.day)}</p>${duration}
    <div>
      ${strip}
      <p class="time-label" aria-live="polite">${state.start === null ? '' : timeRange(state.start, state.count)}</p>
    </div>
  </section>`;
}

function formScreen(editing) {
  const bookings = readBookings();
  const intro = editing
    ? '<p class="change-tag"><span>예약 변경중입니다</span></p>'
    : `<section>
        <div class="category-row"><span>예약 항목</span><button type="button" class="category" aria-pressed="true">체험수업 및 상담</button></div>
        <p class="description"><span id="booking-description"></span>
          <button class="plain" type="button" data-action="description" aria-expanded="${state.expanded}" aria-controls="booking-description">${state.expanded ? '접기' : '더보기'}</button>
        </p>
      </section>`;
  const fields = editing ? '' : `<div class="details-form">
    <label>이름<input class="field" name="name" autocomplete="off" maxlength="60" required value="${escape(state.draft.name)}"></label>
    <label>연락처<input class="field" name="phone" type="tel" inputmode="tel" autocomplete="off" maxlength="20" required value="${escape(state.draft.phone)}"></label>
    <label>예약 비밀번호<input class="field" name="password" type="password" autocomplete="new-password" minlength="4" maxlength="64" required></label>
    <p class="booking-note">테스트 화면입니다. 가상 이름과 연락처를 입력해 주세요.</p>
  </div>`;
  return `<form class="form-stack" data-form="${editing ? 'edit' : 'create'}">
    ${intro}${calendar(bookings, editing ? state.booking.number : null)}
    ${schedule(bookings, editing)}${fields}
    <p class="error" role="alert"></p>
    <div class="popup-actions">
      <button class="outline" type="submit" ${state.start === null ? 'disabled' : ''}>${editing ? '예약 변경하기' : '예약하기'}</button>
      ${editing ? actionButton('cancel', '예약 취소하기') : ''}
    </div>
  </form>`;
}

function lookupScreen() {
  return `<form class="lookup-form" data-form="lookup">
    <p>${state.lookup === 'edit' ? '예약 변경/취소하기' : '예약 확인하기'}</p>
    <label>이름<input class="field" name="name" autocomplete="off" maxlength="60" required value="${escape(state.lookupName)}"></label>
    <label>예약 비밀번호<input class="field" name="password" type="password" autocomplete="current-password" maxlength="64" required></label>
    <p class="error" role="alert"></p>
    <div class="popup-actions"><button class="outline" type="submit">예약 확인하기</button></div>
  </form>`;
}

function bookingMatches() {
  return `<div class="booking-summary">
    <p>확인할 예약을 선택해 주세요.</p>
    <div class="booking-matches">${state.matches.map((booking, index) =>
      `<button class="outline" type="button" data-action="choose-booking" data-value="${index}">
        ${dateLabel(booking.day)} ${timeRange(booking.start, booking.count)}
        · ${booking.status === 'cancelled' ? '취소' : '확정'}<br>${escape(booking.number)}
      </button>`).join('')}</div>
  </div>`;
}

function summary() {
  const { booking, screen } = state;
  const details = `<dl><dt>예약번호</dt><dd>${escape(booking.number)}</dd><dt>이름</dt><dd>${escape(booking.name)}</dd><dt>연락처</dt><dd>${escape(booking.phone)}</dd></dl>`;
  const manage = booking.status === 'confirmed' && booking.day > dateKey()
    ? `<div class="popup-actions">${actionButton('edit', '예약 변경/취소하기')}</div>` : '';
  if (screen === 'view') {
    return `<div class="booking-summary"><p>${booking.status === 'cancelled' ? '취소된 예약입니다.' : '예약 확인'}</p><dl>
      <dt>예약 항목</dt><dd>${options.find(option => option.count === booking.count)?.label ?? ''}</dd>
      <dt>예약 날짜</dt><dd>${dateLabel(booking.day)}</dd>
      <dt>시간</dt><dd>${timeRange(booking.start, booking.count)}</dd>
    </dl>${details}${manage}</div>`;
  }
  if (screen === 'cancelled') return `<div class="booking-summary"><p>예약이 취소되었습니다.</p>${details}</div>`;
  return `<div class="booking-summary">
    <p>${dateLabel(booking.day)} ${timeRange(booking.start, booking.count)}에<br>예약이 ${screen === 'changed' ? '변경' : '완료'}되었습니다.</p>
    ${details}<p>예약시 남기신 연락처로 연락드립니다.</p>${manage}
  </div>`;
}

function render(focusTarget) {
  const previousScroll = dialog.scrollTop;
  if (state.screen === 'menu') {
    content.innerHTML = `<div class="booking-menu">
      ${actionButton('create', '예약하기')}
      ${actionButton('find-edit', '예약 변경/취소하기')}
      ${actionButton('find-view', '예약 확인하기')}
    </div>`;
  } else if (state.screen === 'lookup') {
    content.innerHTML = lookupScreen();
  } else if (state.screen === 'matches') {
    content.innerHTML = bookingMatches();
  } else if (['create', 'edit'].includes(state.screen)) {
    content.innerHTML = formScreen(state.screen === 'edit');
    updateDescription();
    const password = content.querySelector('[data-form="create"] [name="password"]');
    if (password) password.value = state.draft.password;
    const tag = content.querySelector('.change-tag > span');
    if (tag) tag.style.setProperty('--change-distance', Math.max(0, tag.parentElement.clientWidth - tag.offsetWidth) + 'px');
  } else {
    content.innerHTML = summary();
  }
  dialog.scrollTop = focusTarget ? previousScroll : 0;
  if (focusTarget) {
    const node = content.querySelector(focusTarget);
    if (node && !node.disabled) node.focus({ preventScroll: true });
  }
}

function openBooking() {
  if (dialog.open) return;
  reset('menu');
  render();
  dialog.showModal();
  dialog.scrollTop = 0;
}

function openEdit() {
  if (state.booking.status !== 'confirmed' || state.booking.day <= dateKey()) return;
  state.screen = 'edit';
  state.day = state.booking.day;
  state.month = state.day.slice(0, 7);
  state.count = state.booking.count;
  state.start = null;
  render();
}

function showBooking(booking) {
  state.booking = booking;
  state.screen = 'view';
  if (state.lookup === 'edit' && booking.status === 'confirmed' && booking.day > dateKey()) {
    openEdit();
  } else {
    render();
  }
}

function showError(message) {
  const error = $('.error');
  if (error) {
    error.textContent = message;
    error.scrollIntoView({ block: 'nearest' });
  }
}

openButton.addEventListener('click', openBooking);
dialog.addEventListener('close', () => {
  if (dialog.open) return;
  if (location.hash === '#booking') history.replaceState(null, '', location.pathname + location.search);
  state = null;
  const trigger = openButton.closest('[hidden]') ? $('#menu-header a[href="#booking"]') : openButton;
  trigger?.focus({ preventScroll: true });
});
dialog.addEventListener('cancel', event => { if (working) event.preventDefault(); });

function syncRoute() {
  if (location.hash === '#booking') openBooking();
  if (['#notice', '#calendar', '#login', '#admin', '#reservation'].some(route =>
    location.hash === route || location.hash.startsWith(route + '/'))) {
    location.replace('./previous.html' + location.hash);
  }
  if (location.hash === '#about') $('#info').scrollIntoView();
}
window.addEventListener('hashchange', syncRoute);
window.addEventListener('storage', event => {
  if ((event.key !== bookingKey && event.key !== scheduleKey) || !dialog.open || working ||
      !['create', 'edit'].includes(state?.screen)) return;
  const except = state.screen === 'edit' ? state.booking.number : null;
  if (state.start !== null && !availableRange(readBookings(), state.day, state.start, state.count, except)) {
    state.start = null;
  }
  render();
});
window.addEventListener('aedl-schedule-changed', () => {
  if (!dialog.open || working || !['create', 'edit'].includes(state?.screen)) return;
  const except = state.screen === 'edit' ? state.booking.number : null;
  if (state.start !== null && !availableRange(readBookings(), state.day, state.start, state.count, except)) state.start = null;
  render();
});
window.addEventListener('resize', () => {
  if (dialog.open && state?.screen === 'create') updateDescription();
});
syncRoute();

dialog.addEventListener('click', event => {
  const button = event.target.closest('[data-action]');
  if (!button || working) return;
  const { action, value } = button.dataset;
  if (action === 'close') dialog.close();
  if (action === 'create') { reset('create'); render(); }
  if (action === 'find-view' || action === 'find-edit') {
    state.screen = 'lookup';
    state.lookup = action === 'find-edit' ? 'edit' : 'view';
    render();
    $('[data-form="lookup"] [name="name"]').focus();
  }
  if (action === 'description') {
    state.expanded = !state.expanded;
    render('[data-action="description"]');
  }
  if (action === 'month') {
    const [year, month] = state.month.split('-').map(Number);
    state.month = new Date(Date.UTC(year, month - 1 + Number(value), 1)).toISOString().slice(0, 7);
    state.day = '';
    state.start = null;
    render(`[data-action="month"][data-value="${value}"]`);
  }
  if (action === 'day') {
    state.day = value;
    state.start = null;
    render(`[data-action="day"][data-value="${value}"]`);
  }
  if (action === 'time') {
    state.start = Number(value);
    render(`[data-action="time"][data-value="${value}"]`);
  }
  if (action === 'edit') openEdit();
  if (action === 'choose-booking') showBooking(state.matches[Number(value)]);
  if (action === 'cancel') cancelDialog.showModal();
});

content.addEventListener('input', event => {
  const { name, value } = event.target;
  if (event.target.form?.dataset.form === 'create' && Object.hasOwn(state.draft, name)) {
    state.draft[name] = value;
  }
});

content.addEventListener('change', event => {
  if (event.target.name !== 'duration' || working) return;
  state.count = Number(event.target.value);
  state.start = null;
  render(`[name="duration"][value="${state.count}"]`);
});

content.addEventListener('submit', async event => {
  event.preventDefault();
  if (working) return;
  const form = event.target;
  const kind = form.dataset.form;
  const data = new FormData(form);
  const submit = form.querySelector('[type="submit"]');
  working = true;
  submit.disabled = true;
  try {
    if (kind === 'create') {
      const name = String(data.get('name')).trim();
      const phone = String(data.get('phone')).replace(/[\s-]/g, '');
      const password = String(data.get('password'));
      if (!name) throw new Error('이름을 입력해 주세요.');
      if (!/^\d{9,11}$/.test(phone)) throw new Error('연락처를 확인해 주세요.');
      if (password.trim().length < 4) throw new Error('예약 비밀번호를 4자 이상 입력해 주세요.');
      state.booking = await createBooking({ day: state.day, start: state.start, count: state.count, name, phone, password });
      state.draft.password = '';
      state.screen = 'complete';
    } else if (kind === 'lookup') {
      state.lookupName = String(data.get('name')).trim();
      state.matches = await findBookingsByName(state.lookupName, String(data.get('password')));
      if (state.matches.length === 1) {
        showBooking(state.matches[0]);
        return;
      }
      state.screen = 'matches';
    } else if (kind === 'edit') {
      state.booking = await changeBooking(state.booking.number, state.day, state.start, state.count);
      state.screen = 'changed';
    }
    render();
  } catch (error) {
    showError(error.message);
  } finally {
    working = false;
    submit.disabled = false;
  }
});

$('#close-cancel').addEventListener('click', () => { if (!working) cancelDialog.close(); });
cancelDialog.addEventListener('cancel', event => { if (working) event.preventDefault(); });
$('#confirm-cancel').addEventListener('click', async event => {
  if (working) return;
  const button = event.currentTarget;
  working = true;
  button.disabled = true;
  try {
    state.booking = await cancelBooking(state.booking.number);
    state.screen = 'cancelled';
    cancelDialog.close();
    render();
  } catch (error) {
    cancelDialog.close();
    showError(error.message);
  } finally {
    working = false;
    button.disabled = false;
  }
});
