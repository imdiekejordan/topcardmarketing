import pg from 'pg';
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
    create table if not exists types(client text, name text, pos serial, primary key(client, name));
    create table if not exists photos(client text, platform text, kind text not null, body bytea not null, primary key(client, platform));
    create table if not exists matches(client text, id text, platform text, other text, primary key(client, id));
    create table if not exists transcripts(client text, platform text, id text, text text, source text, caps integer not null default 0, files integer not null default 0,
      tried_at timestamptz, note text, updated_at timestamptz not null default now(), primary key(client, platform, id));
    create table if not exists labels(client text, key text, hook text, hook_text text, topic text, type text, cta text, cta_text text, confirmed boolean not null default false, tries integer not null default 0, primary key(client, key));
    alter table videos add column if not exists hook text; alter table videos add column if not exists cta text;
    create index if not exists transcripts_words on transcripts(client, md5(text));
    alter table connections add column if not exists days integer;`);
  // Counts once copied in from the spreadsheet. Everything shown now comes from the accounts themselves.
  await pool.query(`delete from followers where source='sheet'`);
  for (const t of ['Lives Clip', 'Podcast Clip', 'General Lives Promotion', 'Podcast Promotion', 'Regular Video', 'Cruise Promotion'])
    await q('insert into types(client,name) values($1,$2) on conflict do nothing', [CLIENT.id, t]);
}
