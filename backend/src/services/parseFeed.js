const crypto = require('crypto');
const ical = require('node-ical');

// node-ical returns plain strings, or { val, params } when a property has parameters.
const text = (v) => {
  if (v == null) return undefined;
  if (typeof v === 'object' && 'val' in v) return String(v.val);
  return String(v);
};

const toDate = (v) => (v instanceof Date && !isNaN(v) ? v : undefined);

/** Fields that define whether an event "changed". */
const HASHED_FIELDS = [
  'summary',
  'description',
  'location',
  'start',
  'end',
  'allDay',
  'rrule',
  'sequence',
  'status',
];

function contentHash(ev) {
  const normalized = HASHED_FIELDS.map((f) => {
    const v = ev[f];
    return v instanceof Date ? v.toISOString() : v ?? null;
  });
  return crypto.createHash('sha256').update(JSON.stringify(normalized)).digest('hex');
}

const normTitle = (s) => String(s || '').trim().replace(/\s+/g, ' ').toLowerCase();

/**
 * Fingerprint of an appointment: start + end + title. Practo UIDs change on
 * every export, so this is what we match on instead. Exact duplicates
 * (same time, same title) get "#2", "#3", ... so none is lost.
 */
function baseKey(ev) {
  const t = (d) => (d ? d.toISOString() : '-');
  return `${t(ev.start)}|${t(ev.end)}|${normTitle(ev.summary)}`;
}

/** One hash for the whole set of appointments, independent of UIDs and order. */
function listHash(events) {
  const lines = [...events.values()].map((e) => `${e.key}|${e.contentHash}`).sort();
  return crypto.createHash('sha256').update(lines.join('\n')).digest('hex');
}

const norm = (s) => String(s || '').toLowerCase().replace(/[^a-z]/g, '');

/**
 * Practo titles end with the doctor, e.g. "rajiv duggal (Dr.Nitesh Motwani)".
 * Keep an event unless it names a different doctor; titles without a doctor
 * (like the anonymised samples) are always kept.
 */
function forDoctor(summary, doctor) {
  if (!doctor) return true;
  const m = String(summary).match(/\((dr\.?[^)]*)\)\s*$/i);
  if (!m) return true;
  return norm(m[1]).replace(/^dr/, '') === norm(doctor).replace(/^dr/, '');
}

/**
 * Parse raw .ics text.
 * Returns { events: Map<key, normalizedEvent>, total, windowStart }:
 *   total       - VEVENTs in the file, before the doctor filter
 *   windowStart - earliest start in the file. Practo only exports a rolling
 *                 window (about the last 45 days), so anything older than
 *                 this simply aged out of the export.
 * Recurring events are stored as their master event + RRULE text
 * (full expansion is out of scope for the POC).
 */
function parseFeed(body, { doctor = '' } = {}) {
  const parsed = ical.sync.parseICS(body);
  const events = new Map();
  const seen = new Map(); // baseKey -> how many times seen
  let total = 0;
  let windowStart = null;

  for (const item of Object.values(parsed)) {
    if (!item || item.type !== 'VEVENT' || !item.uid) continue;
    total += 1;
    const st = toDate(item.start);
    if (st && (!windowStart || st < windowStart)) windowStart = st;
    if (!forDoctor(text(item.summary) || '', doctor)) continue;

    const status = (text(item.status) || 'CONFIRMED').toLowerCase();
    const ev = {
      uid: String(item.uid),
      summary: text(item.summary) || '',
      description: text(item.description) || '',
      location: text(item.location) || '',
      start: toDate(item.start),
      end: toDate(item.end),
      allDay: item.datetype === 'date' || item.start?.dateOnly === true,
      rrule: item.rrule ? item.rrule.toString() : undefined,
      sequence: Number(item.sequence) || 0,
      lastModified: toDate(item.lastmodified),
      status,
    };
    ev.contentHash = contentHash(ev);

    const base = baseKey(ev);
    const n = (seen.get(base) || 0) + 1;
    seen.set(base, n);
    ev.key = n === 1 ? base : `${base}#${n}`;
    events.set(ev.key, ev);
  }

  return { events, total, windowStart };
}

module.exports = { parseFeed, listHash, HASHED_FIELDS };
