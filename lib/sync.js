import { q, pool, CLIENT, today } from './db.js';
import { encrypt, decrypt } from './auth.js';
import { platforms } from './platforms.js';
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
async function run(key) {
  const [c] = await q('select secret, connected_at from connections where client=$1 and platform=$2 and not pending', [CLIENT.id, key]);
  if (!c) return;
  // Match on connected_at, so a pull that started before a reconnect can't write over the new account.
  const mine = [CLIENT.id, key, c.connected_at], where = `client=$1 and platform=$2 and date_trunc('milliseconds',connected_at)=$3`;
  try {
    await q(`update connections set tried_at=now() where ${where}`, mine);
    const save = s => q(`update connections set secret=$4 where ${where}`, [...mine, encrypt(s)]);
    const out = await platforms[key].pull(decrypt(c.secret), new Date(Date.now() - 365 * 864e5), save);
    if (!(await q(`select 1 from connections where ${where}`, mine)).length) return;
    await saveResults(out.results);
    await q(`update connections set synced_at=now(), error=$4 where ${where}`, [...mine, out.note || null]);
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
  const due = await q(`select platform from connections where client=$1 and not pending and (tried_at is null or tried_at < now() - make_interval(hours => $2))`, [CLIENT.id, HOURS]);
  for (const { platform } of due) await sync(platform);
}
