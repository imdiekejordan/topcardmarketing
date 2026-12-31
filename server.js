import express from 'express';
import compression from 'compression';
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import * as A from './lib/auth.js';
import { q, setup, CLIENT } from './lib/db.js';
import { platforms } from './lib/platforms.js';
import { sync, syncDue, isRunning, DAYS } from './lib/sync.js';
import { label, labelState, review, confirm } from './lib/labels.js';
import { transcripts, state, counts, pairs, pair, dropForeign } from './lib/transcripts.js';
const BASE = process.env.BASE_URL || 'https://topcard-socials-1a4a8c1da19c.herokuapp.com';
const view = f => readFileSync(new URL('./views/' + f, import.meta.url), 'utf8');
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => '&#' + c.charCodeAt(0) + ';');
const callback = key => `${BASE}/auth/${key}/callback`;
const layout = (title, body) => view('layout.html').replace('{{title}}', () => esc(title)).replace('{{body}}', () => body);

export const app = express();
app.disable('x-powered-by');
app.set('trust proxy', 1);
app.use((req, res, next) => {
  res.set({ 'X-Robots-Tag': 'noindex, nofollow', 'X-Frame-Options': 'DENY', 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'same-origin', 'Cache-Control': 'no-store',
    'Strict-Transport-Security': 'max-age=31536000', 'Content-Security-Policy': "default-src 'none'; script-src 'self' 'unsafe-inline'; style-src 'unsafe-inline' https://fonts.googleapis.com; font-src https://fonts.gstatic.com; img-src 'self'; connect-src 'self'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'" });
  // Changes only count when they come from this site's own pages.
  if (req.method !== 'GET' && req.method !== 'HEAD' && req.get('origin') !== new URL(BASE).origin) return res.status(403).send('Open the dashboard and try again.');
  try { req.role = A.verify(A.cookie(req, 's'))?.role; } catch { req.role = null; }
  next();
});
app.use(compression());
app.use(express.urlencoded({ extended: false, limit: '10kb' }), express.json({ limit: '10kb' }));
for (const f of ['logo.png', 'favicon.png']) app.get('/' + f, (q, r) => r.set('Cache-Control', 'public, max-age=86400').sendFile(new URL('./views/' + f, import.meta.url).pathname));
app.get('/robots.txt', (q, r) => r.type('text').send('User-agent: *\nDisallow: /\n'));

// Public on purpose: the platforms ask for a terms link.
app.get('/terms', (req, res) => res.send(layout('Terms', `<h1>Terms</h1><p>Socials Dashboard is a private reporting tool run by Top Card Marketing for its own clients.</p>
<p>It reads follower counts, video stats and captions from social accounts whose owner has connected them. When a video has no captions, it listens to the video and writes down what was said. Claude, an AI service from Anthropic, reads those words to suggest labels for each video. It doesn’t post, edit or delete anything on those accounts.</p>
<p>The numbers are used only to report on that client’s own content, and are shown only to people with a password. We don’t sell them.</p>
<p>An account owner can stop access at any time in their YouTube, Facebook, Instagram or TikTok settings, or by asking us to disconnect the account and delete its stats.</p>
<p>The numbers come from each platform and can be late or incomplete.</p><p>Questions: Top Card Marketing, 320-223-2731. <a href="https://topcardmarketing.com/privacy-policy">Privacy policy</a></p>`)));

const loginPage = err => layout('Sign in', `<h1>Sign in</h1><form method="post" action="/login"><label for="pw">Password</label><input id="pw" name="password" type="password" autocomplete="current-password" required autofocus><button>Open</button>${err ? `<p class="err" role="alert">${esc(err)}</p>` : ''}</form>`);
app.get('/login', (req, res) => req.role ? res.redirect('/') : res.send(loginPage()));
app.post('/login', (req, res) => {
  if (A.blocked(req.ip)) return res.status(429).send(loginPage('Too many tries. Wait 15 minutes, then try again.'));
  const role = A.roleFor(req.body?.password);
  if (!role) { A.failed(req.ip); return res.status(401).send(loginPage('That password isn’t right. Try again.')); }
  A.cleared(req.ip);
  res.cookie('s', A.sign({ role }, A.SESSION_MS), A.cookieOpts(A.SESSION_MS)).redirect(303, role === 'admin' ? '/admin' : '/');
});
app.post('/logout', (req, res) => res.clearCookie('s', { path: '/' }).redirect(303, '/login'));
app.use((req, res, next) => req.role ? next() : req.path.startsWith('/api/') ? res.status(401).json({ error: 'Sign in again.' }) : res.redirect('/login'));
const admin = (req, res, next) => req.role === 'admin' ? next() : res.status(403).send(layout('No access', '<h1>No access</h1><p>This page needs the admin password.</p><p><a href="/">Back to the dashboard</a></p>'));

