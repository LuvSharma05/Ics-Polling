const mongoose = require('mongoose');

/**
 * Single document (one per feed URL) that remembers the hash of the last
 * processed feed body. Survives restarts, so an unchanged feed is skipped
 * even right after the server boots.
 */
const syncStateSchema = new mongoose.Schema(
  {
    feedUrl: { type: String, required: true, unique: true },
    lastHash: String,
    lastSyncAt: Date, // last time the feed actually changed and we synced it
    lastCounts: {
      added: Number,
      updated: Number,
      cancelled: Number,
      unchanged: Number,
    },
  },
  { timestamps: true }
);

module.exports = mongoose.model('SyncState', syncStateSchema);
