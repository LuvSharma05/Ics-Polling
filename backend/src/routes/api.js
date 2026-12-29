const express = require('express');
const Event = require('../models/Event');
const SyncState = require('../models/SyncState');
const SyncLog = require('../models/SyncLog');
const { runSyncOnDemand, runtime } = require('../services/syncService');
const { findFreeSlots } = require('../services/freeSlots');
const clinic = require('../clinic');

module.exports = function apiRouter(config) {
  const router = express.Router();

  // Status: last sync time + counts, plus live poller info
  router.get('/status', async (req, res, next) => {
    try {
      const [state, totals, recent] = await Promise.all([
        SyncState.findOne({ feedId: config.feedId }).lean(),
        Event.aggregate([{ $group: { _id: '$status', n: { $sum: 1 } } }]),
        // a first sync lists every appointment; cap the change list per entry
        SyncLog.find({}, { changes: { $slice: 100 } }).sort({ at: -1 }).limit(15).lean(),
      ]);
      res.json({
        feed: config.feedLabel, // masked - the real link stays in .env
        doctor: config.doctor || null,
        pollIntervalSeconds: config.pollIntervalSeconds,
        poller: runtime,
        lastSyncAt: state?.lastSyncAt ?? null,
        lastHash: state?.lastHash ?? null,
        lastCounts: state?.lastCounts ?? null,
        totals: Object.fromEntries(totals.map((t) => [t._id, t.n])),
        recent,
      });
    } catch (e) {
      next(e);
    }
  });

  // All stored events (?status=confirmed|cancelled to filter)
  router.get('/events', async (req, res, next) => {
    try {
      const filter = req.query.status ? { status: req.query.status } : {};
      const events = await Event.find(filter, {
        key: 1, uid: 1, summary: 1, start: 1, end: 1, allDay: 1,
        status: 1, cancelReason: 1, lastChangedAt: 1, firstSeenAt: 1,
      }).sort({ start: 1 }).lean();
      res.json(events);
    } catch (e) {
      next(e);
    }
  });

  // Free slots for one day.
  //   GET /api/free-slots?date=2026-12-30&period=morning&limit=5[&sync=true][&detail=true]
  // sync=true polls the feed first, for the freshest answer.
  // detail=true adds every slot of the day with who booked it.
  router.get('/free-slots', async (req, res, next) => {
    try {
      let sync = null;
      if (['1', 'true', 'yes'].includes(String(req.query.sync).toLowerCase())) {
        sync = await runSyncOnDemand(config.feedUrl);
      }
      const result = await findFreeSlots({
        date: req.query.date,
        period: req.query.period || 'any',
        limit: req.query.limit,
        detail: ['1', 'true', 'yes'].includes(String(req.query.detail).toLowerCase()),
      });
      const state = await SyncState.findOne({ feedId: config.feedId }, { updatedAt: 1, lastSyncAt: 1 }).lean();
      res.json({
        ...result,
        // data is as fresh as the last successful read of the feed
        asOf: runtime.lastOkAt ?? state?.updatedAt ?? null,
        lastChangeAt: state?.lastSyncAt ?? null,
        sync: sync && { result: sync.result, error: sync.error, reason: sync.reason },
      });
    } catch (e) {
      if (e.status) return res.status(e.status).json({ error: e.message });
      next(e);
    }
  });

  // The fixed clinic settings the slot finder uses
  router.get('/clinic', (req, res) => {
    res.json({ ...clinic, leavePattern: clinic.leavePattern.source });
  });

  // Trigger a poll right now (handy for demos)
  router.post('/sync', async (req, res) => {
    res.json(await runSyncOnDemand(config.feedUrl));
  });

  return router;
};
