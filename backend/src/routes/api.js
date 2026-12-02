const express = require('express');
const Event = require('../models/Event');
const SyncState = require('../models/SyncState');
const SyncLog = require('../models/SyncLog');
const { runSync, runtime } = require('../services/syncService');

module.exports = function apiRouter(config) {
  const router = express.Router();

  // Status: last sync time + counts, plus live poller info
  router.get('/status', async (req, res, next) => {
    try {
      const [state, totals, recent] = await Promise.all([
        SyncState.findOne({ feedUrl: config.feedUrl }).lean(),
        Event.aggregate([{ $group: { _id: '$status', n: { $sum: 1 } } }]),
        SyncLog.find().sort({ at: -1 }).limit(15).lean(),
      ]);
      res.json({
        feedUrl: config.feedUrl,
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
      const events = await Event.find(filter).sort({ start: 1 }).lean();
      res.json(events);
    } catch (e) {
      next(e);
    }
  });

  // Trigger a poll right now (handy for demos)
  router.post('/sync', async (req, res) => {
    res.json(await runSync(config.feedUrl));
  });

  return router;
};
