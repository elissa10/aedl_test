import { timeLabel } from './booking-demo.js?v=4';
import { slotsBetween } from './booking-schedule.js';

export function timeStrip(start, end, renderSlot) {
  const slots = slotsBetween(start, end);
  const labels = [...slots, end].filter(slot => slot === start || slot === end || slot % 2 === 0);
  return `<div class="booking-timeline" style="--slot-count:${slots.length}"${end % 2 ? ' data-half-end' : ''}${slots.length > 26 ? ' data-dense' : ''}>
    <div class="hours" aria-hidden="true">${labels.map(slot => {
      const label = timeLabel(slot);
      const compact = slot % 2 ? label : label.split(':')[0];
      return `<span class="hour-tick" style="--at:${(slot - start) / slots.length * 100}%"><span class="hour-desktop">${label}</span><span class="hour-mobile">${compact}</span></span>`;
    }).join('')}</div>
    <div class="slots">${slots.map(slot => renderSlot(slot, slot % 2 === 0 ? 'slot-hour' : '')).join('')}</div>
  </div>`;
}
