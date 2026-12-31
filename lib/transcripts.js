import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createReadStream, createWriteStream } from 'node:fs';
import { mkdtemp, rename, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Readable, Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import ffmpeg from 'ffmpeg-static';
import { q, CLIENT } from './db.js';
import { decrypt } from './auth.js';
import { platforms } from './platforms.js';
/* Where each video's words come from, cheapest first: the platform's own captions (Facebook, YouTube), the same video on
   another platform, then listening to the video file (Facebook, Instagram). TikTok hands out neither, so it only matches. */
const DAY = 864e5, NEAR = 2.5 * DAY, MINUTES = 3, YT_A_DAY = 30; // YouTube allows about 40 a day, and the stats need some of that.
const STOP = new Set([4, 17, 32, 190]);

// Caption file to plain text. Auto captions repeat lines as they scroll, so repeats next to each other are dropped.
export const plain = srt => srt.replace(/\r/g, '').split('\n').map(l => l.replace(/<[^>]+>/g, '').trim())
  .filter(l => l && !/^\d+$/.test(l) && !l.includes('-->') && !/^(WEBVTT|Kind:|Language:)/.test(l)).filter((l, i, a) => l !== a[i - 1]).join(' ');
// Sounds and music come out as notes in brackets, or as one word over and over. Neither is speech.
export const spoken = s => { const t = s.replace(/\[[^\]]*\]|\([^)]*\)|[♪♫]/g, ' ').replace(/\s+/g, ' ').trim(), w = t.toLowerCase().match(/[\p{L}']+/gu) || []; return w.length > 2 && new Set(w).size === 1 ? '' : t; };
// The platforms sometimes hand over a translated caption file. Everyday English words show which is which.
const COMMON = new Set('the you and to of your that it for this we have are my if they'.split(' '));
export function english(t) {
  const w = t.toLowerCase().match(/[\p{L}\p{M}']+/gu) || [], n = w.filter(x => COMMON.has(x)).length;
  return !/[^\P{L}\p{Script=Latin}]/u.test(t) && (w.length < 5 || n / w.length >= .08);
}

const flat = s => s.toLowerCase().normalize('NFKD').replace(/[’'\u0300-\u036f]/g, '').replace(/[^\p{L}\p{N}#]+/gu, ' ').trim();
const words = s => { const w = flat(s).split(' ').filter(Boolean), said = w.filter(x => !x.startsWith('#')); return said.length ? said : w; };
// 2 = same title and hashtags, 1 = same name, up to 1 = nearly the same name, 0 = different.
export function alike(a, b) {
  if (flat(a) === flat(b)) return 2;
  const x = words(a), y = words(b); if (x.join(' ') === y.join(' ')) return 1;
  const s = new Set(x), t = new Set(y), small = Math.min(s.size, t.size), both = [...s].filter(w => t.has(w)).length;
  return small >= 4 && both / small >= .8 ? both / small * .9 : 0;
}
const at = v => v.at ??= +new Date(v.posted_at), gap = (a, b) => Math.abs(at(a) - at(b));
const better = (a, b) => b.score - a.score || a.gap - b.gap;
// The same video elsewhere: same name, posted within about two days. If a sibling fits the other video better, it isn't this one.
export function findMatch(v, videos, usable = o => o.text) {
  const score = (a, b) => { const g = gap(a, b); return { v: b, gap: g, score: g <= NEAR ? alike(a.title, b.title) : 0 }; }, ok = r => r.score;
  return videos.filter(o => o.platform !== v.platform && usable(o)).map(o => score(v, o)).filter(ok).sort(better)
    .find(r => !videos.some(s => s.platform === v.platform && s.id !== v.id && (x => ok(x) && better(x, r) < 0)(score(s, r.v))))?.v;
}

const run = (cmd, args, ms) => new Promise((done, fail) => {
  const p = spawn('nice', ['-n', '15', cmd, ...args], { stdio: ['ignore', 'pipe', 'pipe'], timeout: ms, killSignal: 'SIGKILL' }); let out = '', err = '';
  p.stdout.on('data', d => out += d); p.stderr.on('data', d => err = (err + d).slice(-400)); p.on('error', fail);
  p.on('close', (code, sig) => code === 0 ? done(out) : fail(Error(sig ? 'ran out of time or memory' : err.trim().split('\n').at(-1) || 'stopped with ' + code)));
});
// The server has 512 MB, and longer audio needs more: three minutes takes about 350 MB. So nothing big is held in memory here.
const MODEL = join(tmpdir(), 'whisper-base.en-q5_1.bin'), SHA = '4baf70dd0d7c4247ba2b81fafd9c01005ac77c2f9ef064e00dcf195d0e2fdd2f';
async function model() {
  const good = async f => { const h = createHash('sha256'); try { await pipeline(createReadStream(f), h); } catch { return false; } return h.digest('hex') === SHA; };
  if (await good(MODEL)) return MODEL;
  const r = await fetch('https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-base.en-q5_1.bin', { signal: AbortSignal.timeout(3e5) });
  if (r.ok) await pipeline(Readable.fromWeb(r.body), createWriteStream(MODEL + '.part'));
  if (!await good(MODEL + '.part')) throw Error('the speech model didn’t download');
  await rename(MODEL + '.part', MODEL); return MODEL;
}
export async function listen(url) {
  if (!/^https:\/\//.test(url)) throw Error('no video file');
  const dir = await mkdtemp(join(tmpdir(), 'v-')), video = join(dir, 'v'), wav = join(dir, 'a.wav');
  try {
    const r = await fetch(url, { signal: AbortSignal.timeout(3e5) }); if (!r.ok) throw Error('the video file gave error ' + r.status);
    let size = 0; const limit = new Transform({ transform(c, _, cb) { size += c.length; cb(size > 1e9 ? Error('the video file is too big') : null, c); } });
    await pipeline(Readable.fromWeb(r.body), limit, createWriteStream(video));
    await run(ffmpeg, ['-v', 'error', '-nostdin', '-y', '-i', video, '-vn', '-t', String(MINUTES * 60), '-ar', '16000', '-ac', '1', wav], 3e5);
    await rm(video);
    const cut = (await stat(wav)).size > (MINUTES * 60 - 1) * 32000;
    const text = spoken(await run(new URL('../bin/whisper-cli', import.meta.url).pathname, ['-m', await model(), '-f', wav, '-nt', '-np', '-t', '2', '-bs', '1', '-bo', '1',
      '--prompt', 'The Real Tax Guy on taxes: IRS, LLC, S corp, W-2, 1099, deductions, write-offs, bookkeeping.'], 18e5));
    return { text, source: cut ? `Written from the first ${MINUTES} minutes of audio` : 'Written from the audio' };
  } finally { await rm(dir, { recursive: true, force: true }); }
}

const key = v => [CLIENT.id, v.platform, v.id];
// Written only while the video is still here, so a disconnect in the middle leaves nothing behind.
const save = (v, text, source) => q(`insert into transcripts(client,platform,id,text,source) select client,platform,id,$4,$5 from videos where client=$1 and platform=$2 and id=$3
  on conflict(client,platform,id) do update set text=$4, source=$5, note=null, updated_at=now()`, [...key(v), text, source]);
const tried = (v, col, by = 1) => q(`insert into transcripts(client,platform,id,${col},tried_at) select client,platform,id,1,now() from videos where client=$1 and platform=$2 and id=$3
  on conflict(client,platform,id) do update set ${col}=greatest(0,transcripts.${col}+$4), tried_at=now()`, [...key(v), by]);
const note = (v, text) => q('update transcripts set note=$4 where client=$1 and platform=$2 and id=$3', [...key(v), text.slice(0, 300)]);
// Not done yet, and either never tried this way or due another go: three tries, most of a day apart.
const todo = (names, col) => q(`select v.platform, v.id, v.title from videos v left join transcripts t using(client,platform,id) where v.client=$1 and v.platform=any($2) and t.text is null
  and (coalesce(t.${col},0)=0 or (t.${col}<3 and t.tried_at < now() - interval '20 hours')) order by v.posted_at desc`, [CLIENT.id, names]);

// TikToks paired by hand on the matching page. A pick with no platform means it was only posted on TikTok.
const picked = async () => new Map((await q('select id, platform, other from matches where client=$1', [CLIENT.id])).map(r => [r.id, r]));
export async function pairs() {
  const rows = await q('select platform, id, title, posted_at from videos where client=$1', [CLIENT.id]), picks = await picked(), here = new Set(rows.map(r => r.platform + r.id)), out = {};
  for (const v of rows) if (v.platform === 'TikTok') {
    const p = picks.get(v.id), m = p ? null : findMatch(v, rows, o => o.platform !== 'TikTok');
    if (p && (!p.platform || here.has(p.platform + p.other))) out[v.id] = { platform: p.platform, id: p.other, by: 'you' };
    else if (m) out[v.id] = { platform: m.platform, id: m.id, by: 'name' };
  }
  return out;
}
// other: {platform, id} pairs it, null says there is no copy, undefined goes back to matching by name.
export async function pair(id, other) {
  if (other === undefined) await q('delete from matches where client=$1 and id=$2', [CLIENT.id, id]);
  else await q('insert into matches values($1,$2,$3,$4) on conflict(client,id) do update set platform=$3, other=$4', [CLIENT.id, id, other?.platform ?? null, other?.id ?? null]);
  await q(`update transcripts set text=null, source=null where client=$1 and platform='TikTok' and id=$2`, [CLIENT.id, id]);
  await matchAll();
}
export async function matchAll() {
  const rows = await q(`select v.platform, v.id, v.title, v.posted_at, t.text, t.source from videos v left join transcripts t using(client,platform,id) where v.client=$1`, [CLIENT.id]);
  const pool = rows.map(r => r.source?.startsWith('Same video') ? { ...r, text: null } : r);
  const picks = await picked(), by = new Map(rows.map(r => [r.platform + r.id, r]));
  let n = 0;
  for (const v of rows) if (v.text == null) {
    const p = v.platform === 'TikTok' && picks.get(v.id), o = p && by.get(p.platform + p.other), m = p ? o?.text && o : findMatch(v, pool); if (m) { await save(v, m.text, 'Same video on ' + m.platform); n++; }
  }
  return n;
}
// Clears anything saved in another language, and copies of it, so those videos are done again.
export async function dropForeign() {
  const bad = (await q('select platform, id, text from transcripts where client=$1 and text is not null', [CLIENT.id])).filter(t => !english(t.text) || (t.text && !spoken(t.text)));
  if (bad.length) await q(`delete from transcripts t using unnest($2::text[],$3::text[]) x(p,i) where t.client=$1 and t.platform=x.p and t.id=x.i`, [CLIENT.id, bad.map(b => b.platform), bad.map(b => b.id)]);
  return bad.length;
}
let busy = null, problems = {};
export const state = () => ({ busy: !!busy, problems: Object.values(problems) });
async function secretFor(name) { const [c] = await q('select secret from connections where client=$1 and platform=$2 and not pending', [CLIENT.id, name]); return c && decrypt(c.secret); }
async function captions(name, conn, get, list) {
  delete problems[name];
  for (const v of list) {
    try { await tried(v, 'caps'); const t = plain(await get(v.id) || ''); if (t && english(t)) await save(v, t, name + ' captions'); else if (t) await note(v, 'The captions weren’t in English.'); }
    catch (e) {
      if (e.all || STOP.has(e.code) || [401, 403, 429].includes(e.status)) { await tried(v, 'caps', -1); problems[name] = `${name} captions: ${e.message}`; return; }
      await note(v, e.message);
    }
  }
}
async function work(ear) {
  const meta = await secretFor('meta'), yt = await secretFor('youtube');
  if (meta) await captions('Facebook', meta, id => platforms.meta.captions(meta, id), await todo(['Facebook'], 'caps'));
  await matchAll();
  if (yt) {
    const [{ n }] = await q(`select count(*)::int n from transcripts where client=$1 and platform='YouTube' and caps>0 and tried_at > now() - interval '24 hours'`, [CLIENT.id]);
    const list = (await todo(['YouTube'], 'caps')).slice(0, Math.max(0, YT_A_DAY - n));
    if (list.length) { let get; await captions('YouTube', yt, async id => (get ||= await platforms.youtube.captions(yt))(id), list); await matchAll(); }
  }
  if (!meta) return;
  delete problems.files;
  const seen = new Set();
  for (let v; v = (await todo(['Facebook', 'Instagram'], 'files')).find(x => !seen.has(x.platform + x.id));) {
    seen.add(v.platform + v.id);
    await tried(v, 'files'); // Counted first, so a video that crashes the server can't do it forever.
    try { const t = await ear(await platforms.meta.file(meta, v.platform, v.id)); await save(v, t.text, t.source); await matchAll(); }
    catch (e) {
      if (STOP.has(e.code)) { await tried(v, 'files', -1); problems.files = 'Video files: ' + e.message; return; }
      console.error('transcript', v.platform, v.id, e.message); await note(v, e.message);
    }
  }
}
export function transcripts(ear = listen) { return busy ||= work(ear).catch(e => { console.error('transcripts', e.message); }).finally(() => { busy = null; }); }
export const counts = () => q(`select v.platform, count(*)::int total, count(t.text)::int done, count(*) filter (where t.text is null and coalesce(t.files,0)>0)::int stuck
  from videos v left join transcripts t using(client,platform,id) where v.client=$1 group by 1 order by 1`, [CLIENT.id]);
