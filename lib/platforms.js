/* Each sign-in has: url(state, redirect) -> where to send the browser; finish(code, redirect) -> {account, secret, pending?}
   and pull(secret, since) -> {secret?, results:[{platform, followers, videos}]}. Video: {id,title,link,posted_at,views,likes,comments,shares}. */
const E = process.env, G = 'https://graph.facebook.com/v25.0';
const form = o => new URLSearchParams(o);
async function call(url, { raw, ...opt } = {}) {
  const r = await fetch(url, { signal: AbortSignal.timeout(30000), ...opt }), text = await r.text();
  if (raw && r.ok) return text;
  let j; try { j = JSON.parse(text) } catch { j = {} }
  const e = j.error, bad = !r.ok || (typeof e === 'string' && e) || (e && e.code && e.code !== 'ok');
  // Only the platform's own message goes into the error. The address can hold tokens.
  if (bad) throw Object.assign(Error(`${new URL(url).hostname} said: ${j.error_description || e?.message || (typeof e === 'string' ? e : 'error ' + r.status)}`), { status: r.status, code: e?.code });
  return j;
}
const num = x => x == null || x === '' || !Number.isFinite(+x) ? null : +x;
const clip = s => (s || '').replace(/\s+/g, ' ').trim().slice(0, 140);
async function each(items, k, fn) {
  const out = Array(items.length); let i = 0;
  await Promise.all(Array.from({ length: k }, async () => { while (i < items.length) { const n = i++; out[n] = await fn(items[n]); } }));
  return out;
}

// Google only hands over caption files with this wider permission. Nothing here writes to the channel.
const CAPTIONS = 'https://www.googleapis.com/auth/youtube.force-ssl';
const youtube = {
  label: 'YouTube', platforms: ['YouTube'],
  url: (state, redirect_uri) => 'https://accounts.google.com/o/oauth2/v2/auth?' + form({ client_id: E.YOUTUBE_CLIENT_ID, redirect_uri, state, response_type: 'code',
    scope: `https://www.googleapis.com/auth/youtube.readonly ${CAPTIONS}`, access_type: 'offline', prompt: 'consent select_account' }),
  async token(body) { return call('https://oauth2.googleapis.com/token', { method: 'POST', body: form({ client_id: E.YOUTUBE_CLIENT_ID, client_secret: E.YOUTUBE_CLIENT_SECRET, ...body }) }); },
  get: (path, params, token) => call(`https://www.googleapis.com/youtube/v3/${path}?${form(params)}`, { headers: { authorization: 'Bearer ' + token } }),
  async channel(token) {
    const c = (await this.get('channels', { part: 'snippet,statistics,contentDetails', mine: 'true' }, token)).items?.[0];
    if (!c) throw Error('That Google account has no YouTube channel. Connect again and pick the channel, not your own name.');
    return c;
  },
  async finish(code, redirect_uri) {
    const t = await this.token({ code, redirect_uri, grant_type: 'authorization_code' });
    if (!t.refresh_token) throw Error('Google did not give lasting access. Connect again.');
    return { account: (await this.channel(t.access_token)).snippet.title, secret: { refresh: t.refresh_token } };
  },
  async pull({ refresh }, since) {
    const token = (await this.token({ refresh_token: refresh, grant_type: 'refresh_token' })).access_token, c = await this.channel(token), ids = [];
    for (let pageToken; ;) {
      const p = await this.get('playlistItems', { part: 'contentDetails', playlistId: c.contentDetails.relatedPlaylists.uploads, maxResults: 50, ...(pageToken && { pageToken }) }, token);
      const at = i => new Date(i.contentDetails.videoPublishedAt || 0);
      ids.push(...p.items.filter(i => at(i) >= since).map(i => i.contentDetails.videoId));
      pageToken = p.nextPageToken;
      if (!pageToken || !p.items.some(i => !i.contentDetails.videoPublishedAt || at(i) >= since)) break;
    }
    const videos = [];
    for (let i = 0; i < ids.length; i += 50)
      for (const v of (await this.get('videos', { part: 'snippet,statistics,status', id: ids.slice(i, i + 50).join(), maxResults: 50 }, token)).items) if (v.status.privacyStatus === 'public')
        videos.push({ id: v.id, title: clip(v.snippet.title), link: 'https://www.youtube.com/watch?v=' + v.id, posted_at: v.snippet.publishedAt, views: num(v.statistics.viewCount), likes: num(v.statistics.likeCount), comments: num(v.statistics.commentCount), shares: null });
    return { results: [{ platform: 'YouTube', followers: num(c.statistics.subscriberCount), photo: c.snippet.thumbnails?.high?.url, videos }] };
  },
};

