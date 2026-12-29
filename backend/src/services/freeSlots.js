const Event = require('../models/Event');
const clinic = require('../clinic');

/*
 * Free-slot finder.
 *
 *   possible slots (clinic hours, minus breaks, inside the period)
 *   - slots already in the past
 *   - slots that overlap a booked appointment (capacity reached)
 *   = free slots
 *
 * A day is closed when it is not a working day or has an "On Leave" entry.
 * Everything is computed in clinic-local time (IST).
 */

const DAY_MS = 24 * 60 * 60 * 1000;
const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const PERIOD_ORDER = ['morning', 'afternoon', 'evening'];
const ALT_SEARCH_DAYS = 14; // how far ahead to look for an alternative
const ALT_PREVIEW = 3; // slots shown per alternative

const offsetMin = (() => {
  const [, sign, h, m] = clinic.utcOffset.match(/([+-])(\d\d):(\d\d)/);
  return (sign === '-' ? -1 : 1) * (Number(h) * 60 + Number(m));
})();

/** Date at clinic-local "YYYY-MM-DD" + "HH:MM". */
const at = (date, hm) => new Date(`${date}T${hm}:00${clinic.utcOffset}`);
/** Clinic-local "YYYY-MM-DD" of an instant. */
const localDate = (d) => new Date(d.getTime() + offsetMin * 60000).toISOString().slice(0, 10);
/** Clinic-local "HH:MM" of an instant. */
const localTime = (d) => new Date(d.getTime() + offsetMin * 60000).toISOString().slice(11, 16);
const addDays = (date, n) => new Date(Date.parse(`${date}T00:00:00Z`) + n * DAY_MS).toISOString().slice(0, 10);
const weekday = (date) => new Date(`${date}T12:00:00Z`).getUTCDay();

function isValidDate(date) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date || '')) return false;
  const d = new Date(`${date}T00:00:00Z`);
  return !isNaN(d) && d.toISOString().slice(0, 10) === date;
}

const overlaps = (aStart, aEnd, bStart, bEnd) => aStart < bEnd && bStart < aEnd;

/** All bookable slots of one day inside a period, before checking bookings. */
function candidateSlots(date, period) {
  const p = clinic.periods[period];
  const from = Math.max(at(date, p.from), at(date, clinic.open));
  const to = Math.min(at(date, p.to), at(date, clinic.close));
  const breaks = clinic.breaks.map((b) => [at(date, b.from), at(date, b.to)]);
  const step = clinic.slotMinutes * 60000;

  const slots = [];
  for (let t = from; t + step <= to; t += step) {
    const s = new Date(t);
    const e = new Date(t + step);
    if (breaks.some(([bs, be]) => overlaps(s, e, bs, be))) continue;
    slots.push({ s, e });
  }
  return slots;
}

/** Active (not cancelled) events touching [date, date + days), grouped by local day. */
async function loadEvents(date, days) {
  const rangeStart = at(date, '00:00');
  const rangeEnd = at(addDays(date, days), '00:00');
  const events = await Event.find(
    {
      status: { $ne: 'cancelled' },
      // bounded on the indexed `start`; appointments never run longer than a day
      start: { $gte: new Date(rangeStart - DAY_MS), $lt: rangeEnd },
      end: { $gt: rangeStart },
    },
    { start: 1, end: 1, summary: 1 }
  ).lean();

  const byDay = new Map();
  for (const ev of events) {
    for (let d = localDate(ev.start); d <= localDate(new Date(ev.end - 1)); d = addDays(d, 1)) {
      if (!byDay.has(d)) byDay.set(d, []);
      byDay.get(d).push(ev);
    }
  }
  return byDay;
}

/** Works out one day + period from already-loaded events. */
function evaluateDay(date, period, dayEvents, now) {
  const wd = weekday(date);
  if (!clinic.workingDays.includes(wd)) {
    return { closed: { reason: `Clinic closed on ${WEEKDAYS[wd]}s` }, free: [], booked: [] };
  }
  const leave = dayEvents.find((ev) => clinic.leavePattern.test(ev.summary || ''));
  if (leave) {
    return { closed: { reason: 'Doctor on leave', entry: leave.summary }, free: [], booked: [] };
  }

  const booked = dayEvents.map((ev) => ({ s: new Date(ev.start), e: new Date(ev.end) }));
  const free = [];
  let past = 0;
  let full = 0;
  for (const slot of candidateSlots(date, period)) {
    if (slot.s <= now) {
      past += 1;
      continue;
    }
    const taken = booked.filter((b) => overlaps(slot.s, slot.e, b.s, b.e)).length;
    if (taken >= clinic.capacity) {
      full += 1;
      continue;
    }
    free.push(slot);
  }
  return { closed: false, free, booked, past, full };
}

