const crypto = require('crypto');

// Practo's CDN refuses requests that don't look like a browser (HTTP 403),
// so the poller identifies itself like one. These are the headers that were
// tested against the Practo calendar link.
const HEADERS = {
  'User-Agent':
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
  Accept: 'text/calendar,text/html,*/*',
  'Accept-Language': 'en-US,en;q=0.9',
};

/**
 * GET the feed and return its raw text plus a sha256 hash of it.
 * Error messages never contain the URL, because a Practo link is a secret.
 */
async function fetchFeed(url) {
  let res;
  try {
    res = await fetch(url, { headers: HEADERS, signal: AbortSignal.timeout(20000) });
  } catch (err) {
    const why = err.name === 'TimeoutError' ? 'no answer within 20s' : err.cause?.code || err.message;
    throw new Error(`Feed request failed: ${why}`);
  }

  if (!res.ok) {
    const hint = res.status === 403 || res.status === 404 ? ' - blocked, or the link was revoked' : '';
    throw new Error(`Feed request failed: HTTP ${res.status}${hint}`);
  }

  const body = await res.text();
  if (!body.includes('BEGIN:VCALENDAR')) {
    const html = /<html/i.test(body) ? ' (got an HTML page - blocked, or the link was revoked)' : '';
    throw new Error(`Response is not an iCalendar file${html}`);
  }

  const hash = crypto.createHash('sha256').update(body).digest('hex');
  return { body, hash };
}

module.exports = { fetchFeed };
