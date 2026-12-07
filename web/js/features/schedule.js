import { dangerMenuItem, menuItem } from '../core/action-popover.js';
import { meetingCard, meetingsBetween, dateBadge } from './meetings.js';
import { tr, locale } from '../i18n.js';
import { E, btn, blank, $, toast, homeCardHeader } from '../core/ui.js';
import { END, DAYS, HOURS, weekDate, short, hour } from '../core/dates.js';
import { data, view } from '../core/state.js';
import { action, aiDraft } from '../core/api.js';
import { openModal, field, input, area, val, readFile } from '../core/dialog.js';

function avail(m, w, d, h) {
  const k = weekDate(w, d) + '|' + h;
  return data.overrides[m]?.[k] ?? (data.templates[m] || []).includes(d + '|' + h);
}
const allAvail = (w, d, h) => data.members.every((m) => avail(m, w, d, h));
function heatLevel(count, total) {
  return total ? Math.ceil((count / total) * 4) : 0;
}

function scheduleLegend(common, total) {
  const tones = common ? Array.from({ length: total + 1 }, (_, i) =>
    `<span><i class="availability-tone" data-level="${heatLevel(i, total)}" aria-hidden="true"></i>${i}/${total}</span>`).join('') :
    `<span><i class="free"></i>${tr('가능')}</span><span><i></i>${tr('불가 / 미입력')}</span>
    <span><i class="group-free"></i>${tr('팀 공통 가능')}</span><span><i class="override"></i>${tr('이번 주만 수정')}</span>`;
  return `<div class="calendar-caption"><div class="legend availability-legend">${tones}</div><small>${tr('30분 단위')}</small></div>`;
}

function booked(date, start) {
  return data.meetings.some((m) => m.date === date && m.start < start + .5 && m.end > start);
}

function commonWindows(week) {
  const windows = [];
  for (let day = 0; day < 7 && windows.length < 3; day++) {
    const date = weekDate(week, day);
    if (date > END) break;
    let start = null;
    for (let h = 8; h <= 22; h += .5) {
      if (h < 22 && allAvail(week, day, h) && !booked(date, h)) {
        start ??= h;
      } else if (start !== null) {
        windows.push({ date, day, start, end: h });
        start = null;
        if (windows.length === 3) break;
      }
    }
  }
  return windows;
}

function scheduleAside(week, meetings) {
  const windows = commonWindows(week);
  const configured = data.members.filter((m) => Object.hasOwn(data.templates, m)).length;
  const key = ({ date, start }) => `${date}|${start}`;
  const selected = windows.some((window) => key(window) === view.scheduleWindow);
  const duration = new Intl.NumberFormat(locale, { style: 'unit', unit: 'hour', unitDisplay: 'short' });
  return `<aside class="schedule-aside">
    <section class="schedule-detail" aria-label="${E(tr('팀 공통 가능 시간'))}">
      ${homeCardHeader(tr('팀 공통 가능 시간'), `<small class="schedule-member-count">${configured}/${data.members.length}${tr('명')}</small>`)}
      <div class="schedule-detail-body" data-scroll-area="schedule-windows">
        ${windows.length ? `<fieldset class="schedule-window-options">
          <legend class="figma-visually-hidden">${tr('팀 공통 가능 시간')}</legend>
          ${windows.map((window) => `<label class="schedule-window">
            ${dateBadge(window.date)}
            <span class="schedule-window-time"><strong>${hour(window.start)}–${hour(window.end)}</strong><small>${E(duration.format(window.end - window.start))}</small></span>
            <input type="radio" name="schedule-window" value="${E(key(window))}" ${key(window) === view.scheduleWindow ? 'checked' : ''}>
          </label>`).join('')}
        </fieldset>
        <button type="button" class="primary schedule-book" data-act="book-window" ${selected ? '' : 'disabled'}>${tr('회의 등록')}</button>`
        : blank(tr('선택한 주에 모두 가능한 시간이 없습니다.'))}
      </div>
    </section>
    <section class="schedule-detail">
      ${homeCardHeader(tr('선택한 주 회의'), `<small class="schedule-member-count">${meetings.length}</small>`)}
      <div class="schedule-detail-body" data-scroll-area="schedule-meetings">
        ${meetings.map((m) => meetingCard(m)).join('') || blank(tr('등록된 회의가 없습니다.'))}
      </div>
    </section>
  </aside>`;
}

