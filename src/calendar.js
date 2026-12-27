// Calendar series use wall-clock time in an IANA zone, not a fixed UTC offset.
export const RSVP_VALUES = ['accepted', 'declined', 'tentative'];
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;
export function validateEvent(input) {
  const { id, title, startDate, startTime, durationMinutes, timeZone, recurrence, inviteeIds } = input || {};
  if (typeof id !== 'string' || !/^[a-z0-9][a-z0-9-]{2,63}$/.test(id)) throw Error('Invalid calendar event ID');
  if (typeof title !== 'string' || !title.trim() || title.trim().length > 120) throw Error('Title must be 1–120 characters');
  if (typeof startDate !== 'string' || !DATE_RE.test(startDate) || Number.isNaN(Date.parse(startDate)) || new Date(startDate).toISOString().slice(0, 10) !== startDate) throw Error('Invalid calendar date');
  if (typeof startTime !== 'string' || !TIME_RE.test(startTime)) throw Error('Invalid local start time');
  if (!Number.isInteger(durationMinutes) || durationMinutes < 5 || durationMinutes > 1440) throw Error('Duration must be 5–1440 minutes');
  if (typeof timeZone !== 'string' || !timeZone || timeZone.length > 80) throw Error('Invalid IANA time zone');
  try { new Intl.DateTimeFormat('en-US', { timeZone }).format(); } catch { throw Error('Invalid IANA time zone'); }
  if (!['once', 'daily'].includes(recurrence)) throw Error('Recurrence must be once or daily');
  if (!Array.isArray(inviteeIds) || !inviteeIds.length || inviteeIds.length > 50 || inviteeIds.some(x => typeof x !== 'string')) throw Error('Choose at least one agent invitee');
  return { id, title: title.trim(), startDate, startTime, durationMinutes, timeZone, recurrence, inviteeIds: [...new Set(inviteeIds)] };
}
export function nextOccurrenceDate(event, now = Date.now()) {
  const fmt = new Intl.DateTimeFormat('en-CA', { timeZone: event.timeZone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
  const parts = Object.fromEntries(fmt.formatToParts(new Date(now)).map(x => [x.type, x.value]));
  const today = parts.year + '-' + parts.month + '-' + parts.day;
  if (event.startDate > today) return event.startDate;
  const currentMinutes = Number(parts.hour) * 60 + Number(parts.minute);
  const [h, m] = event.startTime.split(':').map(Number);
  const endMinutes = h * 60 + m + event.durationMinutes;
  const yesterday = new Date(Date.parse(today) - 86400000).toISOString().slice(0, 10);
  // Sessions may cross midnight. During that tail, the prior occurrence is still in progress.
  if (endMinutes > 1440 && currentMinutes < endMinutes - 1440 && event.startDate <= yesterday &&
      (event.recurrence === 'daily' || event.startDate === yesterday)) return yesterday;
  const beforeEnd = currentMinutes < endMinutes;
  if (event.recurrence === 'once') return event.startDate === today && beforeEnd ? today : null;
  if (beforeEnd) return today;
  return new Date(Date.parse(today) + 86400000).toISOString().slice(0, 10);
}
