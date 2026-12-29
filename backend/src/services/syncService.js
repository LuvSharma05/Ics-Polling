const Event = require('../models/Event');
const SyncState = require('../models/SyncState');
const SyncLog = require('../models/SyncLog');
const { fetchFeed } = require('./fetchFeed');
const { parseFeed, listHash, HASHED_FIELDS } = require('./parseFeed');
const config = require('../config');

// In-memory status of the poller. Unchanged polls only touch this object,
// never the database, which keeps an idle feed at zero writes.
const runtime = {
  pollCount: 0,
  lastCheckedAt: null,
  lastResult: null, // 'synced' | 'reexport' | 'unchanged' | 'error'
  quietPolls: 0, // polls in a row that found no change
  lastFeedEvents: null, // VEVENTs in the last file read (before the doctor filter)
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
 *     (only inside the window the file covers - older ones just aged out)
 *  5. record hashes, time, counts
 * The feed is stored under config.feedId (a hash), never under the URL itself.
 */
async function pollOnce(feedUrl) {
  const feedId = config.feedId;
  const started = Date.now();
  runtime.pollCount += 1;
  runtime.lastCheckedAt = new Date();

  // 1. Fetch
  const { body, hash } = await fetchFeed(feedUrl);

  // 2. Hash check
  const state = await SyncState.findOne({ feedId }).lean();
  if (state && state.lastHash === hash) {
    runtime.lastResult = 'unchanged';
    runtime.quietPolls += 1;
    runtime.lastError = null;
    runtime.lastOkAt = new Date();
    return { result: 'unchanged' };
  }

  // 3. Parse
  const { events: feedEvents, total, windowStart } = parseFeed(body, { doctor: config.doctor });
  // A calendar file with no appointments at all is almost certainly a broken
  // export; refuse it rather than marking every stored appointment cancelled.
  if (total === 0) throw new Error('Feed has no appointments - ignored, kept the last good data');
  runtime.lastFeedEvents = total;
  const lHash = listHash(feedEvents);
  const now = new Date();

  // 3b. Same appointments, only the export changed (new UIDs / DTSTAMP).
  if (state && state.listHash === lHash) {
    await SyncState.updateOne({ feedId }, { $set: { lastHash: hash } });
    await SyncLog.create({
      at: now,
      result: 'reexport',
      feedHash: hash,
      durationMs: Date.now() - started,
      counts: { added: 0, updated: 0, cancelled: 0, unchanged: feedEvents.size },
      changes: [],
    });
    runtime.lastResult = 'reexport';
    runtime.quietPolls += 1;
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
  // is part of the fingerprint. Appointments that start before the first one
  // in the file are not cancelled: Practo's export window moved past them.
  for (const old of existing) {
    if (feedEvents.has(old.key) || old.status === 'cancelled') continue;
    if (windowStart && old.start && old.start < windowStart) continue;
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

  // Nothing to update (e.g. only old appointments aged out of Practo's
  // window): remember the new hashes, but report it like a re-export so it
  // doesn't show up as a change.
  if (!changes.length) {
    await SyncState.updateOne({ feedId }, { $set: { lastHash: hash, listHash: lHash } }, { upsert: true });
    await SyncLog.create({
      at: now,
      result: 'reexport',
      feedHash: hash,
      durationMs: Date.now() - started,
      counts,
      changes: [],
    });
    runtime.lastResult = 'reexport';
    runtime.quietPolls += 1;
    runtime.lastError = null;
    runtime.lastOkAt = now;
    return { result: 'reexport', unchanged: counts.unchanged };
  }

  // 5. Record hash, sync time, counts
  await SyncState.updateOne(
    { feedId },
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
  runtime.quietPolls = 0;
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

/**
 * On-demand sync ("Sync now", ?sync=true). Reaches the feed at most once per
 * config.minSyncGapSeconds, so pressing the button repeatedly can't hammer Practo.
 */
async function runSyncOnDemand(feedUrl) {
  const gapMs = config.minSyncGapSeconds * 1000;
  const last = runtime.lastCheckedAt ? runtime.lastCheckedAt.getTime() : 0;
  if (!inFlight && gapMs > 0 && Date.now() - last < gapMs) {
    const wait = Math.ceil((gapMs - (Date.now() - last)) / 1000);
    return { result: 'skipped', reason: `checked less than ${config.minSyncGapSeconds}s ago, try again in ${wait}s` };
  }
  return runSync(feedUrl);
}

module.exports = { runSync, runSyncOnDemand, runtime };
