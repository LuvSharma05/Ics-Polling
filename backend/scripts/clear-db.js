// Wipes events, sync state and logs so you can re-run the demo from scratch.
const mongoose = require('mongoose');
const config = require('../src/config');

(async () => {
  await mongoose.connect(config.mongoUri);
  for (const name of ['events', 'syncstates', 'synclogs']) {
    await mongoose.connection.db.collection(name).deleteMany({});
  }
  console.log(`Cleared events, syncstates and synclogs in ${mongoose.connection.name}`);
  await mongoose.disconnect();
})().catch((e) => {
  console.error(e.message);
  process.exit(1);
});
