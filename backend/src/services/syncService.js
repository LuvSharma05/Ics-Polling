const Event = require('../models/Event');
const SyncState = require('../models/SyncState');
const SyncLog = require('../models/SyncLog');
const { fetchFeed } = require('./fetchFeed');
const { parseFeed, HASHED_FIELDS } = require('./parseFeed');

// In-memory status of the poller. Unchanged polls only touch this object,
// never the database, which keeps an idle feed at zero writes.
const runtime = {
  pollCount: 0,
  lastCheckedAt: null,
  lastResult: null, // 'synced' | 'unchanged' | 'error'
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
 *  1. fetch feed  2. compare hash -> stop if equal  3. parse
 *  4. insert new / update changed / cancel missing  5. record hash, time, counts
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
    return { result: 'unchanged' };
  }

  // 3. Parse
  const feedEvents = parseFeed(body);

  // 4. Compare by UID
  const existing = await Event.find({}).lean();
  const byUid = new Map(existing.map((e) => [e.uid, e]));

  const now = new Date();
  const ops = [];
  const changes = [];
  const counts = { added: 0, updated: 0, cancelled: 0, unchanged: 0 };

  for (const ev of feedEvents.values()) {
    const old = byUid.get(ev.uid);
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
      changes.push({ type: 'added', uid: ev.uid, summary: ev.summary });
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
        filter: { uid: ev.uid },
        update: { $set: { ...ev, ...cancelFields, lastChangedAt: now } },
      },
    });

    const fields = changedFields(old, ev);
    if (reappeared && !fields.includes('status')) fields.push('status');

    if (cancelledInFeed && old.status !== 'cancelled') {
      counts.cancelled += 1;
      changes.push({ type: 'cancelled', uid: ev.uid, summary: ev.summary, fields });
    } else {
      counts.updated += 1;
      changes.push({ type: 'updated', uid: ev.uid, summary: ev.summary, fields });
    }

    if (old.sequence > 0 && ev.sequence <= old.sequence && !reappeared) {
      console.warn(
        `[sync] ${ev.uid} changed but SEQUENCE did not increase (${old.sequence} -> ${ev.sequence})`
      );
    }
  }

  // UIDs that disappeared from the feed -> mark as cancelled (never delete).
  for (const old of existing) {
    if (feedEvents.has(old.uid) || old.status === 'cancelled') continue;
    ops.push({
      updateOne: {
        filter: { uid: old.uid },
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
    changes.push({ type: 'cancelled', uid: old.uid, summary: old.summary, fields: ['status'] });
  }

  if (ops.length) await Event.bulkWrite(ops, { ordered: false });

  // 5. Record hash, sync time, counts
  await SyncState.updateOne(
    { feedUrl },
    { $set: { lastHash: hash, lastSyncAt: now, lastCounts: counts } },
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
