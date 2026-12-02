/**
 * Demo helper. Swaps the feed between two versions:
 *
 *   npm run demo:change  -> v2: edits evt-002 title (SEQUENCE 0->1),
 *                               removes evt-003, adds evt-006
 *   npm run demo:reset   -> v1: the original 5 events
 *
 * Add --deploy to also commit + push feed/public/calendar.ics to GitHub,
 * which makes Vercel redeploy the feed:
 *
 *   npm run demo:change:deploy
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
  reset: path.join(feedDir, 'samples/calendar.v1.ics'),
};

const mode = process.argv[2];
const deploy = process.argv.includes('--deploy');
if (!versions[mode]) {
  console.error('Usage: node scripts/demo.js <change|reset> [--deploy]');
  process.exit(1);
}

fs.copyFileSync(versions[mode], target);
console.log(`feed/public/calendar.ics <- ${path.basename(versions[mode])}`);
if (mode === 'change') {
  console.log('  ~ evt-002 title changed (SEQUENCE 1)');
  console.log('  - evt-003 removed');
  console.log('  + evt-006 added');
}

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
  git('commit', '-m', `demo: feed ${mode === 'change' ? 'v2 (edit/add/remove)' : 'v1 (reset)'}`, '--', 'feed/public/calendar.ics');
  console.log('\nCommitted. Pushing to GitHub...');
  execFileSync('git', ['push'], { cwd: repoRoot, stdio: 'inherit' });
  console.log('\nPushed. Vercel will redeploy in ~20-60s; the next poll after that picks up the change.');
} catch (err) {
  console.error('\nGit step failed:', (err.stderr || err.message).toString().trim());
  process.exit(1);
}
