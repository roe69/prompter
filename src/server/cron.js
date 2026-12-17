'use strict';
// The next time a 5-field cron expression (minute hour day-of-month month day-of-week, local
// time) matches: for showing when a CLI's scheduled job runs next (runs.js schedules). Takes
// numbers, *, ranges, steps and lists; day 7 is Sunday too. Null for anything else.

const BOUNDS = [[0, 59], [0, 23], [1, 31], [1, 12], [0, 7]];

function field(spec, [lo, hi]) {
  const set = new Set();
  for (const part of String(spec).split(',')) {
    const m = /^(\*|(\d+)(?:-(\d+))?)(?:\/(\d+))?$/.exec(part);
    if (!m) return null;
    let a = m[1] === '*' ? lo : Number(m[2]), b = m[1] === '*' ? hi : m[3] != null ? Number(m[3]) : m[4] ? hi : a;
    const step = m[4] ? Number(m[4]) : 1;
    if (!(step > 0) || a < lo || b > hi || a > b) return null;
    for (let v = a; v <= b; v += step) set.add(v);
  }
  return set;
}

/** The next match strictly after `from` (ms), within about a year; null when none or unreadable. */
function cronNext(expr, from = Date.now()) {
  const parts = String(expr || '').trim().split(/\s+/);
  if (parts.length !== 5) return null;
  const f = parts.map((p, i) => field(p, BOUNDS[i]));
  if (f.some(x => !x)) return null;
  if (f[4].has(7)) f[4].add(0);
  // Standard cron: with both day fields restricted, either may match.
  const domAny = parts[2] === '*', dowAny = parts[4] === '*';
  const dayOk = d => {
    const dom = f[2].has(d.getDate()), dow = f[4].has(d.getDay());
    return domAny && dowAny ? true : domAny ? dow : dowAny ? dom : dom || dow;
  };
  const t = new Date(from); t.setSeconds(0, 0); t.setMinutes(t.getMinutes() + 1);
  for (let i = 0; i < 400 * 24 * 60; i++) {
    if (!f[3].has(t.getMonth() + 1) || !dayOk(t)) { t.setDate(t.getDate() + 1); t.setHours(0, 0, 0, 0); continue; }
    if (!f[1].has(t.getHours())) { t.setHours(t.getHours() + 1, 0, 0, 0); continue; }
    if (!f[0].has(t.getMinutes())) { t.setMinutes(t.getMinutes() + 1); continue; }
    return t.getTime();
  }
  return null;
}

module.exports = { cronNext };
