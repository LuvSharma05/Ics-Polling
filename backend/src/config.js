require('dotenv').config();

const config = {
  port: Number(process.env.PORT) || 4000,
  mongoUri: process.env.MONGO_URI || 'mongodb://127.0.0.1:27017/ics_polling',
  feedUrl: process.env.FEED_URL || 'http://localhost:4000/local-feed/calendar.ics',
  pollIntervalSeconds: Math.max(5, Number(process.env.POLL_INTERVAL_SECONDS) || 15),
  serveLocalFeed: (process.env.SERVE_LOCAL_FEED || 'true').toLowerCase() === 'true',
};

module.exports = config;
