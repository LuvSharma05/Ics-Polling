const Event = require('../models/Event');
const SyncState = require('../models/SyncState');
const SyncLog = require('../models/SyncLog');
const { fetchFeed } = require('./fetchFeed');
const { parseFeed, listHash, HASHED_FIELDS } = require('./parseFeed');

// In-memory status of the poller. Unchanged polls only touch this object,
// never the database, which keeps an idle feed at zero writes.
const runtime = {
  pollCount: 0,
  lastCheckedAt: null,
  lastResult: null, // 'synced' | 'reexport' | 'unchanged' | 'error'
  lastOkAt: null, // last poll that read the feed successfully ("as of" time)
  lastError: null,
  running: false,
};

let inFlight = null;

const same = (a, b) => {
  if (a instanceof Date || b instanceof Date) {
    return (a ? new Date(a).getTime() : null) === (b ? new Date(b).getTime() : null);
  }
  return (a ?? null) === (b ?? null);
};

function changedFields(oldDoc, newEv) {
  return HASHED_FIELDS.filter((f) => !same(oldDoc[f], newEv[f]));
}

/**
 * One poll cycle:
 *  1. fetch feed  2. body hash equal -> stop (zero writes)
 *  3. parse  3b. same appointments as last time (a Practo re-export with new
 *     UIDs) -> remember the new body hash and stop
 *  4. compare by fingerprint key: insert new / update changed / cancel missing
 *  5. record hashes, time, counts
 */
async function pollOnce(feedUrl) {
  const started = Date.now();
  runtime.pollCount += 1;
  runtime.lastCheckedAt = new Date();

  // 1. Fetch
  const { body, hash } = await fetchFeed(feedUrl);

  // 2. Hash check
  const state = await SyncState.findOne({ feedUrl }).lean();
  if (state && state.lastHash === hash) {
    runtime.lastResult = 'unchanged';
    runtime.lastError = null;
    runtime.lastOkAt = new Date();
    return { result: 'unchanged' };
  }

  // 3. Parse
  const feedEvents = parseFeed(body);
  const lHash = listHash(feedEvents);
  const now = new Date();

  // 3b. Same appointments, only the export changed (new UIDs / DTSTAMP).
  if (state && state.listHash === lHash) {
    await SyncState.updateOne({ feedUrl }, { $set: { lastHash: hash } });
    await SyncLog.create({
      at: now,
      result: 'reexport',
      feedHash: hash,
      durationMs: Date.now() - started,
      counts: { added: 0, updated: 0, cancelled: 0, unchanged: feedEvents.size },
      changes: [],
    });
    runtime.lastResult = 'reexport';
    runtime.lastError = null;
    runtime.lastOkAt = now;
    return { result: 'reexport', unchanged: feedEvents.size };
  }

  // 4. Compare by fingerprint key
  const existing = await Event.find({}).lean();
  const byKey = new Map(existing.map((e) => [e.key, e]));

  const ops = [];
  const changes = [];
  const counts = { added: 0, updated: 0, cancelled: 0, unchanged: 0 };

  for (const ev of feedEvents.values()) {
    const old = byKey.get(ev.key);
    const cancelledInFeed = ev.status === 'cancelled';
    const cancelFields = cancelledInFeed
      ? { cancelReason: 'status_cancelled', cancelledAt: now }
      : { cancelReason: null, cancelledAt: null };

    if (!old) {
      ops.push({
        insertOne: {
          document: { ...ev, ...cancelFields, firstSeenAt: now, lastChangedAt: now },
        },
      });
      counts.added += 1;
      changes.push({ type: 'added', key: ev.key, uid: ev.uid, summary: ev.summary });
      continue;
    }

    // Was removed from the feed earlier and is now back -> restore it.
    const reappeared = old.cancelReason === 'removed_from_feed';

    if (old.contentHash === ev.contentHash && !reappeared) {
      counts.unchanged += 1;
      continue;
    }

    ops.push({
      updateOne: {
        filter: { key: ev.key },
        update: { $set: { ...ev, ...cancelFields, lastChangedAt: now } },
      },
    });

    const fields = changedFields(old, ev);
    if (reappeared && !fields.includes('status')) fields.push('status');

    if (cancelledInFeed && old.status !== 'cancelled') {
      counts.cancelled += 1;
      changes.push({ type: 'cancelled', key: ev.key, uid: ev.uid, summary: ev.summary, fields });
    } else {
      counts.updated += 1;
      changes.push({ type: 'updated', key: ev.key, uid: ev.uid, summary: ev.summary, fields });
    }

  }

  // Appointments that disappeared from the feed -> mark as cancelled (never delete).
  // A moved appointment shows up as one cancelled + one added, because its time
  // is part of the fingerprint.
  for (const old of existing) {
    if (feedEvents.has(old.key) || old.status === 'cancelled') continue;
    ops.push({
      updateOne: {
        filter: { key: old.key },
        update: {
          $set: {
            status: 'cancelled',
            cancelReason: 'removed_from_feed',
            cancelledAt: now,
            lastChangedAt: now,
          },
        },
      },
    });
    counts.cancelled += 1;
    changes.push({ type: 'cancelled', key: old.key, uid: old.uid, summary: old.summary, fields: ['status'] });
  }

  if (ops.length) await Event.bulkWrite(ops, { ordered: false });

  // 5. Record hash, sync time, counts
  await SyncState.updateOne(
    { feedUrl },
    { $set: { lastHash: hash, listHash: lHash, lastSyncAt: now, lastCounts: counts } },
    { upsert: true }
  );
  await SyncLog.create({
    at: now,
    result: 'synced',
    feedHash: hash,
    durationMs: Date.now() - started,
    counts,
    changes,
  });

  runtime.lastResult = 'synced';
  runtime.lastError = null;
  runtime.lastOkAt = now;
  return { result: 'synced', counts, changes };
}

/** Runs a poll, never overlapping with one already in progress. */
async function runSync(feedUrl) {
  if (inFlight) return inFlight;
  runtime.running = true;
  inFlight = pollOnce(feedUrl)
    .catch(async (err) => {
      const firstFailure = runtime.lastResult !== 'error';
      runtime.lastResult = 'error';
      runtime.lastError = err.message;
      // Only log the first error of a streak so a down feed doesn't flood the DB.
      if (firstFailure) {
        await SyncLog.create({ result: 'error', error: err.message }).catch(() => {});
      }
      return { result: 'error', error: err.message };
    })
    .finally(() => {
      runtime.running = false;
      inFlight = null;
    });
  return inFlight;
}

module.exports = { runSync, runtime };
