/**
 * Demo helper. Swaps the feed between versions of the anonymised
 * Dr Nitesh calendar (671 appointments):
 *
 *   npm run demo:reset     -> v1: the original export
 *   npm run demo:reexport  -> same appointments, new export (every UID and
 *                             DTSTAMP changed) -> nothing should change
 *   npm run demo:change    -> v2 (also a new export):
 *                             + 30 Dec 09:00 booked (Patient 389)
 *                             - 30 Dec 11:00 cancelled (Patient 272)
 *                             + 31 Dec morning filled (Patients 390-395)
 *
 * Add --deploy to also commit + push feed/public/calendar.ics to GitHub,
 * which makes Vercel redeploy the feed:
 *
 *   npm run demo:change:deploy
 *   npm run demo:reexport:deploy
 *   npm run demo:reset:deploy
 */
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

const repoRoot = path.resolve(__dirname, '../..');
const feedDir = path.join(repoRoot, 'feed');
const target = path.join(feedDir, 'public/calendar.ics');
const versions = {
  change: path.join(feedDir, 'samples/calendar.v2.ics'),
  reexport: path.join(feedDir, 'samples/calendar.reexport.ics'),
  reset: path.join(feedDir, 'samples/calendar.v1.ics'),
};

const mode = process.argv[2];
const deploy = process.argv.includes('--deploy');
if (!versions[mode]) {
  console.error('Usage: node scripts/demo.js <change|reexport|reset> [--deploy]');
  process.exit(1);
}

fs.copyFileSync(versions[mode], target);
console.log(`feed/public/calendar.ics <- ${path.basename(versions[mode])}`);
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

if (!deploy) {
  console.log('\nFile swapped locally only. Push it (or use the :deploy script) to update Vercel.');
  process.exit(0);
}

const git = (...args) =>
  execFileSync('git', args, { cwd: repoRoot, stdio: 'pipe' }).toString().trim();

try {
  // Only touch the feed file, so unrelated work-in-progress is never committed.
  const changed = git('status', '--porcelain', '--', 'feed/public/calendar.ics');
  if (!changed) {
    console.log('\nFeed already at this version - nothing to commit or push.');
    process.exit(0);
  }
  git('add', '--', 'feed/public/calendar.ics');
  const label = { change: 'v2 (book/cancel/fill)', reexport: 're-export (new UIDs)', reset: 'v1 (reset)' }[mode];
  git('commit', '-m', `demo: feed ${label}`, '--', 'feed/public/calendar.ics');
  console.log('\nCommitted. Pushing to GitHub...');
  execFileSync('git', ['push'], { cwd: repoRoot, stdio: 'inherit' });
  console.log('\nPushed. Vercel will redeploy in ~20-60s; the next poll after that picks up the change.');
} catch (err) {
  console.error('\nGit step failed:', (err.stderr || err.message).toString().trim());
  process.exit(1);
}
