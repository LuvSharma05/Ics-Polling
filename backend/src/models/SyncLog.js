const mongoose = require('mongoose');

/**
 * History of poll cycles that did something (feed changed, or an error).
 * Unchanged polls are NOT logged to the DB, so an idle feed causes zero writes.
 */
const syncLogSchema = new mongoose.Schema({
  at: { type: Date, default: Date.now, index: true },
  result: { type: String, enum: ['synced', 'reexport', 'error'], required: true },
  feedHash: String,
  durationMs: Number,
  counts: {
    added: Number,
    updated: Number,
    cancelled: Number,
    unchanged: Number,
  },
  changes: [
    {
      _id: false,
      type: { type: String }, // added | updated | cancelled
      key: String,
      uid: String,
      summary: String,
      fields: [String], // which fields changed (for updates)
    },
  ],
  error: String,
});

module.exports = mongoose.model('SyncLog', syncLogSchema);