app.get(['/', '/followers', '/videos', '/working'], (req, res) => res.send(view('dashboard.html')));
app.get('/summary.js', (req, res) => res.type('js').send(view('summary.js')));
app.get('/api/data', async (req, res) => {
  const [f, v, t] = await Promise.all([
    q('select platform, day::text, count from followers where client=$1 order by day', [CLIENT.id]),
    q(`select platform, id, title, link, (posted_at at time zone 'America/Chicago')::date::text as day, views::float, likes::float, comments::float, shares::float, type, topic, hook, cta,
       coalesce((select t.text <> '' from transcripts t where t.client=videos.client and t.platform=videos.platform and t.id=videos.id), false) as words from videos
       where client=$1 and posted_at > now() - interval '${DAYS} days' order by views desc nulls last`, [CLIENT.id]),
    q('select name from types where client=$1 order by pos', [CLIENT.id])]);
  const dates = [...new Set(f.map(x => x.day))], month = dates.length && new Date(new Date(dates.at(-1)) - 30 * 864e5).toISOString().slice(0, 10);
  res.json({ client: CLIENT.name, admin: req.role === 'admin', dates, compareFrom: dates.filter(d => d <= month).at(-1) || dates[0],
    platforms: ['TikTok', 'Facebook', 'Instagram', 'YouTube'].map(name => { const m = new Map(f.filter(x => x.platform === name).map(x => [x.day, x.count])); return { name, values: dates.map(d => m.get(d) ?? null) }; }).filter(p => p.values.some(x => x != null)),
    types: t.map(x => x.name), videos: v });
});
app.get('/photo', async (req, res) => {
  const [p] = await q(`select kind, body from photos where client=$1 order by array_position(array['Instagram','Facebook','YouTube'], platform) limit 1`, [CLIENT.id]);
  p ? res.type(p.kind).set('Cache-Control', 'private, max-age=3600').send(p.body) : res.status(404).end();
});
app.get(['/matching', '/labels'], admin, (req, res) => res.send(view('dashboard.html')));
app.get('/api/matching', admin, async (req, res) => res.json(await pairs()));
app.post('/api/matching', admin, async (req, res) => {
  const { id, platform, other, undo } = req.body || {}, has = async (p, i) => (await q('select 1 from videos where client=$1 and platform=$2 and id=$3', [CLIENT.id, String(p), String(i)])).length;
  if (!await has('TikTok', id) || (!undo && platform && (platform === 'TikTok' || !await has(platform, other)))) return res.status(404).json({ error: 'That video isn’t here any more.' });
  await pair(String(id), undo ? undefined : platform ? { platform: String(platform), id: String(other) } : null);
  res.json({ ok: true });
});
app.get('/api/labels', admin, async (req, res) => res.json(await review(req.query.show === 'confirmed', Math.max(0, parseInt(req.query.skip) || 0))));
app.post('/api/labels', admin, async (req, res) => {
  const items = req.body?.items; if (!Array.isArray(items) || !items.length || items.length > 10) return res.status(400).json({ error: 'Nothing to save.' });
  await confirm(items) ? res.json({ ok: true }) : res.status(400).json({ error: 'Pick a label for each part.' });
});
app.get('/api/transcript', async (req, res) => {
  const [t] = await q('select text, source from transcripts where client=$1 and platform=$2 and id=$3 and text is not null', [CLIENT.id, String(req.query.platform), String(req.query.id)]);
  t ? res.json(t) : res.status(404).json({ error: 'No transcript yet.' });
});
app.post('/api/label', admin, async (req, res) => {
  const { platform, id, type } = req.body || {}, name = type == null ? null : String(type).trim().slice(0, 40);
  if (type != null && !name) return res.status(400).json({ error: 'Type a name first.' });
  if (!(await q('select 1 from videos where client=$1 and platform=$2 and id=$3', [CLIENT.id, String(platform), String(id)])).length) return res.status(404).json({ error: 'That video isn’t here any more.' });
  if (name) await q('insert into types(client,name) values($1,$2) on conflict do nothing', [CLIENT.id, name]);
  await q('update videos set type=$4 where client=$1 and platform=$2 and id=$3', [CLIENT.id, String(platform), String(id), name]);
  res.json({ ok: true });
});

