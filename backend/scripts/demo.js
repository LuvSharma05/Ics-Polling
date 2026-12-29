/**
 * Test mode helper (FEED_URL left at the local sample feed). Swaps the file the
 * backend serves at /local-feed/calendar.ics between versions of the
 * anonymised Dr Nitesh calendar (671 appointments):
 *
 *   npm run demo:reset     -> v1: the original export
 *   npm run demo:reexport  -> same appointments, new export (every UID and
 *                             DTSTAMP changed) -> nothing should change
 *   npm run demo:change    -> v2 (also a new export):
 *                             + 30 Dec 09:00 booked (Patient 389)
 *                             - 30 Dec 11:00 cancelled (Patient 272)
 *                             + 31 Dec morning filled (Patients 390-395)
 *
 * Then press "Poll now" on the status page (or wait for the next poll).
 */
const fs = require('fs');
const path = require('path');

const root = path.resolve(__dirname, '..');
const target = path.join(root, 'local-feed/calendar.ics');
const versions = {
  change: path.join(root, 'samples/calendar.v2.ics'),
  reexport: path.join(root, 'samples/calendar.reexport.ics'),
  reset: path.join(root, 'samples/calendar.v1.ics'),
};

const mode = process.argv[2];
if (!versions[mode]) {
  console.error('Usage: node scripts/demo.js <change|reexport|reset>');
  process.exit(1);
}

fs.copyFileSync(versions[mode], target);
console.log(`local-feed/calendar.ics <- samples/${path.basename(versions[mode])}`);
const notes = {
  change: [
    '  + 30 Dec 09:00 booked (Patient 389)',
    '  - 30 Dec 11:00 cancelled (Patient 272)',
    '  + 31 Dec morning filled (Patients 390-395)',
    '  (every UID is new - matching is by start + end + name)',
  ],
  reexport: ['  same 671 appointments, every UID and DTSTAMP new -> expect "re-export", 0 changes'],
  reset: ['  original export, 671 appointments'],
};
notes[mode].forEach((l) => console.log(l));
console.log('\nOnly used in test mode (FEED_URL not set). Press "Poll now" on the status page.');