const fmtSlot = ({ s, e }) => ({ start: localTime(s), end: localTime(e), startUtc: s.toISOString() });

/**
 * Every slot of the whole day with its state, so a person can check the
 * answer by eye: free | booked | lunch | past | closed.
 */
function dayBreakdown(date, dayEvents, now, closed) {
  const step = clinic.slotMinutes * 60000;
  const breaks = clinic.breaks.map((b) => ({ s: at(date, b.from), e: at(date, b.to), label: b.label }));
  const inPeriod = (s) =>
    PERIOD_ORDER.find((p) => s >= at(date, clinic.periods[p].from) && s < at(date, clinic.periods[p].to)) || '';
  const rows = [];
  for (let t = +at(date, clinic.open); t + step <= +at(date, clinic.close); t += step) {
    const s = new Date(t);
    const e = new Date(t + step);
    const by = dayEvents
      .filter((ev) => overlaps(s, e, new Date(ev.start), new Date(ev.end)))
      .map((ev) => ({ title: ev.summary, start: localTime(new Date(ev.start)), end: localTime(new Date(ev.end)) }));
    const brk = breaks.find((b) => overlaps(s, e, b.s, b.e));
    let state;
    if (closed) state = 'closed';
    else if (brk) state = brk.label;
    else if (by.length >= clinic.capacity) state = 'booked';
    else if (s <= now) state = 'past';
    else state = 'free';
    rows.push({ start: localTime(s), end: localTime(e), period: brk ? '' : inPeriod(s), state, by });
  }
  // bookings outside clinic hours (e.g. 20:00-20:30) are listed too
  const outside = dayEvents
    .filter((ev) => new Date(ev.start) < at(date, clinic.open) || new Date(ev.end) > at(date, clinic.close))
    .map((ev) => ({ title: ev.summary, start: localTime(new Date(ev.start)), end: localTime(new Date(ev.end)) }));
  return { rows, outsideHours: outside };
}

/**
 * @param {object} q  { date: 'YYYY-MM-DD', period, limit, now? }
 */
async function findFreeSlots({ date, period = 'any', limit = 5, detail = false, now = new Date() }) {
  if (!isValidDate(date)) throw Object.assign(new Error('date must be YYYY-MM-DD'), { status: 400 });
  if (!clinic.periods[period]) {
    throw Object.assign(
      new Error(`period must be one of: ${Object.keys(clinic.periods).join(', ')}`),
      { status: 400 }
    );
  }
  limit = Math.min(50, Math.max(1, Number(limit) || 5));

  const byDay = await loadEvents(date, ALT_SEARCH_DAYS + 1);
  const day = evaluateDay(date, period, byDay.get(date) || [], now);

  const result = {
    date,
    weekday: WEEKDAYS[weekday(date)],
    period,
    periodHours: `${clinic.periods[period].from}-${clinic.periods[period].to}`,
    limit,
    closed: day.closed,
    totalFree: day.free.length,
    slots: day.free.slice(0, limit).map(fmtSlot),
    // booked times only, never patient names
    booked: day.booked
      .sort((a, b) => a.s - b.s)
      .map((b) => ({ start: localTime(b.s), end: localTime(b.e) })),
    alternatives: [],
  };

  // detail=true adds the full day with patient titles (for people checking
  // the answer; the agent does not need it)
  if (detail) result.day = dayBreakdown(date, byDay.get(date) || [], now, day.closed);

  // Nothing free -> suggest the nearest options in the same answer.
  if (!day.free.length) {
    // a) later periods on the same day
    if (!day.closed && period !== 'any') {
      for (const p of PERIOD_ORDER.slice(PERIOD_ORDER.indexOf(period) + 1)) {
        const alt = evaluateDay(date, p, byDay.get(date) || [], now);
        if (alt.free.length) {
          result.alternatives.push({ date, weekday: result.weekday, period: p, reason: 'same day, later', slots: alt.free.slice(0, ALT_PREVIEW).map(fmtSlot) });
          break;
        }
      }
    }
    // b) the next open day, same period
    for (let i = 1; i <= ALT_SEARCH_DAYS; i++) {
      const d = addDays(date, i);
      const alt = evaluateDay(d, period, byDay.get(d) || [], now);
      if (alt.free.length) {
        result.alternatives.push({ date: d, weekday: WEEKDAYS[weekday(d)], period, reason: 'next open day', slots: alt.free.slice(0, ALT_PREVIEW).map(fmtSlot) });
        break;
      }
    }
  }

  return result;
}

module.exports = { findFreeSlots, candidateSlots };
