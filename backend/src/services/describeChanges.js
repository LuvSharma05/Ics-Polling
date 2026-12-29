/**
 * Turns the raw change list of one sync (added / updated / cancelled by
 * fingerprint key) into rows a person can read:
 *
 *   booked          a new appointment
 *   cancelled       an appointment that is gone
 *   moved           same patient, cancelled at one time and added at another
 *   renamed         same time, the name was corrected ("pooja" -> "pooja sheth")
 *   updated         same appointment, other details changed
 *
 * The fingerprint contains time and name, so a move or a name fix arrives as
 * one cancelled + one added; they are paired up here.
 */

const stripDoctor = (s) => String(s || '').replace(/\s*\((dr\.?[^)]*)\)\s*$/i, '').trim();
const norm = (s) => stripDoctor(s).toLowerCase().replace(/\s+/g, ' ');

function parseKey(key) {
  const [s, e] = String(key || '').split('|');
  const ok = (x) => x && x !== '-';
  return { start: ok(s) ? s : null, end: ok(e) ? e : null };
}

// "pooja" vs "pooja sheth", "Jatinder Saini" vs "jatindar singh": one name
// starts with the other, or they share the first word.
function sameish(a, b) {
  const x = norm(a), y = norm(b);
  if (!x || !y) return false;
  return x.startsWith(y) || y.startsWith(x) || x.split(' ')[0] === y.split(' ')[0];
}

function describeChanges(changes = []) {
  const rows = [];
  const added = [];
  const cancelled = [];
  for (const ch of changes) {
    const item = { ...parseKey(ch.key), name: stripDoctor(ch.summary), raw: ch };
    if (ch.type === 'added') added.push(item);
    else if (ch.type === 'cancelled') cancelled.push(item);
    else rows.push({ kind: 'updated', start: item.start, end: item.end, name: item.name, fields: ch.fields || [] });
  }

  const usedA = new Set();
  for (const c of cancelled) {
    // same patient at another time -> moved
    let i = added.findIndex((a, j) => !usedA.has(j) && norm(a.name) === norm(c.name) && a.start !== c.start);
    if (i >= 0) {
      usedA.add(i);
      rows.push({ kind: 'moved', start: added[i].start, end: added[i].end, name: added[i].name,
        fromStart: c.start, fromEnd: c.end });
      continue;
    }
    // same time, name corrected -> renamed
    i = added.findIndex((a, j) => !usedA.has(j) && a.start === c.start && a.end === c.end && sameish(a.name, c.name));
    if (i >= 0) {
      usedA.add(i);
      rows.push({ kind: 'renamed', start: c.start, end: c.end, name: added[i].name, fromName: c.name });
      continue;
    }
    rows.push({ kind: 'cancelled', start: c.start, end: c.end, name: c.name });
  }
  added.forEach((a, j) => {
    if (!usedA.has(j)) rows.push({ kind: 'booked', start: a.start, end: a.end, name: a.name });
  });

  rows.sort((a, b) => String(a.start).localeCompare(String(b.start)));
  const summary = rows.reduce((m, r) => ((m[r.kind] = (m[r.kind] || 0) + 1), m), {});
  return { rows, summary };
}

module.exports = { describeChanges };
