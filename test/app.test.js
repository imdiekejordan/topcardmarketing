import test from 'node:test';
import assert from 'node:assert/strict';
process.env.DATABASE_URL = process.env.TEST_DATABASE_URL;
if (!/localhost|127\.0\.0\.1/.test(process.env.DATABASE_URL || '')) throw Error('Set TEST_DATABASE_URL to a local database');
Object.assign(process.env, { YOUTUBE_CLIENT_ID: 'yi', YOUTUBE_CLIENT_SECRET: 'ys', META_APP_ID: 'mi', META_APP_SECRET: 'ms', TIKTOK_CLIENT_KEY: 'tk', TIKTOK_CLIENT_SECRET: 'ts', ADMIN_PASSWORD: 'admin-password-1', CLIENT_PASSWORD: 'client-password-1', BASE_URL: 'https://dash.test' });
const { app } = await import('../server.js'), { pool, q, setup } = await import('../lib/db.js'), { sync } = await import('../lib/sync.js'), { decrypt } = await import('../lib/auth.js');
const real = fetch, day = 864e5, ago = d => new Date(Date.now() - d * day), iso = d => ago(d).toISOString();
let asked = [], claude = null, hits = [], broken = {}, tkRefresh = 'r1', pages = 1, scope = 'https://www.googleapis.com/auth/youtube.readonly';
const J = (o, status = 200) => new Response(JSON.stringify(o), { status });
globalThis.fetch = async (url, opt = {}) => {
  const u = new URL(url), p = u.pathname, s = u.searchParams, body = String(opt.body || '');
  if (u.hostname === '127.0.0.1') return real(url, opt);
  hits.push(u.href);
  for (const k in broken) if (u.href.includes(k)) return J(broken[k], 400);
  if (u.hostname === 'oauth2.googleapis.com') return J({ access_token: 'ya', refresh_token: 'yr', scope });
  if (p.endsWith('/youtube/v3/captions')) return J({ items: [{ id: 'c1', snippet: { language: 'en', trackKind: 'asr', status: 'serving' } }] });
  if (p.endsWith('/captions/c1') || u.hostname === 'cdn.test') return new Response('1\n00:00:00,000 --> 00:00:02,000\nStop overpaying.\n\n2\n00:00:02,000 --> 00:00:04,000\nFollow for more.\n');
  if (p.endsWith('/f1/captions')) return J({ data: [{ uri: 'https://cdn.test/te', locale: 'te_IN' }, { uri: 'https://cdn.test/f1.srt', locale: 'en_US', is_auto_generated: true }] });
  if (p.endsWith('/f2/captions')) return J({ data: [] });
  if (p.endsWith('/f2')) return J({ source: 'https://cdn.test/f2.mp4' }); if (p.endsWith('/i1')) return J({ id: 'i1' });
  if (p.endsWith('/channels')) return J({ items: [{ snippet: { title: 'TRTG' }, statistics: { subscriberCount: '2120' }, contentDetails: { relatedPlaylists: { uploads: 'U' } } }] });
  if (p.endsWith('/playlistItems')) return J(s.get('pageToken') ? { items: [{ contentDetails: { videoId: 'y3', videoPublishedAt: iso(800) } }], nextPageToken: 'never' } : { items: [1, 2].map(i => ({ contentDetails: { videoId: 'y' + i, videoPublishedAt: iso(i) } })), nextPageToken: 'b' });
  if (u.hostname === 'youtubeanalytics.googleapis.com') { const rows = []; for (let d = new Date(s.get('startDate')); d <= new Date(s.get('endDate')); d = new Date(+d + day)) rows.push([d.toISOString().slice(0, 10), 2, 1]); return J({ rows }); }
  if (p.endsWith('/P1/insights')) { const values = []; for (let d = new Date(s.get('since')); d < new Date(s.get('until')); d = new Date(+d + day)) values.push({ value: 300, end_time: new Date(+d + day).toISOString().slice(0, 10) + 'T08:00:00+0000' }); if ((new Date(s.get('until')) - new Date(s.get('since'))) / day > 90) return J({ error: { message: 'too long' } }, 400); return J({ data: [{ values }] }); }
  if (p.endsWith('/youtube/v3/videos')) return J({ items: s.get('id').split(',').map((id, i) => ({ id, snippet: { title: '<b>Tax & ' + id, publishedAt: iso(3) }, statistics: { viewCount: '100' }, status: { privacyStatus: i ? 'private' : 'public' } })) });
  if (p === '/v2/oauth/token/') { if (new Request(url, opt).headers.get('content-type') !== 'application/x-www-form-urlencoded') return J({ error: 'invalid_request', error_description: 'The request parameters are malformed.' }, 400); const n = new URLSearchParams(body); if (n.get('grant_type') === 'refresh_token') { if (n.get('refresh_token') !== tkRefresh) return J({ error: 'invalid_grant', error_description: 'Refresh token is invalid' }); tkRefresh = 'r' + (+tkRefresh.slice(1) + 1); } return J({ access_token: 'ta', refresh_token: tkRefresh }); }
  if (p === '/v2/user/info/') return J({ data: { user: { display_name: 'trtg', follower_count: 114100 } }, error: { code: 'ok' } });
  if (p === '/v2/video/list/') return J({ data: JSON.parse(body).cursor ? { videos: [{ id: 't2', title: 'old', create_time: ago(800) / 1000 | 0, view_count: 5 }], has_more: true, cursor: 9 } : { videos: [{ id: 't1', title: '', video_description: 'Hi', create_time: ago(5) / 1000 | 0, share_url: 'https://www.tiktok.com/x', view_count: 50, like_count: 1, comment_count: 2, share_count: 3 }], has_more: true, cursor: 7 }, error: { code: 'ok' } });
  if (u.hostname === 'api.anthropic.com') { asked.push(JSON.parse(body)); return claude(); }
  if (p.endsWith('/oauth/access_token')) return J({ access_token: 'fa' });
  if (p.endsWith('/me/accounts')) return J({ data: [{ id: 'P1', name: 'Real Tax', access_token: 'p1' }, { id: 'P2', name: 'Other', access_token: 'p2' }].slice(0, pages) });
  if (p.endsWith('/P1')) return J({ followers_count: 112500, instagram_business_account: { id: 'IG' } });
  if (p.endsWith('/P1/videos')) return J({ data: [{ id: 'f1', description: 'FB', created_time: iso(4), permalink_url: '/watch/1' }, { id: 'f2', description: 'FB2', created_time: iso(4), permalink_url: '/watch/2' }] });
  if (p.endsWith('/P1/video_reels')) return J({ data: [{ id: 'f1', description: 'FB', created_time: iso(4), permalink_url: '/reel/1' }] });
  if (p.endsWith('/f1/video_insights')) return J({ data: [{ name: 'blue_reels_play_count', values: [{ value: 900 }] }] });
  if (p.endsWith('/f2/video_insights')) return J({ error: { message: 'nope', code: 100 } }, 400);
  if (p.endsWith('/IG')) return J({ followers_count: 89500, profile_picture_url: 'https://cdn.photo/i.jpg' }); if (u.hostname === 'cdn.photo') return new Response('JPG', { headers: { 'content-type': 'image/jpeg' } });
  if (p.endsWith('/IG/insights')) { assert.ok(s.get('until') - s.get('since') <= 30 * 86400); if (s.get('since') * 1000 < new Date(new Date().toLocaleDateString('en-CA', { timeZone: 'America/Chicago' })) - 400 * day) return J({ data: [{ total_value: { breakdowns: [{}] } }] }); return J({ data: [{ total_value: { breakdowns: [{ results: [{ dimension_values: ['FOLLOWER'], value: 10 }, { dimension_values: ['NON_FOLLOWER'], value: 4 }] }] } }] }); }
  if (p.endsWith('/IG/media')) return J({ data: [{ id: 'i1', caption: 'Reel', media_type: 'VIDEO', permalink: 'https://www.instagram.com/r', timestamp: iso(2), like_count: 4 }, { id: 'i2', media_type: 'IMAGE', timestamp: iso(2) }] });
  if (p.endsWith('/i1/insights')) return J({ data: [{ name: 'views', values: [{ value: 700 }] }, { name: 'shares', values: [{ value: 8 }] }] });
  return J({ error: { message: 'unexpected ' + p } }, 404);
};
await pool.query('drop schema public cascade; create schema public'); await setup(); await setup();
const srv = app.listen(0, '127.0.0.1'); await new Promise(r => srv.on('listening', r));
const at = `http://127.0.0.1:${srv.address().port}`;
const go = async (path, { jar = '', body, origin = 'https://dash.test', json } = {}) => { const r = await real(at + path, { method: body || json ? 'POST' : 'GET', redirect: 'manual', headers: { cookie: jar, origin, ...(json && { 'content-type': 'application/json' }) }, body: json ? JSON.stringify(json) : body && new URLSearchParams(body) }); return { status: r.status, to: r.headers.get('location'), set: r.headers.getSetCookie(), text: await r.text() }; };
const login = async password => (await go('/login', { body: { password } })).set[0]?.split(';')[0];
const admin = await login('admin-password-1'), client = await login('client-password-1');
const connect = async key => { const a = await go('/auth/' + key, { jar: admin }), o = a.set[0].split(';')[0], state = new URL(a.to).searchParams.get('state'); const r = await go(`/auth/${key}/callback?code=c&state=${state}`, { jar: admin + '; ' + o }); await sync(key); return r; };
const data = async () => JSON.parse((await go('/api/data', { jar: admin })).text);
test.after(async () => { srv.close(); await pool.end(); });

