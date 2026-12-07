import { availableRuns } from '../core/calendar-range.js';
import { clockText, timetableRegistration } from '../core/timetable.js';
import { dangerMenuItem, menuItem } from '../core/action-popover.js';
import { meetingCard, meetingsBetween } from './meetings.js';
import { tr, locale } from '../i18n.js';
import { E, btn, blank, $, toast, homeCardHeader } from '../core/ui.js';
import { END, DAYS, HOURS, QUARTERS, SLOT_STEP, weekDate, short, hour } from '../core/dates.js';
import { data, view, memberName } from '../core/state.js';
import { action, aiDraft, AiRequestError } from '../core/api.js';
import { openModal, field, input, area, val, readFile } from '../core/dialog.js';

function avail(m, w, d, h) {
  const k = weekDate(w, d) + '|' + h;
  return data.overrides[m]?.[k] ?? (data.templates[m] || []).includes(d + '|' + h);
}
const allAvail = (w, d, h) => data.members.every((m) => avail(m, w, d, h));
function scheduleLegend(common) {
  return `<div class="calendar-caption">
    <div class="legend"${common ? '' : ' aria-hidden="true"'}>
      <span><i></i>${tr('불가 / 미입력')}</span><span><i class="partial"></i>${tr('일부 가능')}</span>
      <span><i class="free"></i>${tr('팀 공통 가능')}</span><span><i class="event"></i>${tr('등록된 회의')}</span>
    </div>
    <div class="legend"${common ? ' aria-hidden="true"' : ''}>
      <span><i class="free"></i>${tr('가능')}</span><span><i></i>${tr('불가 / 미입력')}</span>
      <span><i class="override"></i>${tr('이번 주만 수정')}</span><span><i class="event"></i>${tr('등록된 회의')}</span>
    </div><small>${tr('15분 단위')}</small>
  </div>`;
}

function booked(date, start) {
  return data.meetings.some(m => m.date === date && m.start < start + SLOT_STEP && m.end > start);
}

function meetingEvent(meeting) {
  const span = HOURS.length;
  const start = (meeting.start - HOURS[0]) * 100 / span;
  const duration = (meeting.end - meeting.start) * 100 / span;
  const time = `${hour(meeting.start)}–${hour(meeting.end)}`;
  const details = [meeting.title, time, meeting.location, meeting.preparation].filter(Boolean).join(' · ');
  return `<button type="button" class="calendar-event" data-act="jump-meeting" data-id="${E(meeting.id)}"
    data-meeting-id="${E(meeting.id)}" style="--event-start:${start}%;--event-length:${duration}%"
    title="${E(details)}" aria-label="${E(details)}" aria-pressed="false">
    <strong>${E(meeting.title)}</strong><span>${E(time)}</span>${meeting.location ? `<small>${E(meeting.location)}</small>` : ''}
  </button>`;
}

function calendarDay(day, week, common, meetings) {
  const date = weekDate(week, day);
  const off = date > END;
  const total = data.members.length;
  const own = data.templates[view.actor] || [];
  const overrides = data.overrides[view.actor] || {};
  const rows = QUARTERS.map(h => {
    const key = `${date}|${h}`;
    const members = common && !off ? data.members.filter(person => avail(person, week, day, h)) : [];
    const free = !off && !common && avail(view.actor, week, day, h);
    const full = !off && common && total > 0 && members.length === total && !booked(date, h);
    return { key, members, free, full, h };
  });
  const slots = rows.map(({ key, members, free, full, h }, i) => {
    const clock = `${tr(DAYS[day])} ${hour(h)}–${hour(h + SLOT_STEP)}`;
    const status = common ? `${tr('가능한 팀원 수')}: ${members.length}/${total}${members.length ? ` · ${members.map(m => memberName(m)).join(', ')}` : ''}` : tr(free ? '가능' : '불가 / 미입력');
    const label = `${clock} · ${status}${full ? ' · ' + tr('회의 가능') : ''}`;
    const override = !common && Object.hasOwn(overrides, key);
    const classes = ['slot', i % 4 === 0 && 'hour-start', off && 'off', (free || full) && 'free',
      common && members.length && !full && 'partial', override && 'override'].filter(Boolean).join(' ');
    return `<button type="button" class="${classes}" data-act="slot" data-id="${key}" data-day="${day}" data-row="${i}"
      title="${E(label)}" aria-label="${E(label)}" tabindex="${!off && day === 0 && i === 0 ? '0' : '-1'}"
      ${off ? 'disabled' : common ? (full ? `data-bookable data-book-label="${E(tr('회의 등록'))}"` : '') :
        `aria-pressed="${free}" data-base="${own.includes(`${day}|${h}`)}"`}></button>`;
  }).join('');
  const labels = common ? availableRuns(rows.map(row => row.full)).map(({ start, end }) =>
    `<div class="calendar-run" style="--run-start:${start * 100 / rows.length}%;--run-length:${(end - start) * 100 / rows.length}%" aria-hidden="true">
      <span class="calendar-run-label">${total}/${total} ${E(tr('회의 가능'))}</span>
    </div>`).join('') : '';
  return `<div class="calendar-day" data-column="${day}">${slots}${labels}${meetings.filter(m => m.date === date).map(meetingEvent).join('')}</div>`;
}

