import crypto from 'node:crypto';
const E = process.env, MIN = 12, DAYS = 14;
const derive = (label, ...parts) => crypto.createHash('sha256').update(JSON.stringify([label, ...parts])).digest();
const secrets = () => {
  const s = [E.YOUTUBE_CLIENT_SECRET, E.META_APP_SECRET, E.TIKTOK_CLIENT_SECRET];
  if (s.some(x => !x)) throw Error('The platform secrets are not all set in Heroku config vars');
  return s;
};
export const encrypt = obj => {
  const iv = crypto.randomBytes(12), c = crypto.createCipheriv('aes-256-gcm', derive('tokens', ...secrets()), iv);
  const ct = Buffer.concat([c.update(JSON.stringify(obj), 'utf8'), c.final()]);
  return Buffer.concat([iv, c.getAuthTag(), ct]).toString('base64');
};
export const decrypt = text => {
  const b = Buffer.from(text, 'base64'), d = crypto.createDecipheriv('aes-256-gcm', derive('tokens', ...secrets()), b.subarray(0, 12));
  d.setAuthTag(b.subarray(12, 28));
  return JSON.parse(Buffer.concat([d.update(b.subarray(28)), d.final()]).toString('utf8'));
};
// Signed cookies. The passwords are part of the key, so changing one signs everybody out.
const mac = body => crypto.createHmac('sha256', derive('cookies', ...secrets(), E.ADMIN_PASSWORD || '', E.CLIENT_PASSWORD || '')).update(body).digest('base64url');
export const sign = (data, ms) => { const b = Buffer.from(JSON.stringify({ ...data, exp: Date.now() + ms })).toString('base64url'); return b + '.' + mac(b); };
const same = (a, b) => { const x = Buffer.from(a), y = Buffer.from(b); return x.length === y.length && crypto.timingSafeEqual(x, y); };
export const verify = token => {
  const [b, m] = String(token || '').split('.');
  if (!b || !m || !same(m, mac(b))) return null;
  const d = JSON.parse(Buffer.from(b, 'base64url')); return d.exp > Date.now() ? d : null;
};
export const cookie = (req, name) => (req.headers.cookie || '').split(/;\s*/).find(c => c.startsWith(name + '='))?.slice(name.length + 1);
export const cookieOpts = ms => ({ httpOnly: true, secure: E.NODE_ENV !== 'development', sameSite: 'lax', path: '/', maxAge: ms });
export const SESSION_MS = DAYS * 864e5;
const ok = p => typeof p === 'string' && p.length >= MIN;
export const roleFor = pw => {
  if (typeof pw !== 'string') return null;
  const hit = p => ok(p) && same(derive('pw', pw), derive('pw', p));
  if (hit(E.ADMIN_PASSWORD)) return 'admin';
  if (E.CLIENT_PASSWORD !== E.ADMIN_PASSWORD && hit(E.CLIENT_PASSWORD)) return 'client';
  return null;
};
// Ten wrong tries in 15 minutes from one address, or 100 overall, pauses sign-in.
const tries = new Map();
const recent = k => { const t = (tries.get(k) || []).filter(x => x > Date.now() - 9e5); t.length ? tries.set(k, t) : tries.delete(k); return t; };
export const blocked = ip => recent(ip).length >= 10 || recent('*').length >= 100;
export const failed = ip => { for (const k of [ip, '*']) tries.set(k, [...recent(k), Date.now()]); if (tries.size > 5000) for (const k of tries.keys()) recent(k); };
export const cleared = ip => tries.delete(ip);
export const nonce = () => crypto.randomBytes(24).toString('base64url');
