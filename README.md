# Socials dashboard back end

Runs on Heroku (app: topcard-socials). Pulls follower counts and video stats from the official YouTube,
Facebook, Instagram and TikTok APIs twice a day, for videos from the last two years (`DAYS` in `lib/sync.js`), stores them in Postgres, and shows them behind a login.

- `/` dashboard, `/admin` connect accounts and see sync errors
- `lib/platforms.js` one sign-in flow and one stats pull per platform
- `lib/sync.js` schedule and saving, `lib/db.js` tables, `lib/auth.js` passwords and encryption

## Heroku config vars
`YOUTUBE_CLIENT_ID`, `YOUTUBE_CLIENT_SECRET`, `META_APP_ID`, `META_APP_SECRET`, `TIKTOK_CLIENT_KEY`,
`TIKTOK_CLIENT_SECRET`, `ADMIN_PASSWORD` (connect accounts, label videos), `CLIENT_PASSWORD` (view only).
`DATABASE_URL` is set by Heroku. Optional: `BASE_URL`, `META_CONFIG_ID`.

Passwords must be at least 12 characters, and different, or that login stays off.
Account tokens are encrypted with a key made from the three platform secrets, so changing one of those
secrets means connecting the accounts again.

## Tests
`TEST_DATABASE_URL=postgres://... npm test` (the database is wiped)
