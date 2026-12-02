const crypto = require('crypto');

/**
 * GET the feed and return its raw text plus a sha256 hash of it.
 * We ask intermediaries not to serve a cached copy, but some CDNs may
 * still do so for a few minutes (see "Things to keep in mind").
 */
async function fetchFeed(url) {
  const res = await fetch(url, {
    headers: {
      Accept: 'text/calendar, text/plain;q=0.9, */*;q=0.1',
      'Cache-Control': 'no-cache',
      Pragma: 'no-cache',
      'User-Agent': 'ics-polling-poc/1.0',
    },
    signal: AbortSignal.timeout(15000),
  });

  if (!res.ok) {
    throw new Error(`Feed request failed: HTTP ${res.status} ${res.statusText}`);
  }

  const body = await res.text();
  if (!body.includes('BEGIN:VCALENDAR')) {
    throw new Error('Response is not an iCalendar file (no BEGIN:VCALENDAR)');
  }

  const hash = crypto.createHash('sha256').update(body).digest('hex');
  return { body, hash };
}

module.exports = { fetchFeed };
