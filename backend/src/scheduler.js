const { runSync } = require('./services/syncService');

/**
 * Simple self-rescheduling loop: the next poll is scheduled only after the
 * current one finishes, so polls can never overlap even if a fetch is slow.
 */
function startScheduler({ feedUrl, intervalSeconds }) {
  let timer = null;
  let stopped = false;

  const tick = async () => {
    const r = await runSync(feedUrl);
    const time = new Date().toLocaleTimeString();
    if (r.result === 'synced') {
      const c = r.counts;
      console.log(
        `[poll ${time}] feed changed -> added ${c.added}, updated ${c.updated}, cancelled ${c.cancelled}, unchanged ${c.unchanged}`
      );
      for (const ch of r.changes) {
        const extra = ch.fields?.length ? ` (${ch.fields.join(', ')})` : '';
        console.log(`    ${ch.type.padEnd(9)} ${ch.uid}  "${ch.summary}"${extra}`);
      }
    } else if (r.result === 'unchanged') {
      console.log(`[poll ${time}] unchanged (hash match) - skipped`);
    } else {
      console.error(`[poll ${time}] error: ${r.error}`);
    }
    if (!stopped) timer = setTimeout(tick, intervalSeconds * 1000);
  };

  console.log(`[scheduler] polling ${feedUrl} every ${intervalSeconds}s`);
  tick();

  return () => {
    stopped = true;
    clearTimeout(timer);
  };
}

module.exports = { startScheduler };
