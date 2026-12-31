import { q, pool, CLIENT, today } from './db.js';
import { encrypt, decrypt } from './auth.js';
import { platforms } from './platforms.js';
// How far back to pull. Changing DAYS makes every account pull again on the next check.
export const DAYS = 730;
const HOURS = 12, running = new Map();
export const isRunning = key => running.has(key);
export async function saveResults(results) {
  const day = today();
  for (const r of results) {
    const db = await pool.connect();
    try {
      await db.query('begin');
      if (r.followers != null) await db.query(`insert into followers values($1,$2,$3,$4,'api') on conflict(client,platform,day) do update set count=excluded.count, source='api'`, [CLIENT.id, r.platform, day, r.followers]);
      for (const v of r.videos) {
        await db.query(`insert into videos(client,platform,id,title,link,posted_at,views,likes,comments,shares) values($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)
          on conflict(client,platform,id) do update set title=excluded.title, link=excluded.link, posted_at=excluded.posted_at, views=coalesce(excluded.views,videos.views),
          likes=coalesce(excluded.likes,videos.likes), comments=coalesce(excluded.comments,videos.comments), shares=coalesce(excluded.shares,videos.shares), updated_at=now()`,
          [CLIENT.id, r.platform, v.id, v.title, v.link, v.posted_at, v.views, v.likes, v.comments, v.shares]);
        if (v.views != null) await db.query('insert into video_days values($1,$2,$3,$4,$5) on conflict(client,platform,id,day) do update set views=excluded.views', [CLIENT.id, r.platform, v.id, day, v.views]);
      }
      await db.query('commit');
    } catch (e) { await db.query('rollback'); throw e; } finally { db.release(); }
  }
}
// The account's profile photo, kept here because the platforms' picture links stop working after a while.
async function savePhotos(results) {
  for (const { platform, photo } of results) if (/^https:/.test(photo || '')) try {
    const r = await fetch(photo, { signal: AbortSignal.timeout(20000) }), kind = (r.headers.get('content-type') || '').split(';')[0], body = Buffer.from(await r.arrayBuffer());
    if (r.ok && /^image\/(jpeg|png|webp)$/.test(kind) && body.length < 2e6) await q('insert into photos values($1,$2,$3,$4) on conflict(client,platform) do update set kind=$3, body=$4', [CLIENT.id, platform, kind, body]);
  } catch (e) { console.error('photo', platform, e.message); }
}
// Older follower counts: the start of each month as far back as the platform goes, and the last nine Sundays for the
// weekly comparison. Only missing days are filled in, worked back from the newest saved count.
async function fillHistory(key, secret, since) {
  const notes = [], iso = d => d.toISOString().slice(0, 10);
  for (const [name, get] of Object.entries(platforms[key].history || {})) {
    const have = await q('select day::text, count from followers where client=$1 and platform=$2 order by day desc', [CLIENT.id, name]), first = have[0], want = new Set();
    if (!first) continue;
    for (const d = new Date(Date.UTC(since.getUTCFullYear(), since.getUTCMonth() + 1, 1)); iso(d) < first.day; d.setUTCMonth(d.getUTCMonth() + 1)) want.add(iso(d));
    const sun = new Date(first.day); sun.setUTCDate(sun.getUTCDate() - sun.getUTCDay());
    for (let i = 0; i < 9; i++, sun.setUTCDate(sun.getUTCDate() - 7)) if (iso(sun) < first.day) want.add(iso(sun));
    for (const h of have) want.delete(h.day);
    const days = [...want].sort();
    if (!days.length) continue;
    try {
      for (const [day, count] of await get(secret, days, first))
        await q(`insert into followers values($1,$2,$3,$4,'api') on conflict do nothing`, [CLIENT.id, name, day, count]);
    } catch (e) { notes.push(`Older ${name} follower counts: ${e.message}`); }
  }
  return notes.join(' ');
}
async function run(key) {
  const [c] = await q('select secret, connected_at from connections where client=$1 and platform=$2 and not pending', [CLIENT.id, key]);
  if (!c) return;
  // Match on connected_at, so a pull that started before a reconnect can't write over the new account.
  const mine = [CLIENT.id, key, c.connected_at], where = `client=$1 and platform=$2 and date_trunc('milliseconds',connected_at)=$3`;
  try {
    await q(`update connections set tried_at=now(), days=$4 where ${where}`, [...mine, DAYS]);
    const since = new Date(Date.now() - DAYS * 864e5);
    let secret = decrypt(c.secret);
    const save = s => (secret = s, q(`update connections set secret=$4 where ${where}`, [...mine, encrypt(s)]));
    const out = await platforms[key].pull(secret, since, save);
    if (!(await q(`select 1 from connections where ${where}`, mine)).length) return;
    await saveResults(out.results);
    await savePhotos(out.results);
    const notes = [out.note, await fillHistory(key, secret, since)].filter(Boolean).join(' ');
    await q(`update connections set synced_at=now(), error=$4 where ${where}`, [...mine, notes || null]);
  } catch (e) {
    console.error('sync', key, e.message);
    await q(`update connections set error=$4 where ${where}`, [...mine, e.message.slice(0, 500)]).catch(() => {});
  }
}
export function sync(key) {
  if (!running.has(key)) running.set(key, run(key).catch(e => console.error('sync', key, e.message)).finally(() => running.delete(key)));
  return running.get(key);
}
export async function syncDue() {
  const due = await q(`select platform from connections where client=$1 and not pending and (tried_at is null or tried_at < now() - make_interval(hours => $2) or days is distinct from $3)`, [CLIENT.id, HOURS, DAYS]);
  for (const { platform } of due) await sync(platform);
}
