import { meetingCard, meetingsBetween } from './meetings.js';
import { tr, locale } from '../i18n.js';
import { E, btn, blank, $, toast } from '../core/ui.js';
import { END, DAYS, HOURS, weekDate, short, hour } from '../core/dates.js';
import { data, view } from '../core/state.js';
import { action, aiDraft } from '../core/api.js';
import { openModal, field, input, area, val, readFile, aiButton } from '../core/dialog.js';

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
  const first = windows[0];
  return `<aside class="schedule-aside">
    <section class="schedule-detail" aria-label="${E(tr('팀 공통 가능 시간'))}">
      <h2>${tr('팀 공통 가능 시간')}</h2>
      <div class="schedule-detail-body" data-scroll-area="schedule-windows">
        <p class="muted">${configured}/${data.members.length}${tr('명')} · ${tr('선택한 주')}</p>
        ${first ? `<div class="book-first">
          <span class="tag good">${E(short(first.date))} ${E(tr(DAYS[first.day]))}</span>
          <strong>${hour(first.start)}–${hour(first.end)}</strong>
          <button type="button" class="primary" data-act="book-window" data-id="${E(first.date + '|' + first.start)}" aria-label="${E(tr('회의 등록') + ' ' + hour(first.start) + '–' + hour(first.end))}">${tr('회의 등록')}</button>
        </div>
        ${windows.length > 1 ? `<details class="more-windows"><summary>${tr('다른 가능 시간')}</summary><ul class="common-windows">${windows.slice(1).map((w) => `<li><button type="button" data-act="book-window" data-id="${E(w.date + '|' + w.start)}"><span>${E(short(w.date))} · ${E(tr(DAYS[w.day]))}</span><strong>${hour(w.start)}–${hour(w.end)}</strong></button></li>`).join('')}</ul></details>` : ''}`
        : blank(tr('선택한 주에 모두 가능한 시간이 없습니다.'))}
      </div>
    </section>
    <section class="schedule-detail">
      <h2 class="aside-heading">${tr('선택한 주 회의')} <span class="tag">${meetings.length}</span></h2>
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
          ${off ? 'disabled' : common ? `data-level="${heatLevel(count, total)}"` : ''}
          data-act="slot" data-id="${E(key)}" data-day="${d}" data-hour="${h}">${value}</button>`;
      }
      slots += '</div>';
    }
  }
  const meetings = meetingsBetween(weekDate(week), weekDate(week, 6));
  const templateControl = btn(tr('시간표 등록'), 'template', '', 'primary');
  const scheduleTools = btn(tr('AI 시간표 이미지 가져오기'), 'import', '', 'ai') +
    (common ? '' : btn(tr('이번 주 수정 초기화'), 'reset-week'));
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
      <div class="calendar-controls calendar-wide-tools">${scheduleTools}</div>
      <button type="button" class="calendar-mobile-tools" popovertarget="calendar-actions">${tr('시간표 작업')}</button>
      <div class="action-popover" id="calendar-actions" popover>${templateControl}${scheduleTools}</div>
    </div>
    <div class="calendar-wrap" data-scroll-area="calendar"><div class="calendar" style="--calendar-hours: ${HOURS.length}"><div></div>
      ${DAYS.map((d, i) => `<div class="calhead"><b>${tr(d)}</b>${short(weekDate(week, i))}</div>`).join('')}
      ${slots}
    </div></div>
    ${scheduleLegend(common, total)}
  </section>${scheduleAside(week, meetings)}</div>`;
}

function templateGrid(slots) {
  const selected = new Set(slots);
  return `<div class="template-grid"><div></div>${DAYS.map((d) => `<div class="calhead">${tr(d)}</div>`).join('')}${HOURS.map((h) => `<div class="hour">${hour(h)}</div>` + DAYS.map((d, i) =>
    '<div class="split-slot">' + [h, h + .5].map((start) => {
      const label = `${tr(d)} ${hour(start)} · ${tr('가능')}`;
      const value = `${i}|${start}`;
      return `<label title="${E(label)}"><input type="checkbox" class="template-check" value="${value}" aria-label="${E(label)}" ${selected.has(value) ? 'checked' : ''}></label>`;
    }).join('') + '</div>'
  ).join('')).join('')
    }</div>`;
}
const readTemplate = () =>
  [...document.querySelectorAll('#modalBody .template-check:checked')].map((c) => c.value);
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
  if (!valid.length)
    throw Error(tr('유효한 수업 시간을 찾지 못했습니다. 이미지 또는 수동 입력을 확인하세요.'));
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
  const classes = valid
    .map((ev) => `${tr(DAYS[ev.day])} ${ev.start}–${ev.end} ${ev.title}`)
    .join('\n');
  return { slots, classes, warning: result.warning, skipped: valid.length !== result.events.length };
}

function templateDialog(importAI = false) {
  let ready = !importAI;
  openModal(
    tr(importAI ? 'AI 시간표 가져오기' : '내 시간표 등록하기'),
    `<p class="muted">${tr(view.isSample ? '예시 시간표 변경은 이 프로젝트에만 적용됩니다.' : '시간표와 주별 수정은 같은 계정의 모든 프로젝트에 적용됩니다.')}</p>
      ${importAI ? `<p class="muted">${tr('시간표 이미지는 Gemini로 전송됩니다. 개인정보를 가린 이미지로 테스트하세요.')}</p>
        ${field(tr('시간표 이미지'), '<input id="scheduleImage" type="file" accept="image/png,image/jpeg,image/webp">')}
        <button type="button" class="ai" id="analyzeImage">${tr('AI 분석')}</button>
        <div id="imageResult" aria-live="polite"></div>` : ''}
      <div class="row" style="margin:12px 0">
        <button type="button" class="secondary small" id="allFree">${tr('전체 가능')}</button>
        <button type="button" class="secondary small" id="noneFree">${tr('전체 해제')}</button>
      </div><div id="templateGrid">${templateGrid(data.templates[view.actor] || [])}</div>`,
    async () => {
      if (!ready) throw Error(tr('이미지를 분석하거나 기본 시간표 편집에서 직접 설정하세요.'));
      await action('template', { slots: readTemplate(), interval: 30 });
      toast(tr('16주 기본 시간표를 저장했습니다.'));
    },
  );
  $('#allFree').onclick = () =>
    document.querySelectorAll('#modalBody .template-check').forEach((c) => (c.checked = true));
  $('#noneFree').onclick = () =>
    document.querySelectorAll('#modalBody .template-check').forEach((c) => (c.checked = false));
  if (!importAI) return;
  const image = $('#scheduleImage');
  const save = $('#modalSubmit');
  const result = $('#imageResult');
  save.disabled = true;
  image.onchange = () => {
    ready = false;
    save.disabled = true;
    result.replaceChildren();
    $('#templateGrid').innerHTML = templateGrid(data.templates[view.actor] || []);
    $('#modalError').textContent = '';
  };
  $('#analyzeImage').onclick = (event) =>
    aiButton(event.currentTarget, async (live) => {
      const file = image.files[0];
      ready = false;
      save.disabled = true;
      result.replaceChildren();
      const { slots, classes, warning, skipped } = await recognizeTimetable(file);
      if (!live() || image.files[0] !== file) return;
      const notice = [warning, skipped && tr('일부 시간 형식 오류가 제외되었습니다.'),
        tr('수업 외 시간은 가능으로 표시했습니다. 저장 전에 확인하세요.')].filter(Boolean).join(' ');
      result.innerHTML = `<div class="notice"><p>${E(classes)}</p><small>${E(notice)}</small></div>`;
      $('#templateGrid').innerHTML = templateGrid(slots);
      ready = true;
      save.disabled = false;
    });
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
