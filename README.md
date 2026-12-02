# ICS Polling POC

A backend that polls a hosted `.ics` feed on an interval, detects added / edited / removed
events by UID, and keeps MongoDB in sync. Status page at `http://localhost:4000`.

```
feed/                     <- deploy THIS folder to Vercel
  public/calendar.ics     <- the live feed (what gets served)
  samples/calendar.v1.ics <- original 5 events
  samples/calendar.v2.ics <- demo version: 1 edited, 1 removed, 1 added
  vercel.json             <- text/calendar content type + no-cache headers
backend/
  src/index.js            <- Express app + starts scheduler
  src/scheduler.js        <- poll loop (no overlapping polls)
  src/services/fetchFeed.js   <- GET + sha256 hash
  src/services/parseFeed.js   <- node-ical -> normalized events + per-event hash
  src/services/syncService.js <- hash check, compare by UID, insert/update/cancel
  src/models/             <- Event, SyncState (last hash), SyncLog (history)
  src/routes/api.js       <- /api/status, /api/events, POST /api/sync
  public/index.html       <- status page
  scripts/demo.js         <- swap local feed between v1 / v2
```

## Run locally

1. Start MongoDB (Windows service, or `mongod --dbpath <folder>`).
2. ```bash
   cd backend
   npm install
   cp .env.example .env   # already done
   npm start
   ```
3. Open http://localhost:4000. The 5 events from the feed appear within a few seconds.

By default the backend serves `feed/public/calendar.ics` itself at
`/local-feed/calendar.ics` and polls that, so you can test without Vercel.

## Demo (section 6 of the approach)

```bash
# Against the Vercel feed: swap + git commit + push (Vercel redeploys automatically)
npm run demo:change:deploy   # edit evt-002 title, remove evt-003, add evt-006
# after the redeploy, next poll -> +1 added, 1 updated, 1 cancelled, 3 unchanged
npm run demo:reset:deploy    # back to v1

# Local only (FEED_URL pointing at /local-feed): swap the file, no push
npm run demo:change
npm run demo:reset

npm run db:clear             # wipe DB to start over
```

## Host the feed on Vercel

1. Deploy the `feed` folder (Vercel dashboard: import repo and set **Root Directory = `feed`**,
   framework preset **Other**; or run `npx vercel` inside `feed/`).
2. Check `https://<your-project>.vercel.app/calendar.ics` downloads the file.
3. In `backend/.env` set `FEED_URL=https://<your-project>.vercel.app/calendar.ics`
   (and optionally `SERVE_LOCAL_FEED=false`), then restart the backend.
4. For the live demo, edit `feed/public/calendar.ics` (or copy `samples/calendar.v2.ics` over it)
   and redeploy.

## Rules when editing the .ics

- Never change an event's `UID`. A new UID = a new event.
- When editing an event, bump `SEQUENCE` and update `LAST-MODIFIED` (the backend still
  detects the change without it, but logs a warning).
- To delete: remove the whole `BEGIN:VEVENT ... END:VEVENT` block (or set `STATUS:CANCELLED`).
- Keep CRLF line endings (VS Code: bottom-right "LF/CRLF" switch).

## How change detection works

1. Fetch feed → sha256 of the body. Same as stored hash → stop (**zero DB writes**).
2. Parse events; each gets a content hash of its title, description, location, start, end,
   all-day flag, RRULE, SEQUENCE and status.
3. New UID → insert. Known UID with different content hash → update.
   UID missing from feed → `status: cancelled`, `cancelReason: removed_from_feed` (never deleted;
   restored if it comes back).
4. Save the new feed hash + sync time + counts, and append a sync log entry.

`uid` has a unique index, so duplicates are impossible even if something goes wrong.

Out of scope (per the approach doc): auth, multiple users/feeds, webhooks, retry/backoff,
recurring-event expansion (RRULE is stored as text only).
