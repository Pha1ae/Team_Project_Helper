import { actionMenu, dangerMenuItem, menuItem } from '../core/action-popover.js';
import { locale, tr } from '../i18n.js';
import { E, blank, opt } from '../core/ui.js';
import { hour, short, shiftDate } from '../core/dates.js';
import { data, view } from '../core/state.js';

const meetingIcons = {
  date: '<rect x="3" y="4" width="10" height="9" rx="1"/><path d="M3 7h10M5.5 2.5v3m5-3v3"/>',
  time: '<circle cx="8" cy="8" r="5.5"/><path d="M8 5v3h2.5"/>',
  location: '<path d="M12 6.5c0 3-4 6.5-4 6.5S4 9.5 4 6.5a4 4 0 0 1 8 0Z"/><circle cx="8" cy="6.5" r="1.1"/>',
};
const meetingIcon = (type) => `<svg viewBox="0 0 16 16" aria-hidden="true">${meetingIcons[type]}</svg>`;

function localizedDate(date) {
  const value = new Date(date + 'T12:00:00Z');
  const format = (options) => new Intl.DateTimeFormat(locale, { ...options, timeZone: 'UTC' }).format(value);
  return { day: value.getUTCDate(), month: format({ month: 'short' }), weekday: format({ weekday: 'long' }) };
}

export function dateBadge(date) {
  const { day, month, weekday } = localizedDate(date);
  return `<time class="meeting-date" datetime="${E(date)}" title="${E(date)}">
    <strong>${day}</strong><small>${E(month)} · ${E(weekday)}</small>
  </time>`;
}

function meetingMetadata(meeting, showDate = false) {
  const date = showDate ? `<span>${meetingIcon('date')}<time datetime="${E(meeting.date)}">${E(short(meeting.date))} · ${E(localizedDate(meeting.date).weekday)}</time></span>` : '';
  return `<div class="featured-meeting-meta">
    ${date}
    <span>${meetingIcon('time')}${hour(meeting.start)}–${hour(meeting.end)}</span>
    <span>${meetingIcon('location')}<span><span class="figma-visually-hidden">${tr('장소')}: </span>${E(meeting.location || tr('미정'))}</span></span>
  </div>`;
}

function meetingPreparation(meeting) {
  return `<div class="meeting-preparation"><small>${tr('회의 전 준비')}</small><p>${E(meeting.preparation || tr('등록된 준비 사항이 없습니다.'))}</p></div>`;
}

export function meetingCard(meeting) {
  return `<article class="entry meeting-entry">
    <div class="meeting-card-title"><h3>${E(meeting.title)}</h3>
      ${actionMenu(`meeting-actions-${meeting.id}`, tr('회의 옵션'),
        menuItem(tr('수정'), { act: 'edit-meeting', id: meeting.id, icon: 'edit' }) + dangerMenuItem(tr('삭제'), { act: 'delete-meeting', id: meeting.id }), 'meeting-menu')}
    </div>
    ${meetingMetadata(meeting, true)}
    ${meetingPreparation(meeting)}
    <label class="attend-choice"><small>${tr('내 출석')}</small><select data-change="attendance" data-id="${E(meeting.id)}">${opt(['미확인', '참석', '불참', '지각', '사유 있음'], meeting.attendance?.[view.actor] || '미확인')}</select></label>
  </article>`;
}

export function meetingsBetween(start, end) {
  return data.meetings
    .filter((m) => m.date >= start && m.date <= end)
    .sort((a, b) => a.date.localeCompare(b.date) || a.start - b.start);
}

function featuredMeeting(meeting) {
  return `<article class="entry meeting-entry featured-meeting">
    ${dateBadge(meeting.date)}
    <div class="featured-meeting-details">
      <h3>${E(meeting.title)}</h3>
      ${meetingMetadata(meeting)}
      ${meetingPreparation(meeting)}
    </div>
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
