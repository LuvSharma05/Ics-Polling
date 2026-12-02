const path = require('path');
const express = require('express');
const mongoose = require('mongoose');
const config = require('./config');
const { connectDB } = require('./db');
const apiRouter = require('./routes/api');
const { startScheduler } = require('./scheduler');

async function main() {
  await connectDB(config.mongoUri);

  const app = express();
  app.use(express.json());

  // Optional: serve ../feed/public locally so the POC works before Vercel is set up.
  if (config.serveLocalFeed) {
    const feedDir = path.resolve(__dirname, '../../feed/public');
    app.use(
      '/local-feed',
      express.static(feedDir, {
        etag: false,
        lastModified: false,
        setHeaders: (res) => {
          res.setHeader('Content-Type', 'text/calendar; charset=utf-8');
          res.setHeader('Cache-Control', 'no-store');
        },
      })
    );
  }

  app.use('/api', apiRouter(config));
  app.use(express.static(path.resolve(__dirname, '../public')));

  app.use((err, req, res, next) => {
    console.error(err);
    res.status(500).json({ error: err.message });
  });

  const server = app.listen(config.port, () => {
    console.log(`[http] status page: http://localhost:${config.port}`);
    if (config.serveLocalFeed) {
      console.log(`[http] local feed:  http://localhost:${config.port}/local-feed/calendar.ics`);
    }
    const stop = startScheduler({
      feedUrl: config.feedUrl,
      intervalSeconds: config.pollIntervalSeconds,
    });

    const shutdown = async () => {
      stop();
      server.close();
      await mongoose.disconnect();
      process.exit(0);
    };
    process.on('SIGINT', shutdown);
    process.on('SIGTERM', shutdown);
  });
}

main().catch((err) => {
  console.error('[fatal]', err.message);
  process.exit(1);
});
