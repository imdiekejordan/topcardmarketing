import test from 'node:test';
import assert from 'node:assert/strict';
import { periods, startOn, summarize, add } from '../views/summary.js';
const v = (day, views, o = {}) => ({ platform: 'TikTok', id: day + views, title: 'T ' + views, link: 'https://x.test/', day, views, likes: views / 100, comments: 0, shares: 0, type: null, ...o });
const D = (videos, dates = [], values = []) => ({ dates, platforms: [{ name: 'TikTok', values }], videos });
const text = s => s.rows[0].notes.map(x => x.text).join('\n');

test('months: the one under way is compared with the same days', () => {
  const p = periods('2025-01-01', '2026-12-31', 'month'); assert.equal(p[0].partial, false); assert.deepEqual([p[0].from, p[0].to, p[0].prev.from, p[0].prev.to], ['2026-12-01', '2026-12-31', '2026-11-01', '2026-11-30']);
  const q = periods('2025-01-01', '2026-03-30', 'month'); assert.deepEqual([q[0].partial, q[0].prev.to], [true, '2026-02-28']);
  const e = periods('2025-01-01', '2027-01-03', 'month'); assert.equal(startOn(e), 1); assert.equal(e[0].prev.to, '2026-12-03'); assert.equal(p.at(-1).from, '2025-02-01');
});
test('weeks run Sunday to Saturday, starting on the last full one', () => {
  const p = periods('2026-01-01', '2026-12-31', 'week'); assert.deepEqual([p[0].from, p[0].to, p[0].prev.to], ['2026-12-27', '2026-12-31', '2026-12-24']);
  assert.equal(startOn(p), 1); assert.deepEqual([p[1].from, p[1].to, p[1].partial], ['2026-12-20', '2026-12-26', false]);
});
const r = periods('2025-01-01', '2026-12-31', 'month')[0];
test('totals, middle video and followers', () => {
  const s = summarize(D([v('2026-12-05', 100), v('2026-12-06', 300), v('2026-12-07', 200), v('2026-11-05', 1200)], ['2026-11-01', '2026-12-01', '2026-12-31'], [10, 30, 90]), r, '2026-12-31'), x = s.rows[0];
  assert.deepEqual([x.now.views, x.now.posted, x.now.typical, x.now.rate, x.now.followers, x.was.followers], [600, 3, 200, 1, 60, 20]); assert.match(s.line, /^600 views on 3 videos, down 50% from Nov 1 to Nov 30\. TikTok moved the most, down 600\./);
});
test('no follower count near the date means no number, not a guess', () => assert.equal(summarize(D([], ['2026-12-31'], [5]), r, '2026-12-31').rows[0].now.followers, null));
test('says when a drop is one big video', () => {
  const s = summarize(D([...Array(10)].flatMap((_, i) => [v(add('2026-12-01', i * 3), 1000), v(add('2026-11-01', i * 2), 1000)]).concat(v('2026-11-20', 90000, { title: 'Meal deductions #tax' }))), r, '2026-12-31');
  assert.match(text(s), /one big video: “Meal deductions”, with 90,000 views\. Without it, views would be about the same/);
});
test('names a type that usually does badly, only with enough history', () => {
  const old = [...Array(20)].map((_, i) => v(add('2026-08-01', i * 4), i % 2 ? 1000 : 200, { type: i % 2 ? 'Regular Video' : 'Podcast Promotion' })), now = [1, 5, 9, 13].map(d => v(add('2026-12-01', d), 200, { type: 'Podcast Promotion' }));
  assert.match(text(summarize(D([...old, ...now]), r, '2026-12-31')), /4 of 4 videos were Podcast Promotion\. That usually gets 200 views here, against 600/);
  assert.doesNotMatch(text(summarize(D([...old.slice(0, 6), ...now]), r, '2026-12-31')), /Podcast/);
});
test('nothing posted, and long gaps', () => {
  assert.match(text(summarize(D([v('2026-11-05', 10)]), r, '2026-12-31')), /Nothing was posted here\. The month before had 1 video/);
  assert.match(text(summarize(D([v('2026-12-01', 10), v('2026-12-20', 10)]), r, '2026-12-31')), /18 days in a row, Dec 2 to Dec 19/);
});
test('a weak topic is only blamed after several different hooks', () => {
  const make = hooks => { const old = [...Array(24)].map((_, i) => v(add('2026-08-01', i * 4), i % 2 ? 1000 : 200, { topic: i % 2 ? 'Meals' : 'Travel', hook: i % 2 ? 'Story' : hooks[(i / 2) % hooks.length] })); return text(summarize(D([...old, ...[1, 5, 9, 13].map(d => v(add('2026-12-01', d), 200, { topic: 'Travel', hook: hooks[0] }))]), r, '2026-12-31')); };
  assert.match(make(['Question', 'Warning', 'News']), /Travel videos usually get 200 views.*3 different hooks, so it looks like the topic itself/); 
  const one = make(['Question']); assert.doesNotMatch(one, /Travel videos/); assert.match(one, /used Question as the hook/);
});
