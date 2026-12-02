const mongoose = require('mongoose');

async function connectDB(uri) {
  await mongoose.connect(uri);
  console.log(`[db] connected to ${mongoose.connection.name}`);
}

module.exports = { connectDB };