function schedule() {
  const { actor, week, mode } = view;
  const common = mode === 'common';
  const total = data.members.length;
  const range = short(weekDate(week)) + ' ~ ' + short(weekDate(week, week === 15 ? 4 : 6));
  let slots = '';
  for (const rowHour of HOURS) {
    slots += `<div class="hour">${hour(rowHour)}</div>`;
    for (let d = 0; d < 7; d++) {
      slots += '<div class="split-slot">';
      for (const h of [rowHour, rowHour + .5]) {
        const date = weekDate(week, d);
        const key = date + '|' + h;
        const off = date > END;
        const count = common ? data.members.filter((member) => avail(member, week, d, h)).length : 0;
        const free = !common && avail(actor, week, d, h);
        const groupFree = free && allAvail(week, d, h) && !booked(date, h);
        const override = !common && Object.hasOwn(data.overrides[actor] || {}, key);
        const classes = [
          'slot',
          off ? 'off' : common ? 'availability-tone' : free ? 'free' : '',
          override && 'override',
          groupFree && 'group-free',
        ]
          .filter(Boolean)
          .join(' ');
        const label =
          tr(DAYS[d]) +
          ' ' +
          hour(h) +
          (!off && common
            ? ' · ' + tr('가능한 팀원 수') + ': ' + count + '/' + total
            : free
              ? tr(' 가능')
              : tr(' 불가'));
        const value = off ? '' : common ? count + '/' + total : '';
        slots += `<button type="button" class="${classes}" title="${E(date + ' ' + hour(h) + (common && !off ? ' · ' + count + '/' + total : ''))}" aria-label="${E(label)}"
          ${off ? 'disabled' : common ? `data-level="${heatLevel(count, total)}"` : `aria-pressed="${free}"`}
          data-act="slot" data-id="${E(key)}" data-day="${d}" data-hour="${h}">${value}</button>`;
      }
      slots += '</div>';
    }
  }
  const meetings = meetingsBetween(weekDate(week), weekDate(week, 6));
  const templateControl = btn(tr('시간표 등록'), 'template', '', 'primary');
  const scheduleTools = common ? '' : btn(tr('이번 주 수정 초기화'), 'reset-week');
  const weekLabel = (n) => locale === 'en' ? `Week ${n + 1}` : `${n + 1}주차`;
  return `<div class="schedule-layout"><section class="panel schedule-calendar">
    <div class="calendar-top">
      <div class="calendar-period"><small>${tr('2026학년도 2학기')}</small><h2>${range} ${week === 15 ? tr('· 기말고사') : ''}</h2></div>
      <div class="calendar-controls">
        <div class="calendar-arrows">
          <button type="button" data-act="prev" aria-label="${E(tr('이전 주'))}" ${week === 0 ? 'disabled' : ''}>‹</button>
          <select id="weekSelect" aria-label="${E(tr('주차 선택'))}">${Array.from({ length: 16 }, (_, i) => `<option value="${i}" ${i === week ? 'selected' : ''}>${E(weekLabel(i))}</option>`).join('')}</select>
          <button type="button" data-act="next" aria-label="${E(tr('다음 주'))}" ${week === 15 ? 'disabled' : ''}>›</button>
        </div>
        ${btn(tr('이번 주'), 'current')}
        <div class="calendar-wide-tools">${templateControl}</div>
      </div>
    </div>
    <div class="calendar-options">
      <select id="calendarMode" aria-label="${E(tr('일정 보기'))}"><option value="mine" ${common ? '' : 'selected'}>${tr('내 일정')}</option><option value="common" ${common ? 'selected' : ''}>${tr('팀 공통 가능 시간')}</option></select>
      ${scheduleTools ? `<div class="calendar-controls calendar-wide-tools">${scheduleTools}</div>` : ''}
      <button type="button" class="calendar-mobile-tools" popovertarget="calendar-actions">${tr('시간표 작업')}</button>
      <div class="action-popover" id="calendar-actions" popover><div class="action-popover-body">${menuItem(tr('시간표 등록'), { act: 'template', icon: 'calendar' })}${common ? '' : dangerMenuItem(tr('이번 주 수정 초기화'), { act: 'reset-week', reset: true })}</div></div>
    </div>
    <div class="calendar-wrap" data-scroll-area="calendar"><div class="calendar" style="--calendar-hours: ${HOURS.length}"><div></div>
      ${DAYS.map((d, i) => `<div class="calhead"><b>${tr(d)}</b>${short(weekDate(week, i))}</div>`).join('')}
      ${slots}
    </div></div>
    ${scheduleLegend(common, total)}
  </section>${scheduleAside(week, meetings)}</div>`;
}

