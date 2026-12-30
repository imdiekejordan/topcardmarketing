import pg from 'pg';
import { readFileSync } from 'node:fs';
const url = process.env.DATABASE_URL;
export const pool = new pg.Pool({ connectionString: url, max: 5, ssl: /@(localhost|127\.0\.0\.1)[:/]/.test(url || '') ? false : { rejectUnauthorized: false } });
pool.on('error', e => console.error('database', e.message));
export const q = async (text, args) => (await pool.query(text, args)).rows;
export const CLIENT = { id: 'real-tax-guy', name: 'The Real Tax Guy' };
export const today = () => new Date().toLocaleDateString('en-CA', { timeZone: 'America/Chicago' });
export async function setup() {
  await pool.query(`
    create table if not exists connections(client text, platform text, account text, secret text not null, pending boolean not null default false,
      connected_at timestamptz not null default now(), synced_at timestamptz, tried_at timestamptz, error text, primary key(client, platform));
    create table if not exists followers(client text, platform text, day date, count integer not null, source text not null, primary key(client, platform, day));
    create table if not exists videos(client text, platform text, id text, title text not null, link text, posted_at timestamptz not null,
      views bigint, likes bigint, comments bigint, shares bigint, type text, topic text, updated_at timestamptz not null default now(), primary key(client, platform, id));
    create table if not exists video_days(client text, platform text, id text, day date, views bigint not null, primary key(client, platform, id, day));
    create table if not exists types(client text, name text, pos serial, primary key(client, name));`);
  // Counts already collected by hand, so the growth charts keep their history.
  const seed = JSON.parse(readFileSync(new URL('../seed.json', import.meta.url)));
  for (const p of seed.platforms) for (const [i, v] of p.values.entries()) if (v != null)
    await q(`insert into followers values($1,$2,$3,$4,'sheet') on conflict do nothing`, [CLIENT.id, p.name, seed.dates[i], v]);
  if (!(await q('select 1 from types where client=$1 limit 1', [CLIENT.id])).length)
    for (const t of ['Lives Clip', 'Podcast Clip', 'General Lives Promotion', 'Podcast Promotion', 'Regular Video'])
      await q('insert into types(client,name) values($1,$2) on conflict do nothing', [CLIENT.id, t]);
}
