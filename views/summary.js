// Month and week comparisons, and the notes that go with them. No page code in here, so it can be tested on its own.
const n = x => Math.round(x).toLocaleString('en-US'), sum = a => a.reduce((x, y) => x + y, 0);
export const add = (s, k) => { const d = new Date(s + 'T00:00:00Z'); d.setUTCDate(d.getUTCDate() + k); return d.toISOString().slice(0, 10); };
const diff = (a, b) => Math.round((new Date(b) - new Date(a)) / 864e5), dow = s => new Date(s + 'T00:00:00Z').getUTCDay();
const min = (a, b) => a < b ? a : b;
const nextMonth = s => { const d = new Date(s + 'T00:00:00Z'); d.setUTCMonth(d.getUTCMonth() + 1); return d.toISOString().slice(0, 10); };
const lastMonth = s => { const d = new Date(s + 'T00:00:00Z'); d.setUTCMonth(d.getUTCMonth() - 1); return d.toISOString().slice(0, 10); };
export const median = a => { if (!a.length) return null; const s = [...a].sort((x, y) => x - y), m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };
const label = (s, o) => new Date(s + 'T00:00:00Z').toLocaleDateString('en-US', { timeZone: 'UTC', ...o });
const DAY = { month: 'short', day: 'numeric' };

// Newest first. Weeks run Sunday to Saturday, like the content calendar.
export function periods(first, today, kind) {
  const out = [];
  let s = kind === 'month' ? today.slice(0, 8) + '01' : add(today, -dow(today));
  for (; s >= first || !out.length; s = kind === 'month' ? lastMonth(s) : add(s, -7)) {
    const end = add(kind === 'month' ? nextMonth(s) : add(s, 7), -1), partial = end > today, to = min(end, today), prevStart = kind === 'month' ? lastMonth(s) : add(s, -7);
    // A period still under way is compared with the same number of days, so it isn't marked down for being unfinished.
    const prevTo = partial ? min(add(prevStart, diff(s, to)), add(s, -1)) : add(s, -1);
    if (prevStart < first && out.length) break;
    out.push({ kind, from: s, to, partial, prev: { from: prevStart, to: prevTo },
      name: kind === 'month' ? label(s, { month: 'long', year: 'numeric' }) + (partial ? ' so far' : '') : `${label(s, DAY)} to ${label(to, DAY)}` + (partial ? ' so far' : '') });
  }
  return out;
}
// Early in a month or week there is too little to compare, so start on the last finished one.
export const startOn = list => list[0].partial && list[1] && diff(list[0].from, list[0].to) + 1 < 7 ? 1 : 0;

