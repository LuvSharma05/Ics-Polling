const dns = require('dns');
const mongoose = require('mongoose');

// mongodb+srv:// URIs need a DNS SRV lookup. Some routers / mobile hotspots
// refuse SRV queries ("querySrv ECONNREFUSED"), so on that error we retry
// once using public DNS servers.
const PUBLIC_DNS = ['8.8.8.8', '1.1.1.1'];

async function connectDB(uri) {
  try {
    await mongoose.connect(uri);
  } catch (err) {
    if (!/querySrv|ENOTFOUND|ETIMEOUT|ECONNREFUSED/.test(err.message) || !uri.startsWith('mongodb+srv')) {
      throw err;
    }
    console.warn(`[db] DNS lookup failed (${err.message}); retrying with public DNS ${PUBLIC_DNS.join(', ')}`);
    dns.setServers(PUBLIC_DNS);
    await mongoose.connect(uri);
  }
  console.log(`[db] connected to ${mongoose.connection.name}`);
}

module.exports = { connectDB };
