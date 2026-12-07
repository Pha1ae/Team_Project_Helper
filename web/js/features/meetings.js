import { tr } from '../i18n.js';
import { E, blank, btn, opt } from '../core/ui.js';
import { hour, shiftDate } from '../core/dates.js';
import { data, view } from '../core/state.js';

function meetingDetails(meeting) {
  return `<dl class="meeting-details">
    <dt>${tr('장소')}</dt><dd>${E(meeting.location || tr('미정'))}</dd>
    <dt>${tr('회의 전 준비')}</dt><dd>${E(meeting.preparation || tr('등록된 준비 사항이 없습니다.'))}</dd>
  </dl>`;
}

export function meetingCard(meeting) {
  const stamp = `${meeting.date} · ${hour(meeting.start)}–${hour(meeting.end)}`;
  const menuId = E(`meeting-actions-${meeting.id}`);
  return `<article class="entry meeting-entry">
    <div class="meeting-card-title"><h3>${E(meeting.title)}</h3>
      <button type="button" class="meeting-menu" popovertarget="${menuId}" aria-label="${E(tr('회의 옵션'))}">⋯</button>
      <div class="action-popover" id="${menuId}" popover>${btn(tr('수정'), 'edit-meeting', meeting.id, 'meeting-action')}${btn(tr('삭제'), 'delete-meeting', meeting.id, 'meeting-action')}</div>
    </div>
    <div class="meeting-stamp">${E(stamp.replace(/^\d{4}-/, '').replace('-', '/'))}</div>
    ${meetingDetails(meeting)}
    <label class="attend-choice">${tr('내 출석')} <select data-change="attendance" data-id="${E(meeting.id)}">${opt(['미확인', '참석', '불참', '지각', '사유 있음'], meeting.attendance?.[view.actor] || '미확인')}</select></label>
  </article>`;
}

export function meetingsBetween(start, end) {
  return data.meetings
    .filter((m) => m.date >= start && m.date <= end)
    .sort((a, b) => a.date.localeCompare(b.date) || a.start - b.start);
}

function featuredMeeting(meeting) {
  const date = new Date(meeting.date + 'T12:00:00Z');
  const label = new Intl.DateTimeFormat(document.documentElement.lang, { month: 'short', weekday: 'short', timeZone: 'UTC' }).format(date);
  return `<article class="entry meeting-entry featured-meeting">
    <time class="meeting-date" datetime="${E(meeting.date)}" title="${E(meeting.date)}"><strong>${E(meeting.date.slice(-2))}</strong><small>${E(label)}</small></time>
    <div class="featured-meeting-details"><h3>${E(meeting.title)}</h3><p>${hour(meeting.start)}–${hour(meeting.end)} · ${tr('장소')}: ${E(meeting.location || tr('미정'))}</p>
      <p>${tr('회의 전 준비')}: ${E(meeting.preparation || tr('등록된 준비 사항이 없습니다.'))}</p></div>
  </article>`;
}

export function thisWeekMeetings() {
  const today = new Date(view.today + 'T12:00:00Z');
  const monday = shiftDate(view.today, -((today.getUTCDay() + 6) % 7));
  return (
    meetingsBetween(monday, shiftDate(monday, 6))
      .map(featuredMeeting)
      .join('') || blank(tr('등록된 회의가 없습니다.'))
  );
}
