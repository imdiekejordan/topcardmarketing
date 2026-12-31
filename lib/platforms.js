/* Each sign-in has: url(state, redirect) -> where to send the browser; finish(code, redirect) -> {account, secret, pending?}
   and pull(secret, since) -> {secret?, results:[{platform, followers, videos}]}. Video: {id,title,link,posted_at,views,likes,comments,shares}. */
const E = process.env, G = 'https://graph.facebook.com/v25.0';
const form = o => new URLSearchParams(o);
async function call(url, opt = {}) {
  const r = await fetch(url, { signal: AbortSignal.timeout(30000), ...opt }), text = await r.text();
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

const youtube = {
  label: 'YouTube', platforms: ['YouTube'],
  url: (state, redirect_uri) => 'https://accounts.google.com/o/oauth2/v2/auth?' + form({ client_id: E.YOUTUBE_CLIENT_ID, redirect_uri, state, response_type: 'code',
    scope: 'https://www.googleapis.com/auth/youtube.readonly', access_type: 'offline', prompt: 'consent select_account' }),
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
    return { results: [{ platform: 'YouTube', followers: num(c.statistics.subscriberCount), videos }] };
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
      for (const v of fresh) videos.push({ id: v.id, title: clip(v.title || v.video_description) || 'TikTok video', link: v.share_url, posted_at: new Date(v.create_time * 1000), views: num(v.view_count), likes: num(v.like_count), comments: num(v.comment_count), shares: num(v.share_count) });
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
    const p = await this.get(page.id, t, { fields: 'followers_count,instagram_business_account' });
    try { results.push({ platform: 'Facebook', followers: num(p.followers_count), videos: await this.facebook(page, since) }); }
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
    const u = await this.get(ig, t, { fields: 'followers_count' });
    const rows = (await this.list(ig + '/media', t, { fields: 'id,caption,media_type,permalink,timestamp,like_count,comments_count', limit: 50 }, since, 'timestamp')).filter(m => m.media_type === 'VIDEO');
    const videos = await this.withStats(rows, async m => {
      const o = Object.fromEntries((await this.get(m.id + '/insights', t, { metric: 'views,shares' })).data.map(x => [x.name, x.values?.[0]?.value ?? x.total_value?.value]));
      return { views: num(o.views), shares: num(o.shares) };
    }, (m, s) => ({ id: m.id, title: clip(m.caption) || 'Instagram video', link: m.permalink, posted_at: m.timestamp, likes: num(m.like_count), comments: num(m.comments_count), ...s }));
    return { platform: 'Instagram', followers: num(u.followers_count), videos };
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
export const platforms = { youtube, meta, tiktok };