test('nothing shows without signing in', async () => {
  assert.equal((await go('/')).to, '/login'); assert.equal((await go('/api/data')).status, 401); assert.equal((await go('/admin')).to, '/login'); assert.equal((await go('/terms')).status, 200);
  assert.equal((await go('/api/data', { jar: admin.slice(0, -3) + 'abc' })).status, 401);
  assert.equal((await go('/login', { body: { password: 'wrong' } })).status, 401);
});
test('client login can look but not change', async () => {
  assert.equal((await go('/api/data', { jar: client })).status, 200); assert.equal((await go('/admin', { jar: client })).status, 403);
  assert.equal((await go('/auth/youtube', { jar: client })).status, 403); assert.equal((await go('/api/label', { jar: client, json: {} })).status, 403);
  assert.equal((await go('/admin/youtube/sync', { jar: admin, body: { a: 1 }, origin: 'https://evil.test' })).status, 403);
});
test('sign-in is refused without a matching state', async () => {
  const a = await go('/auth/youtube', { jar: admin }), o = a.set[0].split(';')[0];
  assert.equal(new URL(a.to).searchParams.get('redirect_uri'), 'https://dash.test/auth/youtube/callback');
  await go('/auth/youtube/callback?code=c&state=bad', { jar: admin + '; ' + o }); assert.equal((await q('select * from connections')).length, 0);
});
test('YouTube: public videos from the last year', async () => {
  await connect('youtube'); const d = await data();
  assert.deepEqual(d.videos.map(v => v.id), ['y1']); assert.equal(d.platforms.find(p => p.name === 'YouTube').values.at(-1), 2120);
  assert.equal(hits.filter(h => h.includes('playlistItems')).length, 2);
});
test('TikTok: keeps the newest refresh token, even when a pull fails', async () => {
  await connect('tiktok'); broken = { 'user/info': { error: { code: 'x', message: 'down' } } }; await sync('tiktok');
  let [c] = await q(`select * from connections where platform='tiktok'`); assert.match(c.error, /down/); assert.equal(decrypt(c.secret).refresh, tkRefresh);
  broken = {}; await sync('tiktok'); [c] = await q(`select * from connections where platform='tiktok'`); assert.equal(c.error, null);
  assert.deepEqual((await data()).videos.filter(v => v.platform === 'TikTok').map(v => [v.id, v.title, v.views, v.shares]), [['t1', 'Hi', 50, 3]]);
});
test('Meta: page choice, Facebook without doubles, Instagram videos only', async () => {
  pages = 2; await connect('meta'); assert.equal((await data()).videos.filter(v => v.platform === 'Facebook').length, 0);
  assert.match((await go('/admin/panel', { jar: admin })).text, /Use this page/);
  await go('/admin/meta/choose', { jar: admin, body: { page: 'P1' } }); await sync('meta');
  const v = (await data()).videos; assert.deepEqual(v.filter(x => x.platform === 'Facebook').map(x => [x.id, x.views]), [['f1', 900], ['f2', null]]);
  assert.deepEqual(v.filter(x => x.platform === 'Instagram').map(x => [x.id, x.views, x.shares]), [['i1', 700, 8]]);
  assert.ok(!hits.some(h => /[?&](client_secret|access_token)=/.test(h)));
});
test('the profile photo is kept and needs a sign-in', async () => {
  const r = await go('/photo', { jar: client }); assert.deepEqual([r.status, r.text], [200, 'JPG']); assert.equal((await go('/photo')).to, '/login');
});
test('one side of Meta failing keeps the other, and says so', async () => {
  broken = { '/IG/media': { error: { message: 'no permission', code: 10 } } }; await sync('meta'); broken = {};
  assert.match((await go('/admin/panel', { jar: admin })).text, /Instagram: .*no permission/); assert.equal((await data()).videos.filter(v => v.platform === 'Instagram').length, 1);
});
test('older follower counts come from the accounts, with nothing from the spreadsheet', async () => {
  const d = await data(), of = n => { const p = d.platforms.find(p => p.name === n).values; return d.dates.map((x, i) => [x, p[i]]).filter(x => x[1] != null); };
  const y = of('YouTube'), f = of('Facebook'), g = of('Instagram');
  assert.ok(y.length >= 700 && y[0][1] === 2120 - Math.round((new Date(y.at(-1)[0]) - new Date(y[0][0])) / day)); assert.equal(y.at(-1)[1], 2120);
  assert.ok(f.length >= 700 && f[0][1] === 300 && f.at(-1)[1] === 112500);
  assert.ok(g.length === 401 && g.at(-1)[1] === 89500 && g[0][1] === 89500 - 400 * 6);
  assert.equal(of('TikTok').find(x => x[0] === '2026-07-01')[1], 107303); assert.ok(of('TikTok').length > 300 && of('TikTok').at(-1)[1] === 114100); assert.equal((await q(`select 1 from followers where source='sheet'`)).length, 0);
});
test('a longer window makes every account pull again', async () => {
  const { syncDue } = await import('../lib/sync.js'); hits = []; await syncDue(); assert.equal(hits.length, 0);
  await q('update connections set days=365'); await syncDue(); assert.ok(hits.some(h => h.includes('playlistItems')) && hits.some(h => h.includes('video/list')));
});
test('labels save and survive the next pull', async () => {
  assert.equal((await go('/api/label', { jar: admin, json: { platform: 'YouTube', id: 'y1', type: 'Tax Tip' } })).status, 200); await sync('youtube');
  const d = await data(); assert.equal(d.videos.find(v => v.id === 'y1').type, 'Tax Tip'); assert.ok(d.types.includes('Tax Tip'));
});
test('transcripts: captions, then the same video elsewhere, then the audio', async () => {
  const { transcripts } = await import('../lib/transcripts.js'), heard = [], ear = async u => (heard.push(u), { text: 'Heard this.', source: 'Written from the audio' });
  await q(`update videos set title='FB #tax', posted_at=now() - interval '3 days' where id='t1'`);
  await transcripts(ear);
  const rows = Object.fromEntries((await q('select id, text, source, files, note from transcripts')).map(r => [r.id, r]));
  assert.deepEqual([rows.f1.text, rows.f1.source], ['Stop overpaying. Follow for more.', 'Facebook captions']);
  assert.deepEqual([rows.t1.text, rows.t1.source], [rows.f1.text, 'Same video on Facebook']);
  assert.deepEqual([rows.f2.text, rows.f2.source, heard], ['Heard this.', 'Written from the audio', ['https://cdn.test/f2.mp4']]);
  assert.equal(rows.i1.text, null); assert.match(rows.i1.note, /music/); assert.ok(!rows.y1?.text);
  assert.match((await go('/admin/panel', { jar: admin })).text, /YouTube captions: Click Connect again/);
  hits = []; await transcripts(ear); assert.equal(heard.length, 1); assert.ok(!hits.some(h => h.includes('/i1?') || h.includes('/f2/captions')));
  scope += ' https://www.googleapis.com/auth/youtube.force-ssl'; await transcripts(ear);
  assert.equal((await q(`select source from transcripts where id='y1'`))[0].source, 'YouTube captions');
  assert.equal((await data()).videos.find(v => v.id === 'f1').words, true); assert.equal((await data()).videos.find(v => v.id === 'i1').words, false);
  const { dropForeign } = await import('../lib/transcripts.js'); await q(`update transcripts set text='Oke semua orang ini adalah waktu yang paling indah' where id='f1'`);
  assert.equal(await dropForeign(), 1); hits = []; await transcripts(ear); assert.ok(!hits.some(h => h.endsWith('/te'))); assert.equal((await q(`select text from transcripts where id='f1'`))[0].text, rows.f1.text);
  assert.equal(JSON.parse((await go('/api/transcript?platform=TikTok&id=t1', { jar: client })).text).text, rows.f1.text);
  assert.equal((await go('/api/transcript?platform=TikTok&id=t1')).status, 401); assert.equal((await go('/api/transcript?platform=TikTok&id=zz', { jar: client })).status, 404);
});
test('TikToks can be matched by hand, marked as only on TikTok, and undone', async () => {
  const pairs = async () => JSON.parse((await go('/api/matching', { jar: admin })).text), text = async () => (await q(`select text, source from transcripts where platform='TikTok' and id='t1'`))[0];
  const set = body => go('/api/matching', { jar: admin, json: { id: 't1', ...body } });
  assert.deepEqual((await pairs()).t1, { platform: 'Facebook', id: 'f1', by: 'name' });
  assert.equal((await go('/api/matching', { jar: client })).status, 403); assert.equal((await go('/matching', { jar: client })).status, 403); assert.equal((await go('/api/matching', { jar: client, json: { id: 't1' } })).status, 403);
  await set({ platform: 'Facebook', other: 'f2' }); assert.deepEqual((await pairs()).t1, { platform: 'Facebook', id: 'f2', by: 'you' }); assert.equal((await text()).text, 'Heard this.');
  await set({ platform: 'Instagram', other: 'i1' }); assert.equal((await text()).text, null); // Paired, but that one has no words yet.
  await set({}); assert.deepEqual((await pairs()).t1, { platform: null, id: null, by: 'you' }); assert.equal((await text()).text, null);
  assert.equal((await set({ platform: 'Facebook', other: 'gone' })).status, 404);
  await set({ undo: true }); assert.equal((await pairs()).t1.by, 'name'); assert.equal((await text()).source, 'Same video on Facebook');
});
test('labels: suggested once per transcript, counted only after someone confirms', async () => {
  const { label } = await import('../lib/labels.js'), list = async (s = '') => JSON.parse((await go('/api/labels' + s, { jar: admin })).text);
  await label(); assert.equal(asked.length, 0); assert.match((await go('/admin/panel', { jar: admin })).text, /Labeling is off/);
  process.env.ANTHROPIC_API_KEY = 'k'; claude = () => J({ error: { message: 'Your credit balance is too low' } }, 400); await label();
  assert.match((await go('/admin/panel', { jar: admin })).text, /credit balance/); assert.equal((await list()).rows.length, 0);
  const answer = { hook: 'bold claim', hook_text: 'Stop overpaying.', topic: 'meals', type: 'Regular Video', cta: 'Follow', cta_text: 'Follow for more.' };
  claude = () => J({ stop_reason: 'end_turn', content: [{ type: 'thinking', thinking: '' }, { type: 'text', text: JSON.stringify(answer) }] }); asked = []; await label();
  const texts = (await q(`select count(distinct text)::int n from transcripts where text<>''`))[0].n; assert.equal(asked.length, texts); assert.equal(asked[0].model, 'claude-haiku-5-5');
  await label(); assert.equal(asked.length, texts);
  const r = await list(), one = r.rows.find(x => x.videos.some(v => v.id === 'f1')); assert.ok(one.videos.some(v => v.id === 't1')); assert.deepEqual([one.hook, one.topic], ['Bold claim', 'Meals']);
  assert.equal((await data()).videos.find(v => v.id === 'f1').hook, null);
  const send = (items, jar = admin) => go('/api/labels', { jar, json: { items } });
  assert.equal((await send([{ key: one.key, hook: '', topic: 'x', type: 'y', cta: 'z' }])).status, 400); assert.equal((await send([], client)).status, 403); assert.equal((await go('/api/labels', { jar: client })).status, 403);
  assert.equal((await send([{ key: one.key, hook: 'Question', topic: 'Lunch', type: 'Regular Video', cta: 'Follow' }])).status, 200);
  const v = (await data()).videos; for (const id of ['f1', 't1']) assert.deepEqual([v.find(x => x.id === id).hook, v.find(x => x.id === id).topic, v.find(x => x.id === id).cta], ['Question', 'Lunch', 'Follow']);
  assert.equal((await list('?show=confirmed')).rows[0].topic, 'Lunch'); assert.ok((await list()).options.topic.includes('Lunch'));
  await q(`update videos set hook=null, topic=null where id='t1'`); await label(); assert.equal((await data()).videos.find(x => x.id === 't1').hook, 'Question');
});
test('disconnect clears everything pulled for that account', async () => {
  await go('/admin/youtube/remove', { jar: admin, body: { a: 1 } }); const d = await data();
  assert.ok(!d.videos.some(v => v.platform === 'YouTube')); assert.equal((await q(`select 1 from transcripts where platform='YouTube'`)).length, 0); assert.ok(!d.platforms.some(p => p.name === 'YouTube'));
});
test('too many wrong passwords pauses sign-in', async () => {
  for (let i = 0; i < 10; i++) await go('/login', { body: { password: 'x' } });
  assert.equal((await go('/login', { body: { password: 'admin-password-1' } })).status, 429);
});