app.get('/admin', admin, (req, res) => res.send(view('dashboard.html')));
// The Accounts tab's contents, loaded into the dashboard page.
app.get('/admin/panel', admin, async (req, res) => {
  const rows = Object.fromEntries((await q('select * from connections where client=$1', [CLIENT.id])).map(r => [r.platform, r]));
  const when = d => new Date(d).toLocaleString('en-US', { timeZone: 'America/Chicago', dateStyle: 'medium', timeStyle: 'short' });
  const card = ([key, p]) => {
    const c = rows[key], post = (path, label, cls = '') => `<form method="post" action="/admin/${key}/${path}"><button class="${cls}">${label}</button></form>`;
    let s = '<p>Not connected.</p>', b = `<a class="btn" href="/auth/${key}">Connect ${esc(p.label)}</a>`;
    if (c?.pending) {
      s = '<p>Pick the page to use.</p>';
      b = `<form method="post" action="/admin/${key}/choose"><label for="pg">Facebook page</label><select id="pg" name="page">${A.decrypt(c.secret).pages.map(x => `<option value="${esc(x.id)}">${esc(x.name)}</option>`).join('')}</select><button>Use this page</button></form>`;
    } else if (c) {
      s = `<p>Connected to <b>${esc(c.account)}</b>. ${isRunning(key) ? 'Getting the numbers now. This page updates by itself.' : c.synced_at ? 'Last updated ' + esc(when(c.synced_at)) + '.' : 'No numbers yet.'}</p>${c.error ? `<p class="err">${esc(c.error)}</p>` : ''}`;
      b = post('sync', 'Update now') + `<a class="btn quiet" href="/auth/${key}">Connect again</a>` + `<details><summary>Wrong account?</summary><p>This removes the connection, its videos and labels, and the follower counts it collected.</p>${post('remove', 'Disconnect and clear', 'quiet')}</details>`;
    }
    return `<article><h3>${esc(p.label)}</h3>${s}<div class="row">${b}</div></article>`;
  };
  const n = await counts(), st = state(), words = n.length ? `<article><h3>Transcripts</h3><p>${st.busy ? 'Working through them now. ' : ''}Newest videos go first, and the first run can take a day or more.</p><ul>${n.map(x => `<li><b>${esc(x.platform)}</b>: ${x.done} of ${x.total} videos${x.stuck ? `, ${x.stuck} couldn’t be read so far` : ''}</li>`).join('')}</ul>${st.problems.map(p => `<p class="err">${esc(p)}</p>`).join('')}</article>` : '';
  const l = await labelState(), tags = `<article><h3>Labels</h3>${l.ready ? `<p>${l.busy ? 'Reading transcripts now. ' : ''}${l.waiting} ready to review, ${l.done} confirmed.</p>` : '<p>Labeling is off. It starts once a Claude API key is saved in Heroku as ANTHROPIC_API_KEY.</p>'}${l.problem ? `<p class="err">Claude: ${esc(l.problem)}</p>` : ''}</article>`;
  const err = A.verify(A.cookie(req, 'm'))?.text;
  res.clearCookie('m', { path: '/' }).send(`${err ? `<p class="err" role="alert">${esc(err)}</p>` : ''}<p>Numbers update twice a day.</p>${Object.entries(platforms).map(card).join('')}${words}${tags}<form method="post" action="/logout"><button class="quiet">Sign out</button></form>`);
});
app.param('key', (req, res, next, key) => Object.hasOwn(platforms, key) ? next() : res.status(404).send('Not found'));
app.post('/admin/:key/sync', admin, (req, res) => { sync(req.params.key); res.redirect(303, '/admin'); });
app.post('/admin/:key/remove', admin, async (req, res) => {
  const p = platforms[req.params.key].platforms;
  await q('delete from connections where client=$1 and platform=$2', [CLIENT.id, req.params.key]);
  await sync(req.params.key);
  await q('delete from video_days where client=$1 and platform=any($2)', [CLIENT.id, p]);
  await q('delete from matches where client=$1 and (platform=any($2) or $3)', [CLIENT.id, p, p.includes('TikTok')]);
  await q('delete from photos where client=$1 and platform=any($2)', [CLIENT.id, p]);
  await q('delete from transcripts where client=$1 and platform=any($2)', [CLIENT.id, p]);
  await q('delete from videos where client=$1 and platform=any($2)', [CLIENT.id, p]);
  await q('delete from labels l where client=$1 and not exists(select 1 from transcripts t where t.client=l.client and md5(t.text)=l.key)', [CLIENT.id]);
  await q(`delete from followers where client=$1 and platform=any($2) and source='api'`, [CLIENT.id, p]);
  res.redirect(303, '/admin');
});
const store = (key, r) => q(`insert into connections(client,platform,account,secret,pending) values($1,$2,$3,$4,$5) on conflict(client,platform)
  do update set account=$3, secret=$4, pending=$5, connected_at=now(), synced_at=null, tried_at=null, error=null`, [CLIENT.id, key, r.account, A.encrypt(r.secret), !!r.pending]);
