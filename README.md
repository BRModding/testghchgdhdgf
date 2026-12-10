# bands

Self-hosted link-in-bio pages with file hosting, built for modders and makers. People claim a short page at `yoursite.com/name`, upload their builds, add their links and share one URL.

There are **no dependencies**. It needs Node.js 22.13 or newer and uses the SQLite that's built into Node.

## Features

- **Accounts:** sign up, log in and delete your account. Passwords are hashed with scrypt and sessions use cookies.
- **Public pages:** each one lives at `/name`, is rendered on the server and has link previews (Open Graph tags).
- **File hosting:** upload by drag-and-drop, with a progress bar. Each file gets a download link at `/f/<id>` and its own download counter. Storage quotas are 1 GB on Free and 5 GB on Plus.
- **Links:** up to 12 on Free and 50 on Plus. You can drag to reorder them, and known sites get an icon.
- **Live editor:** changes autosave, and a preview of your page sits beside the editor.
- **Themes:** four themes (Ink, Midnight, Neon, Paper), any accent color, and a photo or emoji avatar.
- **Unlock link:** optionally ask visitors to open a link before your files appear.
- **Honest view counts:** each visitor counts once per day. Bots, link unfurlers and the page owner don't count. Only a hashed visitor ID is stored, never an IP address.
- **Leaderboard and badges:** a top-100 leaderboard, plus badges for your permanent member number, Early, Plus and 1k+ views.
- **Plus perks:** custom CSS and GIF avatars.

## Run it locally

```bash
npm start            # http://localhost:3000
npm test             # end-to-end tests
```

## Deploy

GitHub Pages only serves static files, so it **can't** run this app. The code lives on GitHub, but you deploy it to a Node host that has a persistent disk for the database and uploads:

- **Render:** choose New + → Blueprint, then pick this repo. `render.yaml` sets everything up, including a 10 GB disk.
- **Railway or Fly.io:** use the included `Dockerfile` and mount a volume at `/data`.

Put the app behind HTTPS and set `SECURE_COOKIES=1`.

## Settings (environment variables)

| Variable | Default | What it does |
|---|---|---|
| `PORT` | `3000` | HTTP port |
| `SITE_NAME` | `bands` | Name shown across the site |
| `DATA_DIR` | `./data` | Where the database, uploads and avatars are stored |
| `FREE_QUOTA_MB` / `PREMIUM_QUOTA_MB` | `1024` / `5120` | Storage per plan |
| `MAX_FILE_MB` | `500` | Largest single upload |
| `PLUS_PRICE` | `$5` | Price shown on the Plus card |
| `PREMIUM_URL` | — | Payment link the "Get Plus" button opens, such as Stripe or Ko-fi |
| `DISCORD_URL` | `#` | Your Discord invite |
| `SECURE_COOKIES` | off | Set to `1` in production (HTTPS) |

## Giving someone Plus

Payments aren't built in. After someone pays through your `PREMIUM_URL`, run:

```bash
node scripts/plus.js <username>        # grant
node scripts/plus.js <username> off    # remove
```

## Layout

```
server.js          the whole backend: routes, API, database, uploads, profile pages
public/            landing page, auth, editor, leaderboard, rules, styles
scripts/plus.js    admin helper
test/              end-to-end tests (node --test)
```

## License

MIT
