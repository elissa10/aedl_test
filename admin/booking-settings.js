import { dateKey, dateLabel, options, readBookings, timeLabel } from '../booking-demo.js?v=4';
import {
  bookingDay, bookingKey, defaultEnd, defaultStart, firstSlot, lastSlot,
  readSchedule, saveSchedule, scheduleKey, slotsBetween, weekdays,
} from '../booking-schedule.js';
import { timeStrip } from '../booking-timeline.js';

const fields = ['날짜', '시간대', '예약항목', '이름', '연락처', '예약상태'];

function node(tag, value, properties = {}) {
  const element = Object.assign(document.createElement(tag), properties);
  element.textContent = value;
  return element;
}

function preset() {
  return { revision: 0, rules: [], days: {} };
}

export function mountBookingSettings(panel, onDirty) {
  const $ = selector => panel.querySelector(selector);
  const recurring = $('#recurring-form');
  const override = $('#override-form');
  const timeline = $('#admin-timeline');
  const message = $('#booking-settings-message');
  let saved = readSchedule();
  let draft = structuredClone(saved ?? preset());
  let dirty = false;
  let edits = 0;
  let day = dateKey();
  let month = day.slice(0, 7);
  let blocked = new Set();
  let rangeChanged = false;

  function markDirty() {
    dirty = true;
    edits++;
    onDirty();
  }

  function occupiesTime(booking) {
    return booking.status === 'confirmed';
  }

  function occupiedSlots() {
    return new Set(readBookings().filter(booking => booking.day === day && occupiesTime(booking))
      .flatMap(booking => slotsBetween(booking.start, booking.start + booking.count)));
  }

  function setTimes(form, start, end) {
    form.elements.start.value = start;
    form.elements.end.value = end;
  }

  function getTimes(form) {
    return { start: Number(form.elements.start.value), end: Number(form.elements.end.value) };
  }

  for (const form of [recurring, override]) {
    for (const key of ['start', 'end']) {
      const from = firstSlot + Number(key === 'end');
      const to = lastSlot + Number(key === 'end');
      form.elements[key].append(...slotsBetween(from, to).map(slot => new Option(timeLabel(slot), slot)));
    }
  }
  recurring.elements.weekday.append(...weekdays.map((name, index) => new Option(name + '요일', index)));
  recurring.elements.weekday.value = '4';
  setTimes(recurring, defaultStart, defaultEnd);
  recurring.elements.repeat.addEventListener('change', () => {
    $('#recurring-week').hidden = recurring.elements.repeat.value !== 'monthly';
  });

  function setDay(key) {
    day = key;
    const { start, end, open } = bookingDay(day, draft);
    setTimes(override, start, end);
    blocked = new Set(slotsBetween(start, end).filter(slot => !open.has(slot)));
    rangeChanged = false;
    message.textContent = '';
    renderCalendar();
    renderTimeline();
  }

  function renderRecurring() {
    $('#recurring-rules').replaceChildren(...draft.rules.map(rule => {
      const entry = document.createElement('div');
      const frequency = rule.repeat === 'weekly' ? '매주' : '매달 ' + recurring.elements.week.options[rule.week - 1].text;
      const text = frequency + ' ' + weekdays[rule.weekday] + '요일 · ' + timeLabel(rule.start) + '–' + timeLabel(rule.end);
      const remove = node('button', '삭제', { type: 'button' });
      remove.setAttribute('aria-label', text + ' 삭제');
      remove.addEventListener('click', () => {
        draft.rules = draft.rules.filter(item => item.id !== rule.id);
        markDirty();
        renderRecurring();
        setDay(day);
      });
      entry.append(node('span', text), remove);
      return entry;
    }));
  }

  function renderCalendar() {
    const [year, number] = month.split('-').map(Number);
    $('#admin-month-label').textContent = year + '년 ' + number + '월';
    const first = new Date(Date.UTC(year, number - 1, 1)).getUTCDay();
    const days = new Date(Date.UTC(year, number, 0)).getUTCDate();
    const bookedDays = new Set(readBookings().filter(occupiesTime).map(booking => booking.day));
    const header = weekdays.map(name => node('span', name));
    const empty = Array.from({ length: first }, () => node('span', ''));
    const buttons = Array.from({ length: days }, (_, index) => {
      const key = month + '-' + String(index + 1).padStart(2, '0');
      const button = node('button', index + 1, { type: 'button' });
      button.dataset.day = key;
      const scheduled = bookingDay(key, draft).open.size > 0;
      const booked = bookedDays.has(key);
      button.setAttribute('aria-label', [dateLabel(key), scheduled && '예약 열림', booked && '확정 예약 있음'].filter(Boolean).join(', '));
      button.setAttribute('aria-pressed', String(key === day));
      button.toggleAttribute('data-scheduled', scheduled);
      button.toggleAttribute('data-booked', booked);
      return button;
    });
    $('#admin-days').replaceChildren(...header, ...empty, ...buttons);
  }

  function renderTimeline() {
    $('#admin-date-label').textContent = dateLabel(day);
    $('#reset-override').hidden = !draft.days[day];
    const { start, end } = getTimes(override);
    if (end <= start) {
      timeline.textContent = '종료 시간은 시작 시간보다 늦어야 합니다.';
      return;
    }
    const occupied = occupiedSlots();
    timeline.innerHTML = timeStrip(start, end, (slot, hourClass) => {
      const booked = occupied.has(slot);
      const closed = blocked.has(slot);
      const state = booked ? '예약됨' : closed ? '차단됨' : '열림';
      return `<button type="button" data-slot="${slot}" class="${hourClass}${booked || closed ? ' unavailable' : ''}${booked ? ' booked' : ''}"
        aria-label="${timeLabel(slot)} ${state}" aria-pressed="${closed && !booked}" ${booked ? 'disabled' : ''}>${booked ? '<span aria-hidden="true"></span>' : ''}</button>`;
    });
  }

  function renderReservations() {
    const bookings = readBookings().sort((first, second) => first.day.localeCompare(second.day) || first.start - second.start);
    const confirmed = bookings.filter(occupiesTime).length;
    $('#admin-reservation-count').textContent = confirmed + '명';
    const output = $('#admin-reservations');
    if (!bookings.length) {
      output.replaceChildren(node('p', '접수된 예약이 없습니다.'));
      return;
    }
    const values = bookings.map(booking => [
      booking.day.replaceAll('-', '.'),
      timeLabel(booking.start) + '–' + timeLabel(booking.start + booking.count),
      options.find(option => option.count === booking.count)?.label ?? '예약',
      booking.name, booking.phone, booking.status === 'cancelled' ? '취소' : '확정',
    ]);
    const table = node('table', '', { className: 'booking-history-table' });
    const titles = table.createTHead().insertRow();
    titles.append(...fields.map(field => node('th', field, { scope: 'col' })));
    const tableContent = table.createTBody();
    for (const row of values) tableContent.insertRow().append(...row.map(value => node('td', value)));
    const mobile = node('div', '', { className: 'booking-history-mobile' });
    const track = node('div', '', { className: 'booking-history-track' });
    for (const row of values) {
      const entry = document.createElement('article');
      const list = document.createElement('dl');
      fields.forEach((field, index) => {
        const pair = document.createElement('div');
        pair.append(node('dt', field), node('dd', row[index]));
        list.append(pair);
      });
      entry.append(list);
      track.append(entry);
    }
    const navigation = node('div', '', { className: 'booking-history-nav' });
    const previous = node('button', '‹', { type: 'button' });
    previous.setAttribute('aria-label', '이전 예약');
    const next = node('button', '›', { type: 'button' });
    next.setAttribute('aria-label', '다음 예약');
    const count = document.createElement('span');
    function position() {
      return Math.round(track.scrollLeft / (track.clientWidth || 1));
    }
    function counter() {
      const index = position();
      count.textContent = (index + 1) + ' / ' + values.length;
      previous.disabled = index === 0;
      next.disabled = index >= values.length - 1;
    }
    const scroll = direction => track.scrollTo({ left: (position() + direction) * track.clientWidth, behavior: 'smooth' });
    previous.addEventListener('click', () => scroll(-1));
    next.addEventListener('click', () => scroll(1));
    track.addEventListener('scroll', counter, { passive: true });
    counter();
    navigation.append(previous, count, next);
    mobile.append(track, navigation);
    output.replaceChildren(table, mobile);
  }

  function applyDay(start, end, closed) {
    if (end <= start) {
      message.textContent = '종료 시간은 시작 시간보다 늦어야 합니다.';
      return false;
    }
    if ([...occupiedSlots()].some(slot => slot < start || slot >= end)) {
      message.textContent = '이미 예약된 시간은 범위에 포함해 주세요.';
      return false;
    }
    draft.days[day] = { start, end, blocked: [...closed].filter(slot => slot >= start && slot < end).sort((a, b) => a - b) };
    blocked = new Set(draft.days[day].blocked);
    rangeChanged = false;
    markDirty();
    renderCalendar();
    renderTimeline();
    return true;
  }

  recurring.addEventListener('submit', event => {
    event.preventDefault();
    const { start, end } = getTimes(recurring);
    if (end <= start) {
      message.textContent = '종료 시간은 시작 시간보다 늦어야 합니다.';
      return;
    }
    const repeat = recurring.elements.repeat.value;
    const week = repeat === 'monthly' ? Number(recurring.elements.week.value) : null;
    const weekday = Number(recurring.elements.weekday.value);
    if (draft.rules.some(rule => rule.repeat === repeat && rule.week === week && rule.weekday === weekday &&
      rule.start === start && rule.end === end)) {
      message.textContent = '같은 반복 일정이 이미 있습니다.';
      return;
    }
    draft.rules.push({ id: crypto.randomUUID(), repeat, week, weekday, start, end });
    markDirty();
    renderRecurring();
    setDay(day);
    message.textContent = '반복 일정을 추가했습니다. 저장을 누르면 적용됩니다.';
  });

  override.addEventListener('change', () => {
    rangeChanged = true;
    blocked = new Set(draft.days[day]?.blocked ?? []);
    message.textContent = '';
    renderTimeline();
  });
  override.addEventListener('submit', event => {
    event.preventDefault();
    const { start, end } = getTimes(override);
    const closed = !rangeChanged && !draft.days[day] && !bookingDay(day, draft).open.size ? [] : blocked;
    if (applyDay(start, end, closed)) message.textContent = '날짜별 일정을 설정했습니다. 저장을 누르면 적용됩니다.';
  });

  panel.addEventListener('click', event => {
    const button = event.target.closest('button');
    if (!button) return;
    if (button.dataset.month) {
      const [year, number] = month.split('-').map(Number);
      month = new Date(Date.UTC(year, number - 1 + Number(button.dataset.month), 1)).toISOString().slice(0, 7);
      setDay(month + '-01');
    } else if (button.dataset.day) {
      setDay(button.dataset.day);
      panel.querySelector('[data-day="' + day + '"]')?.focus({ preventScroll: true });
    } else if (button.dataset.slot !== undefined) {
      const slot = Number(button.dataset.slot);
      if (occupiedSlots().has(slot)) return;
      const next = new Set(blocked);
      if (!next.delete(slot)) next.add(slot);
      const { start, end } = getTimes(override);
      if (applyDay(start, end, next)) timeline.querySelector('[data-slot="' + slot + '"]')?.focus({ preventScroll: true });
    } else if (button.id === 'reset-override') {
      delete draft.days[day];
      markDirty();
      setDay(day);
      message.textContent = '반복 일정으로 되돌렸습니다. 저장을 누르면 적용됩니다.';
    }
  });

  window.addEventListener('storage', event => {
    if (event.key === bookingKey) {
      renderCalendar();
      renderTimeline();
      renderReservations();
    } else if (event.key === scheduleKey && !dirty) {
      saved = readSchedule();
      draft = structuredClone(saved ?? preset());
      renderRecurring();
      setDay(day);
    }
  });
  window.addEventListener('aedl-schedule-changed', () => {
    if (dirty) return;
    saved = readSchedule();
    draft = structuredClone(saved ?? preset());
    renderRecurring();
    setDay(day);
  });

  new ResizeObserver(() => panel.classList.toggle('narrow', panel.clientWidth > 0 && panel.clientWidth <= 600)).observe(panel);
  renderRecurring();
  setDay(day);
  renderReservations();

  return {
    get dirty() { return dirty; },
    async save() {
      const submitted = edits;
      saved = await saveSchedule(structuredClone(draft));
      draft.revision = saved.revision;
      dirty = edits !== submitted;
      onDirty();
    },
  };
}