const tiktok = {
  label: 'TikTok', platforms: ['TikTok'],
  url: (state, redirect_uri) => 'https://www.tiktok.com/v2/auth/authorize/?' + form({ client_key: E.TIKTOK_CLIENT_KEY, response_type: 'code', scope: 'user.info.basic,user.info.stats,video.list', redirect_uri, state, disable_auto_auth: 1 }),
  // The header is set by hand: fetch adds ';charset=UTF-8' on its own, and TikTok refuses that as malformed.
  token: body => call('https://open.tiktokapis.com/v2/oauth/token/', { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: form({ client_key: E.TIKTOK_CLIENT_KEY, client_secret: E.TIKTOK_CLIENT_SECRET, ...body }) }),
  user: async token => (await call('https://open.tiktokapis.com/v2/user/info/?fields=open_id,display_name,follower_count', { headers: { authorization: 'Bearer ' + token } })).data.user,
  async finish(code, redirect_uri) {
    const t = await this.token({ code, redirect_uri, grant_type: 'authorization_code' });
    return { account: (await this.user(t.access_token)).display_name, secret: { refresh: t.refresh_token } };
  },
  // TikTok can swap the refresh token on every use, so save(secret) runs before anything else can fail.
  async pull({ refresh }, since, save) {
    const t = await this.token({ refresh_token: refresh, grant_type: 'refresh_token' });
    if (t.refresh_token && t.refresh_token !== refresh) await save({ refresh: t.refresh_token });
    const u = await this.user(t.access_token), videos = [];
    for (let cursor; ;) {
      const d = (await call('https://open.tiktokapis.com/v2/video/list/?fields=id,title,video_description,create_time,share_url,view_count,like_count,comment_count,share_count',
        { method: 'POST', headers: { authorization: 'Bearer ' + t.access_token, 'content-type': 'application/json' }, body: JSON.stringify({ max_count: 20, ...(cursor && { cursor }) }) })).data;
      const list = d.videos || [], fresh = list.filter(v => v.create_time * 1000 >= since);
      for (const v of fresh) videos.push({ id: v.id, title: clip(v.title || v.video_description) || 'TikTok video', link: v.share_url?.split('?')[0], posted_at: new Date(v.create_time * 1000), views: num(v.view_count), likes: num(v.like_count), comments: num(v.comment_count), shares: num(v.share_count) });
      if (!d.has_more || !fresh.length || d.cursor === cursor) break;
      cursor = d.cursor;
    }
    return { results: [{ platform: 'TikTok', followers: num(u.follower_count), videos }] };
  },
};