// A pull already under way belongs to the old connection, so let it end first.
const fresh = async key => { await (isRunning(key) ? sync(key) : null); sync(key); };
app.post('/admin/:key/choose', admin, async (req, res) => {
  const { key } = req.params, [c] = await q('select secret from connections where client=$1 and platform=$2 and pending', [CLIENT.id, key]);
  if (c && platforms[key].choose) { await store(key, platforms[key].choose(A.decrypt(c.secret), req.body?.page)); fresh(key); }
  res.redirect(303, '/admin');
});
app.get('/auth/:key', admin, (req, res) => {
  const { key } = req.params, state = A.nonce();
  res.cookie('o', A.sign({ state, key }, 6e5), A.cookieOpts(6e5)).redirect(platforms[key].url(state, callback(key)));
});
app.get('/auth/:key/callback', admin, async (req, res) => {
  const { key } = req.params, saved = A.verify(A.cookie(req, 'o')), say = text => res.cookie('m', A.sign({ text }, 6e4), A.cookieOpts(6e4)).redirect('/admin');
  res.clearCookie('o', { path: '/' });
  if (!saved || saved.key !== key || saved.state !== req.query.state) return say('That sign-in expired. Click Connect again.');
  if (typeof req.query.code !== 'string') return say(`${platforms[key].label} didn’t connect: ${String(req.query.error_description || req.query.error_message || req.query.error || 'access was not given').slice(0, 300)}`);
  try { const r = await platforms[key].finish(req.query.code, callback(key)); await store(key, r); if (!r.pending) fresh(key); }
  catch (e) { console.error('connect', key, e.message); return say(`${platforms[key].label} didn’t connect. ${e.message.slice(0, 400)}`); }
  res.redirect('/admin');
});
app.use((err, req, res, next) => { console.error(err.message); res.headersSent ? next(err) : res.status(err.status || 500).send('Something went wrong. Try again in a minute.'); });

if (import.meta.url === pathToFileURL(process.argv[1] || '').href) {
  await setup();
  await dropForeign();
  app.listen(process.env.PORT || 3000, () => console.log('running'));
  const tick = () => syncDue().catch(e => console.error('schedule', e.message)).then(() => { label(); transcripts(); });
  setTimeout(tick, 5000); setInterval(tick, 15 * 6e4);
}
