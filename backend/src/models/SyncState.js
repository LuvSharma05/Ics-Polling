const mongoose = require('mongoose');

/**
 * Single document (one per feed)  that remembers what the last processed
 * feed looked like. Survives restarts, so an unchanged feed is skipped even
 * right after the server boots.
 */
const syncStateSchema = new mongoose.Schema(
  {
    // sha256 of the feed URL (first 16 hex chars) - the URL itself is a secret
    feedId: { type: String, required: true, unique: true },
    lastHash: String, // sha256 of the raw feed body (cheapest check)
    // sha256 of the sorted appointment fingerprints + content hashes.
    // A re-export with new UIDs / DTSTAMPs but the same appointments
    // has a different body hash but the same listHash.
    listHash: String,
    lastSyncAt: Date, // last time the appointments actually changed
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