const meta = {
  label: 'Facebook and Instagram', platforms: ['Facebook', 'Instagram'],
  url: (state, redirect_uri) => 'https://www.facebook.com/v25.0/dialog/oauth?' + form({ client_id: E.META_APP_ID, redirect_uri, state, response_type: 'code',
    ...(E.META_CONFIG_ID ? { config_id: E.META_CONFIG_ID } : { scope: 'pages_show_list,pages_read_engagement,read_insights,business_management,instagram_basic,instagram_manage_insights' }) }),
  get: (path, token, params = {}) => call(`${G}/${path}?${form(params)}`, { headers: { authorization: 'Bearer ' + token } }),
  async list(path, token, params, since, date) {
    const out = [];
    for (let after, n = 0; n < 100; n++) {
      const r = await this.get(path, token, { ...params, ...(after && { after }) }), rows = r.data || [], fresh = date ? rows.filter(x => new Date(x[date]) >= since) : rows;
      out.push(...fresh); after = r.paging?.next && r.paging.cursors?.after;
      if (!after || !fresh.length) break;
    }
    return out;
  },
  // The token exchanges go in the POST body, so the app secret is never in an address.
  exchange: body => call(`${G}/oauth/access_token`, { method: 'POST', body: form({ client_id: E.META_APP_ID, client_secret: E.META_APP_SECRET, ...body }) }),
  async finish(code, redirect_uri) {
    const short = (await this.exchange({ code, redirect_uri })).access_token;
    const long = (await this.exchange({ grant_type: 'fb_exchange_token', fb_exchange_token: short })).access_token;
    const pages = (await this.list('me/accounts', long, { fields: 'id,name,access_token', limit: 100 })).filter(p => p.access_token).map(p => ({ id: p.id, name: p.name, token: p.access_token }));
    if (!pages.length) throw Error('Facebook did not share any pages. Connect again and tick The Real Tax Guy page.');
    return pages.length === 1 ? { account: pages[0].name, secret: { page: pages[0] } } : { account: null, secret: { pages }, pending: true };
  },
  choose: ({ pages }, id) => { const page = pages?.find(p => p.id === id); if (!page) throw Error('Pick a page from the list.'); return { account: page.name, secret: { page } }; },
  async pull({ page }, since) {
    const t = page.token, results = [], notes = [];
    const p = await this.get(page.id, t, { fields: 'followers_count,instagram_business_account,picture.width(320).height(320)' });
    try { results.push({ platform: 'Facebook', followers: num(p.followers_count), photo: p.picture?.data?.url, videos: await this.facebook(page, since) }); }
    catch (e) { results.push({ platform: 'Facebook', followers: num(p.followers_count), videos: [] }); notes.push('Facebook videos: ' + e.message); }
    const ig = p.instagram_business_account?.id;
    if (!ig) notes.push('No Instagram business account is linked to this Facebook page.');
    else try { results.push(await this.instagram(ig, t, since)); } catch (e) { notes.push('Instagram: ' + e.message); }
    return { results, note: notes.join(' ') || null };
  },
  async facebook(page, since) {
    const base = 'id,title,description,created_time,permalink_url', full = base + ',likes.summary(true).limit(0),comments.summary(true).limit(0)', all = new Map();
    for (const edge of ['videos', 'video_reels']) {
      const params = { limit: 50, ...(edge === 'videos' && { type: 'uploaded' }) }, path = `${page.id}/${edge}`;
      let rows; try { rows = await this.list(path, page.token, { ...params, fields: full }, since, 'created_time'); }
      catch (e) { if (e.status !== 400 && e.status !== 403) throw e; rows = await this.list(path, page.token, { ...params, fields: base }, since, 'created_time'); }
      for (const v of rows) all.set(v.id, v);
    }
    return this.withStats([...all.values()], async v => {
      const m = Object.fromEntries((await this.get(v.id + '/video_insights', page.token)).data.map(x => [x.name, x.values?.[0]?.value]));
      const s = m.post_video_social_actions;
      return { views: num(m.blue_reels_play_count ?? m.fb_reels_total_plays ?? m.total_video_views), shares: num(s?.SHARE ?? s?.share) };
    }, (v, s) => ({ id: v.id, title: clip(v.title || v.description) || 'Facebook video', link: v.permalink_url?.startsWith('/') ? 'https://www.facebook.com' + v.permalink_url : v.permalink_url,
      posted_at: v.created_time, likes: num(v.likes?.summary?.total_count), comments: num(v.comments?.summary?.total_count), ...s }));
  },
  async instagram(ig, t, since) {
    const u = await this.get(ig, t, { fields: 'followers_count,profile_picture_url' });
    const rows = (await this.list(ig + '/media', t, { fields: 'id,caption,media_type,permalink,timestamp,like_count,comments_count', limit: 50 }, since, 'timestamp')).filter(m => m.media_type === 'VIDEO');
    const videos = await this.withStats(rows, async m => {
      const o = Object.fromEntries((await this.get(m.id + '/insights', t, { metric: 'views,shares' })).data.map(x => [x.name, x.values?.[0]?.value ?? x.total_value?.value]));
      return { views: num(o.views), shares: num(o.shares) };
    }, (m, s) => ({ id: m.id, title: clip(m.caption) || 'Instagram video', link: m.permalink, posted_at: m.timestamp, likes: num(m.like_count), comments: num(m.comments_count), ...s }));
    return { platform: 'Instagram', followers: num(u.followers_count), photo: u.profile_picture_url, videos };
  },
  // One video without stats is fine and keeps its last saved views. If every one fails, or access or limits are the problem, say so.
  async withStats(rows, stats, shape) {
    let lost = 0, last;
    const out = await each(rows, 4, async r => {
      let s = { views: null, shares: null };
      try { s = await stats(r); } catch (e) { if ([4, 17, 32, 190].includes(e.code)) throw e; lost++; last = e; }
      return shape(r, s);
    });
    if (rows.length && lost === rows.length) throw last;
    return out;
  },
};
const iso = d => new Date(d).toISOString().slice(0, 10), DAY = 864e5;
// YouTube gives subscribers gained and lost per day, so older totals are worked out backwards from the first known one.
youtube.history = { async YouTube({ refresh }, days, first) {
  const token = (await youtube.token({ refresh_token: refresh, grant_type: 'refresh_token' })).access_token;
  const r = await call('https://youtubeanalytics.googleapis.com/v2/reports?' + form({ ids: 'channel==MINE', startDate: days[0], endDate: iso(new Date(first.day) - DAY), metrics: 'subscribersGained,subscribersLost', dimensions: 'day', sort: 'day' }), { headers: { authorization: 'Bearer ' + token } });
  if (!r.rows?.length) return [];
  return days.map(d => [d, Math.max(0, first.count - r.rows.filter(x => x[0] >= d).reduce((a, x) => a + x[1] - x[2], 0))]);
} };
// TikTok's connection only gives today's count. These were read from The Real Tax Guy's own TikTok Studio on Dec 31, 2026
// (Analytics, Followers, Last 365 days, which is as far back as TikTok goes): 100,666 on Dec 31, 2025, then each day's change.
const STUDIO = {};
`-12 1 100 146 64 45 27 16 -4 -1 -5 0 5 -1 -3 0 -7 -4 6 0 1 -4 -1 2 -2 -10 -7 -3 -2 -2 -5 0 -1 0 -3 1 1 6 -2 -5 4 4 -11 -8 -2
-7 -5 0 6 4 6 3 -8 -3 5 2 0 -4 4 -2 2 2 7 7 2 -1 7 -2 -4 -4 1 -5 -6 -12 2 3 -5 -9 -1 -5 -3 -4 -4 -1 -3 -4 -8 -4 -4 0
2 1 -6 -6 2 -6 -2 -4 2 -3 -8 -8 -6 -4 5 5 -3 -4 -5 -3 -10 -1 -6 0 -2 -6 -6 -4 -4 -9 -4 14 16 8 2 3 -3 0 -3 7 178 229 86 39 19
3 4 15 37 50 102 61 22 42 54 32 46 32 15 23 51 1126 1411 434 127 66 29 39 45 57 57 46 37 36 47 71 76 80 72 66 70 69 80 170 342 283 98 58 44 44
72 35 33 36 20 24 52 73 56 70 35 36 41 46 45 33 35 44 21 55 3027 1963 214 88 49 29 22 37 43 25 18 8 -9 -3 4 6 1 5 7 -2 -2 -6 -8 1 -7
2 0 1 -2 -4 3 12 2 -2 -6 4 7 -9 7 -3 1 -2 47 14 16 9 4 3 1 -6 -7 2 0 13 -4 -12 9 -4 21 7 -2 3 5 6 9 15 11 12 -1 -1
5 0 9 5 1 3 0 8 -5 5 3 2 1 7 -1 -3 6 17 8 6 -12 15 6 0 0 3 -3 4 7 3 6 11 -2 -1 6 -2 7 5 0 13 -1 -3 4 7 2
-1 0 -8 -3 17 0 10 16 8 4 2 32 6 -2 4 2 37 12 4 1 4 2 -2 1 0 10 1 84 25 -2 0 27 424 103 67 28 8 23 11 45 63 29 34 8 17
25 23 12 0`
  .split(/\s/).reduce((count, change, i) => { const c = count + +change; STUDIO[iso(Date.UTC(2026, 0, 1 + i))] = c; return c; }, STUDIO['2025-12-31'] = 100666);
