const mongoose = require('mongoose');

/**
 * One document per appointment.
 *
 * Practo puts the export time inside every UID, so the same appointment gets
 * a new UID on every export. We therefore identify an appointment by its
 * fingerprint `key` = start + end + title (+ "#2", "#3" for exact duplicates)
 * and keep the UID only for reference.
 */
const eventSchema = new mongoose.Schema(
  {
    key: { type: String, required: true, unique: true },
    uid: String, // UID from the latest feed that contained this appointment
    summary: String,
    description: String,
    location: String,
    start: { type: Date, index: true }, // free-slot lookups query by day
    end: Date,
    allDay: { type: Boolean, default: false },
    rrule: String, // stored as text only; recurrence expansion is out of scope
    sequence: { type: Number, default: 0 },
    lastModified: Date, // LAST-MODIFIED from the feed

    // 'confirmed' | 'tentative' | 'cancelled'
    status: { type: String, default: 'confirmed', index: true },
    // why it is cancelled: 'removed_from_feed' or 'status_cancelled'
    cancelReason: String,

    // sha256 of the content fields, used to tell "changed" from "unchanged"
    contentHash: { type: String, required: true },

    firstSeenAt: Date,
    lastChangedAt: Date,
    cancelledAt: Date,
  },
  { timestamps: true }
);

module.exports = mongoose.model('Event', eventSchema);