function scheduleAside(meetings) {
  return `<aside class="schedule-aside schedule-detail" aria-label="${E(tr('선택한 주 회의'))}">
    ${homeCardHeader(tr('선택한 주 회의'), `<small class="schedule-member-count">${meetings.length}</small>`)}
    <div class="schedule-detail-body" data-scroll-area="schedule-meetings">
      ${meetings.map(meetingCard).join('') || blank(tr('등록된 회의가 없습니다.'))}
    </div>
  </aside>`;
}

function schedule() {
  const { week, mode } = view;
  const common = mode === 'common';
  const range = short(weekDate(week)) + ' ~ ' + short(weekDate(week, week === 15 ? 4 : 6));
  const meetings = meetingsBetween(weekDate(week), weekDate(week, 6));
  const registered = data.members.filter(member => Object.hasOwn(data.templates, member)).length;
  const templateControl = btn(tr('시간표 등록'), 'template', '', 'primary');
  const scheduleTools = btn(tr('이번 주 수정 초기화'), 'reset-week');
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
      <div class="calendar-controls calendar-wide-tools"${common ? ' inert' : ''}>${scheduleTools}</div>
      <button type="button" class="calendar-mobile-tools" popovertarget="calendar-actions">${tr('시간표 작업')}</button>
      <div class="action-popover" id="calendar-actions" popover><div class="action-popover-body">${menuItem(tr('시간표 등록'), { act: 'template', icon: 'calendar' })}${common ? '' : dangerMenuItem(tr('이번 주 수정 초기화'), { act: 'reset-week', reset: true })}</div></div>
      <small class="calendar-registration">${registered}/${data.members.length}${E(tr('명 시간표 등록'))}</small>
      <div class="calendar-feedback"><small class="calendar-hint" id="calendarHint">${tr(common ? '초록색 시간대를 클릭하거나 드래그하여 회의를 등록하세요.' : '시간대를 클릭하거나 드래그하여 가능한 시간을 표시하세요.')}</small>
      <small id="calendarSelection" class="calendar-hint" role="status" hidden></small></div>
    </div>
    <div class="calendar-wrap" data-scroll-area="calendar"><div class="calendar-track">
      <div class="calendar-date-header"><span></span>${DAYS.map((d, i) => `<div class="calhead"><b>${tr(d)}</b><time datetime="${weekDate(week, i)}">${short(weekDate(week, i))}</time></div>`).join('')}</div>
      <div class="calendar-grid-shell"><div class="calendar" data-mode="${mode}" aria-label="${E(tr('주간 달력'))}">
        <div class="calendar-hours" aria-hidden="true">${HOURS.map(h => `<span>${hour(h)}</span>`).join('')}</div>
        <div class="calendar-days-viewport"><div class="calendar-days">${DAYS.map((_, day) => calendarDay(day, week, common, meetings)).join('')}</div></div>
      </div></div>
    </div></div>
    ${scheduleLegend(common)}
  </section>${scheduleAside(meetings)}</div>`;
}

async function recognizeTimetable(file, onRetry) {
  if (!file || !['image/png', 'image/jpeg', 'image/webp'].includes(file.type))
    throw Error(tr('PNG, JPEG, WEBP 이미지를 선택하세요.'));
  const { result } = await aiDraft('schedule', '', {
    mimeType: file.type,
    data: await readFile(file, 8 * 1024 * 1024),
  }, { onRetry });
  return { ...timetableRegistration(result.events), warning: result.warning };
}

function showTimetablePreview(result) {
  const preview = $('#timetablePreview');
  preview.hidden = false;
  preview.innerHTML = `<p>${E(tr('저장하기 전에 요일과 시간을 확인하세요. 이번 주만 수정한 시간은 유지됩니다.'))}</p>
    ${result.warning ? `<p class="muted">${E(result.warning)}</p>` : ''}
    <ul>${result.courses.map(({ day, start, end, from, to, title }) =>
      `<li>${E(tr(DAYS[day]))} ${clockText(start)}–${clockText(end)}${title ? ` · ${E(title)}` : ''}
        ${from !== start || to !== end ? `<small class="muted"> · ${E(tr('달력 차단 시간'))}: ${clockText(from)}–${clockText(to)}</small>` : ''}</li>`).join('')}</ul>`;
}

function templateDialog() {
  const submitLabel = tr('시간표 확인');
  let recognition;
  openModal(
    tr('내 시간표 등록하기'),
    `<div class="timetable-upload">
      ${field(tr('시간표 이미지'), '<input id="scheduleImage" type="file" accept="image/png,image/jpeg,image/webp" required>')}
      <div class="muted ai-progress" role="status" id="scheduleStatus" hidden></div>
      <div id="timetablePreview" role="status" hidden></div>
    </div>`,
    async () => {
      const picker = $('#scheduleImage');
      const status = $('#scheduleStatus');
      const file = picker.files[0];
      picker.disabled = true;
      try {
        if (!recognition || recognition.file !== file) {
          status.textContent = tr('시간표 처리 중…');
          status.hidden = false;
          const result = await recognizeTimetable(file, () => { status.textContent = tr('AI 서비스에 다시 연결 중…'); });
          recognition = { file, ...result };
          showTimetablePreview(result);
          $('#modalSubmit').textContent = tr('시간표 등록');
          return false; // Keep the modal open for explicit confirmation.
        }
        await action('template', { slots: recognition.slots, interval: 15 });
        toast(tr('16주 기본 시간표를 저장했습니다.'));
      } catch (error) {
        if (error instanceof AiRequestError) $('#modalSubmit').textContent = tr('다시 시도');
        throw error;
      } finally {
        picker.disabled = false;
        status.hidden = true;
        status.textContent = '';
      }
    },
    submitLabel,
  );
  $('#scheduleImage').onchange = () => {
    recognition = undefined;
    $('#timetablePreview').hidden = true;
    $('#timetablePreview').replaceChildren();
    $('#modalSubmit').textContent = submitLabel;
    $('#modalError').textContent = '';
  };
}
function meetingDialog(date, h, selectedEnd = h + SLOT_STEP) {
  const { week } = view;
  const d = Array.from({ length: 7 }, (_, i) => i).find((i) => weekDate(week, i) === date);
  const isBooked = (start) => booked(date, start);
  let end = h;
  while (end < 22 && allAvail(week, d, end) && !isBooked(end)) end += SLOT_STEP;
  if (isBooked(h)) throw Error(tr('겹치는 회의가 있습니다.'));
  if (end <= h) throw Error(tr('공통 가능 시간이 아닙니다.'));
  openModal(
    tr('회의 등록'),
    field(tr('회의명'), input('mTitle', tr('팀 회의'), 'text', true)) +
    `<p>${E(date)} · ${hour(h)}${tr(' 시작')}</p>` +
    field(
      tr('종료 시간'),
      `<select id="mEnd">${Array.from({ length: Math.round((end - h) / SLOT_STEP) }, (_, i) => {
        const time = h + (i + 1) * SLOT_STEP;
        return `<option value="${time}"${time === Math.min(selectedEnd, end) ? ' selected' : ''}>${hour(time)}</option>`;
      }).join('')}</select>`,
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