const pick = (v, p, r) => v.filter(x => (!p || x.platform === p) && x.day >= r.from && x.day <= r.to);
function stats(vs) {
  const seen = vs.filter(x => x.views != null), views = sum(seen.map(x => x.views)), eng = sum(seen.map(x => (x.likes || 0) + (x.comments || 0) + (x.shares || 0)));
  return { posted: vs.length, views, typical: median(seen.map(x => x.views)), rate: views ? eng / views * 100 : null, top: [...seen].sort((a, b) => b.views - a.views)[0] || null };
}
function followers(D, p, r) {
  const v = D.platforms.find(x => x.name === p)?.values || [];
  const at = d => { let best = null; D.dates.forEach((x, i) => { const g = Math.abs(diff(d, x)); if (v[i] != null && g <= 2 && (!best || g < best.g)) best = { g, v: v[i] }; }); return best?.v; };
  const a = at(r.from), b = at(add(r.to, 1));
  return a == null || b == null ? null : b - a;
}
export const change = (a, b) => a == null || !b ? null : (a - b) / b * 100;
const pct = x => Math.abs(x) >= 1000 ? Math.round(Math.abs(x) / 100) + ' times' : Math.round(Math.abs(x)) + '%';
const short = t => { t = t.replace(/#\S+/g, '').replace(/\s+/g, ' ').trim() || t; return '“' + (t.length > 60 ? t.slice(0, 57).trimEnd() + '…' : t) + '”'; };
const many = (k, w) => `${n(k)} ${w}${k === 1 ? '' : 's'}`;
const KINDS = { type: 'content', hook: 'hook', cta: 'call to action', topic: 'topic' };

function notes(D, p, r, now, was) {
  const out = [], mine = D.videos.filter(x => x.platform === p), dv = change(now.views, was.views), say = (tone, text, link) => out.push({ tone, text, link });
  const before = mine.filter(x => x.views != null && x.day < r.from && x.day >= add(r.from, -90)), normal = before.length >= 8 ? median(before.map(x => x.views)) : null;
  if (!now.posted) { say('low', was.posted ? `Nothing was posted here. The ${r.kind} before had ${many(was.posted, 'video')}.` : 'Nothing was posted here in either period.'); return out; }
  // One big video in either period is the most common reason for a swing.
  if (dv != null && dv <= -15 && was.top && was.top.views > (was.views - now.views) * .5 && was.top.views > was.views * .3) {
    const rest = change(now.views, was.views - was.top.views);
    say('low', `The ${r.kind} before had one big video: ${short(was.top.title)}, with ${n(was.top.views)} views.` + (rest == null ? '' : rest > -10 ? ` Without it, views would be ${rest > 10 ? 'up ' + pct(rest) : 'about the same'}.` : ` Even without it, views are down ${pct(rest)}.`), was.top.link);
  }
  if (now.top && now.posted > 1 && now.top.views > now.views * .4) say('high', `One video made ${Math.round(now.top.views / now.views * 100)}% of the views: ${short(now.top.title)}, with ${n(now.top.views)}.`, now.top.link);
  const dp = change(now.posted, was.posted);
  if (dp != null && Math.abs(dp) >= 20 && Math.abs(now.posted - was.posted) >= 2) say(dp < 0 ? 'low' : 'high', `${dp < 0 ? 'Fewer' : 'More'} videos went up: ${n(now.posted)}, against ${n(was.posted)}.`);
  const dn = change(now.typical, normal);
  if (dn != null && Math.abs(dn) >= 20 && now.posted >= 3) say(dn < 0 ? 'low' : 'high', `A typical video got ${n(now.typical)} views. The 90 days before, that was ${n(normal)}.`);
  for (const [key, word] of Object.entries(KINDS)) {
    const year = mine.filter(x => x.views != null && x.day < r.from && x.day >= add(r.from, -365)), base = median(year.map(x => x.views)), used = {};
    for (const x of pick(mine, p, r)) if (x[key]) used[x[key]] = (used[x[key]] || 0) + 1;
    const found = Object.entries(used).map(([name, c]) => { const h = year.filter(x => x[key] === name); return { name, c, k: h.length, m: median(h.map(x => x.views)) }; }).filter(x => x.k >= 5 && base && x.c >= Math.max(2, now.posted * .2)).map(x => ({ ...x, d: change(x.m, base) }));
    // Low views usually point at the hook. Only blame a topic once it has done badly with several different hooks.
    const hooks = name => new Set(year.filter(x => x.topic === name && x.hook).map(x => x.hook)).size;
    if (key === 'topic') { for (const x of found.filter(x => x.d <= -30 && hooks(x.name) >= 3).slice(0, 1)) say('low', `${x.name} videos usually get ${n(x.m)} views here, against ${n(base)} for a typical video. That held with ${hooks(x.name)} different hooks, so it looks like the topic itself.`); }
    else for (const x of found.filter(x => x.d <= -30).sort((a, b) => b.c - a.c).slice(0, 2)) say('low', `${n(x.c)} of ${many(now.posted, 'video')} ${key === 'type' ? (x.c === 1 ? 'was ' : 'were ') + x.name : `used ${x.name} as the ${word}`}. That usually gets ${n(x.m)} views here, against ${n(base)} for a typical video.`);
    for (const x of found.filter(x => x.d >= 30).sort((a, b) => b.d - a.d).slice(0, 1)) say('high', `${x.name} works well here${key === 'type' ? '' : ` as the ${word}`}. It usually gets ${n(x.m)} views, against ${n(base)}, and ${n(x.c)} of these used it.`);
  }
  if (now.rate != null && was.rate && now.posted >= 3 && now.rate < was.rate * .75) say('low', `Fewer people reacted. The engagement rate was ${now.rate.toFixed(1)}%, down from ${was.rate.toFixed(1)}%.`);
  const days = [...new Set(pick(mine, p, r).map(x => x.day))].sort(), marks = [add(r.from, -1), ...days, add(r.to, 1)];
  let gap = { k: 0 }; for (let i = 1; i < marks.length; i++) { const k = diff(marks[i - 1], marks[i]) - 1; if (k > gap.k) gap = { k, from: add(marks[i - 1], 1), to: add(marks[i], -1) }; }
  if (gap.k >= (r.kind === 'month' ? 5 : 3)) say('low', `Nothing was posted for ${gap.k} days in a row, ${label(gap.from, DAY)} to ${label(gap.to, DAY)}.`);
  if (dv != null && dv < 0) out.sort((a, b) => (a.tone === 'high') - (b.tone === 'high'));
  return out.slice(0, 5);
}
export function summarize(D, r, today) {
  const rows = D.platforms.map(({ name }) => {
    const now = { ...stats(pick(D.videos, name, r)), followers: followers(D, name, r) }, was = { ...stats(pick(D.videos, name, r.prev)), followers: followers(D, name, r.prev) };
    return { name, now, was, notes: notes(D, name, r, now, was) };
  });
  const tot = (r, k) => { const v = rows.map(x => x[r][k]); return k === 'followers' && v.some(x => x == null) ? null : sum(v.map(x => x || 0)); };
  const all = { now: { ...stats(pick(D.videos, null, r)), followers: tot('now', 'followers') }, was: { ...stats(pick(D.videos, null, r.prev)), followers: tot('was', 'followers') } };
  const dv = change(all.now.views, all.was.views), names = `${label(r.prev.from, DAY)} to ${label(r.prev.to, DAY)}`;
  let line = `${n(all.now.views)} views on ${many(all.now.posted, 'video')}`;
  if (dv != null) {
    line += Math.abs(dv) < 5 ? `, about the same as ${names}.` : `, ${dv < 0 ? 'down' : 'up'} ${pct(dv)} from ${names}.`;
    const moves = rows.map(x => ({ name: x.name, d: x.now.views - x.was.views })).filter(x => Math.sign(x.d) === Math.sign(dv)).sort((a, b) => Math.abs(b.d) - Math.abs(a.d));
    if (Math.abs(dv) >= 5 && moves[0]) line += ` ${moves[0].name} moved the most, ${dv < 0 ? 'down' : 'up'} ${n(Math.abs(moves[0].d))}.`;
  } else line += '.';
  const these = pick(D.videos, null, r), bare = these.filter(x => !x.type).length;
  return { rows, all, line, fresh: diff(r.to, today) < 14, bare, count: these.length };
}
