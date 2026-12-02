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

/**
 * Parse raw .ics text into a Map<uid, normalizedEvent>.
 * Only VEVENTs are kept. Recurring events are stored as their master
 * event + RRULE text (full expansion is out of scope for the POC).
 */
function parseFeed(body) {
  const parsed = ical.sync.parseICS(body);
  const events = new Map();

  for (const item of Object.values(parsed)) {
    if (!item || item.type !== 'VEVENT' || !item.uid) continue;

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
    events.set(ev.uid, ev);
  }

  return events;
}

module.exports = { parseFeed, HASHED_FIELDS };
