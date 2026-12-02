const mongoose = require('mongoose');

/**
 * One document per iCalendar UID. The UID is the identity we compare on,
 * so it has a unique index — that is what makes duplicates impossible.
 */
const eventSchema = new mongoose.Schema(
  {
    uid: { type: String, required: true, unique: true, index: true },
    summary: String,
    description: String,
    location: String,
    start: Date,
    end: Date,
    allDay: { type: Boolean, default: false },
    rrule: String, // stored as text only; recurrence expansion is out of scope
    sequence: { type: Number, default: 0 },
    lastModified: Date, // LAST-MODIFIED from the feed

    // 'confirmed' | 'tentative' | 'cancelled'
    status: { type: String, default: 'confirmed', index: true },
    // why it is cancelled: 'removed_from_feed' or 'status_cancelled'
    cancelReason: String,

    // sha256 of the fields above, used to tell "changed" from "unchanged"
    contentHash: { type: String, required: true },

    firstSeenAt: Date,
    lastChangedAt: Date,
    cancelledAt: Date,
  },
  { timestamps: true }
);

module.exports = mongoose.model('Event', eventSchema);