function minutes(s) {
  if (!/^\d{1,2}:\d{2}$/.test(s)) return NaN;
  const [hour, minute] = s.split(':').map(Number);
  return hour <= 24 && minute < 60 && (hour !== 24 || minute === 0) ? hour * 60 + minute : NaN;
}

async function recognizeTimetable(file) {
  if (!file || !['image/png', 'image/jpeg', 'image/webp'].includes(file.type))
    throw Error(tr('PNG, JPEG, WEBP 이미지를 선택하세요.'));
  const { result } = await aiDraft('schedule', '', {
    mimeType: file.type,
    data: await readFile(file, 8 * 1024 * 1024),
  });
  const valid = result.events.filter((ev) =>
    Number.isInteger(ev.day) && ev.day >= 0 && ev.day < DAYS.length &&
    minutes(ev.start) < minutes(ev.end)
  );
  if (!valid.length || valid.length !== result.events.length)
    throw Error(tr('수업 시간을 확인할 수 없습니다. 더 선명한 시간표 이미지를 선택하세요.'));
  const slots = [];
  for (let d = 0; d < 7; d++) {
    for (let h = 8; h < 22; h += .5) {
      if (
        !valid.some(
          (ev) => ev.day === d && minutes(ev.start) < (h + .5) * 60 && minutes(ev.end) > h * 60,
        )
      )
        slots.push(d + '|' + h);
    }
  }
  return slots;
}

function templateDialog() {
  openModal(
    tr('내 시간표 등록하기'),
    `<div class="timetable-upload">
      ${field(tr('시간표 이미지'), '<input id="scheduleImage" type="file" accept="image/png,image/jpeg,image/webp" required>')}
      <div role="status" id="scheduleStatus"></div>
    </div>`,
    async () => {
      const picker = $('#scheduleImage');
      const status = $('#scheduleStatus');
      picker.disabled = true;
      status.textContent = tr('시간표 처리 중…');
      try {
        const slots = await recognizeTimetable(picker.files[0]);
        await action('template', { slots, interval: 30 });
        toast(tr('16주 기본 시간표를 저장했습니다.'));
      } finally {
        picker.disabled = false;
        status.textContent = '';
      }
    },
    tr('시간표 등록'),
  );
}
function meetingDialog(date, h) {
  const { week } = view;
  const d = Array.from({ length: 7 }, (_, i) => i).find((i) => weekDate(week, i) === date);
  const isBooked = (start) => booked(date, start);
  let end = h;
  while (end < 22 && allAvail(week, d, end) && !isBooked(end)) end += .5;
  if (isBooked(h)) throw Error(tr('겹치는 회의가 있습니다.'));
  if (end <= h) throw Error(tr('공통 가능 시간이 아닙니다.'));
  openModal(
    tr('회의 등록'),
    field(tr('회의명'), input('mTitle', tr('팀 회의'), 'text', true)) +
    `<p>${E(date)} · ${hour(h)}${tr(' 시작')}</p>` +
    field(
      tr('종료 시간'),
      `<select id="mEnd">${Array.from({ length: (end - h) * 2 }, (_, i) => `<option value="${h + (i + 1) / 2}">${hour(h + (i + 1) / 2)}</option>`).join('')}</select>`,
    ) +
    field(tr('장소'), input('mLocation')) +
    field(tr('회의 전 준비'), area('mPreparation')),
    async () => {
      await action('meeting_save', {
        title: val('mTitle'),
        date,
        start: h,
        end: Number(val('mEnd')),
        location: val('mLocation'),
        preparation: val('mPreparation'),
      });
      toast(tr('회의가 등록되었습니다.'));
    },
  );
}

function editMeetingDetails(meeting) {
  openModal(
    tr('회의 정보 수정'),
    field(tr('회의명'), input('mTitle', meeting.title, 'text', true)) +
    field(tr('장소'), input('mLocation', meeting.location)) +
    field(tr('회의 전 준비'), area('mPreparation', meeting.preparation)),
    async () => {
      await action('meeting_details', {
        id: meeting.id,
        title: val('mTitle'),
        location: val('mLocation'),
        preparation: val('mPreparation'),
      });
      toast(tr('회의 정보가 저장되었습니다.'));
    },
  );
}

export {
  schedule,
  templateDialog,
  meetingDialog,
  editMeetingDetails,
  avail,
  allAvail,
};
