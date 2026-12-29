require('dotenv').config();
const crypto = require('crypto');

const feedUrl = process.env.FEED_URL || 'http://localhost:4000/local-feed/calendar.ics';

/** Feed URL with long path parts (tokens) and the query string hidden, for logs and the status page. */
function maskUrl(url) {
  try {
    const u = new URL(url);
    const path = u.pathname
      .split('/')
      .map((p) => (p.length >= 20 ? '****' : p))
      .join('/');
    return `${u.host}${path}`;
  } catch {
    return '(invalid FEED_URL)';
  }
}

const isLocalFeed = /^https?:\/\/(localhost|127\.0\.0\.1)(:|\/)/i.test(feedUrl);
const minGap = Number(process.env.MIN_SYNC_GAP_SECONDS);

const config = {
  port: Number(process.env.PORT) || 4000,
  mongoUri: process.env.MONGO_URI || 'mongodb://127.0.0.1:27017/ics_polling',
  feedUrl, // secret when it is a Practo link: never log, return or store it as is
  feedLabel: maskUrl(feedUrl),
  // stored in MongoDB instead of the URL itself
  feedId: crypto.createHash('sha256').update(feedUrl).digest('hex').slice(0, 16),
  isLocalFeed,
  pollIntervalSeconds: Math.max(5, Number(process.env.POLL_INTERVAL_SECONDS) || 900),
  // on-demand syncs ("Sync now", ?sync=true) reach the feed at most this often
  minSyncGapSeconds: Number.isFinite(minGap) && minGap >= 0 ? minGap : isLocalFeed ? 0 : 60,
  // only keep this doctor's appointments; empty = keep all
  doctor: (process.env.DOCTOR || '').trim(),
  serveLocalFeed: (process.env.SERVE_LOCAL_FEED || 'true').toLowerCase() === 'true',
};

module.exports = config;