tiktok.history = { TikTok: async (secret, days) => days.filter(d => STUDIO[d]).map(d => [d, STUDIO[d]]) };
meta.history = {
  // Facebook allows 90 days per request. A day's total is dated the next morning, which is the count at the start of that day.
  async Facebook({ page }, days, first) {
    const got = new Map(), last = +new Date(first.day);
    for (let a = new Date(days[0]) - 3 * DAY; a < last; a += 88 * DAY) {
      const r = await meta.get(page.id + '/insights', page.token, { metric: 'page_follows', period: 'day', since: iso(a), until: iso(Math.min(a + 88 * DAY, last)) });
      for (const v of r.data?.[0]?.values || []) if (num(v.value) != null) got.set(v.end_time.slice(0, 10), num(v.value));
    }
    return days.filter(d => got.has(d)).map(d => [d, got.get(d)]);
  },
  // Instagram has no old totals, only follows and unfollows, up to 30 days per request. So each day is worked back from the
  // newest count. If it stops partway, what's there is kept and the next check carries on from it.
  async Instagram({ page }, days, first) {
    const ig = (await meta.get(page.id, page.token, { fields: 'instagram_business_account' })).instagram_business_account?.id, out = [], parts = [];
    let end = +new Date(first.day), count = first.count, quiet = 0;
    for (const d of [...days].reverse()) {
      for (const start = +new Date(d); end > start; end = Math.max(start, end - 30 * DAY)) parts.push({ from: Math.max(start, end - 30 * DAY), to: end });
      parts.at(-1).day = d;
    }
    for (let i = 0; i < parts.length; i += 10) {
      let got; try {
        got = await each(parts.slice(i, i + 10), 5, async p => (await meta.get(ig + '/insights', page.token, { metric: 'follows_and_unfollows', period: 'day', metric_type: 'total_value', breakdown: 'follow_type', since: p.from / 1000, until: p.to / 1000 })).data?.[0]?.total_value?.breakdowns?.[0]?.results || []);
      } catch (e) { if (out.length) break; throw e; }
      for (const [k, rows] of got.entries()) {
        // A few days with nothing can be real. More than that means Instagram doesn't go back this far.
        quiet = rows.length ? 0 : quiet + 1; if (quiet > 3) return out.slice(0, -3);
        for (const x of rows) count -= x.dimension_values[0] === 'FOLLOWER' ? x.value : -x.value;
        const { day } = parts[i + k]; if (day) out.push([day, count]);
      }
    }
    return out;
  },
};
// Caption lookups. Each gives the caption file's text, or null when the video has none.
youtube.captions = async ({ refresh }) => {
  const t = await youtube.token({ refresh_token: refresh, grant_type: 'refresh_token' });
  if (!t.scope?.split(' ').includes(CAPTIONS)) throw Object.assign(Error('Click Connect again on YouTube and allow every box, so it can share captions.'), { all: true });
  return async id => {
    const rank = c => (/^en/.test(c.snippet.language) ? 0 : 2) + (c.snippet.trackKind === 'asr' ? 1 : 0);
    const c = (await youtube.get('captions', { part: 'snippet', videoId: id }, t.access_token)).items.filter(c => c.snippet.status === 'serving').sort((a, b) => rank(a) - rank(b))[0];
    return c ? call(`https://www.googleapis.com/youtube/v3/captions/${c.id}?tfmt=srt`, { raw: true, headers: { authorization: 'Bearer ' + t.access_token } }) : null;
  };
};
meta.captions = async ({ page }, id) => {
  // Facebook also lists captions it translated itself, so the language has to be asked for by name.
  let list; try { list = (await meta.get(id + '/captions', page.token, { fields: 'uri,locale,is_default,is_auto_generated', limit: 100 })).data || []; }
  catch (e) { if ([3, 10, 200].includes(e.code)) e.all = true; throw e; }
  const rank = c => /^en/i.test(c.locale || '') ? 0 : c.locale ? 2 : 1;
  const c = list.filter(c => /^https:/.test(c.uri || '') && rank(c) < 2).sort((a, b) => rank(a) - rank(b))[0];
  return c ? call(c.uri, { raw: true }) : null;
};
meta.file = async ({ page }, platform, id) => {
  const f = platform === 'Instagram' ? 'media_url' : 'source', url = (await meta.get(id, page.token, { fields: f }))[f];
  if (!url) throw Error(platform + ' didn’t share the video file, usually because of its music.');
  return url;
};
export const platforms = { youtube, meta, tiktok };
