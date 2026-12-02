/**
 * Local demo helper. Swaps the locally served feed between two versions:
 *
 *   npm run demo:change  -> v2: edits evt-002 title (SEQUENCE 0->1),
 *                               removes evt-003, adds evt-006
 *   npm run demo:reset   -> v1: the original 5 events
 *
 * For the real demo on Vercel, do the same edit to feed/public/calendar.ics
 * and redeploy (or just copy samples/calendar.v2.ics over it).
 */
const fs = require('fs');
const path = require('path');

const feedDir = path.resolve(__dirname, '../../feed');
const target = path.join(feedDir, 'public/calendar.ics');
const versions = {
  change: path.join(feedDir, 'samples/calendar.v2.ics'),
  reset: path.join(feedDir, 'samples/calendar.v1.ics'),
};

const mode = process.argv[2];
if (!versions[mode]) {
  console.error('Usage: node scripts/demo.js <change|reset>');
  process.exit(1);
}

fs.copyFileSync(versions[mode], target);
console.log(`feed/public/calendar.ics <- ${path.basename(versions[mode])}`);
if (mode === 'change') {
  console.log('  ~ evt-002 title changed (SEQUENCE 1)');
  console.log('  - evt-003 removed');
  console.log('  + evt-006 added');
}
