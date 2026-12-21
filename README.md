# Wisp

**Say more, with less data.** A one-on-one messenger for texts, photos and videos, built for slow, expensive and
unreliable mobile connections. Installs from the browser on Android and iPhone, and runs on Cloudflare's free plan.

[![Version](https://img.shields.io/badge/version-1.0.0-d4ff3f)](CHANGELOG.md)
[![Live](https://img.shields.io/badge/live-wisp.wispchat.workers.dev-black)](https://wisp.wispchat.workers.dev)

**Live app:** https://wisp.wispchat.workers.dev

---

## Contents

- [Features](#features)
- [Data usage](#data-usage)
- [How it works](#how-it-works)
- [Getting started](#getting-started)
- [Installing on phones](#installing-on-phones)
- [Cost](#cost)
- [Security](#security)
- [Development](#development)
- [Admin](#admin)
- [Versioning](#versioning)
- [Limitations](#limitations)

## Features

- **Chats**: one-on-one text, photos and videos with friends, Snapchat-style. A chat opens on what's new;
  earlier messages are a scroll away. **Seen** under your last read message.
- **Friend requests**: nobody can message you until you accept.
- **In-app camera**: tap for a photo, hold for a video, or pick from the gallery. Save anything to your phone.
- **Android notifications** (Web Push), with the whole message in the notification in Ultra saver.
- **Ultra saver**: a near-zero-data mode for when your pack has run out (see below).
- **Works offline**: the app and your chats live on the phone; messages written offline send themselves when
  a connection returns.
- **Native feel**: GPU-only animations, a message bar that rides the keyboard, no scrollbars, system fonts.

## Data usage

Measured on the live server with real photos, including encryption and network overhead.

| What | Data |
|---|---|
| Installing the app (once; each update is similar) | ~26 KB |
| Opening the app (secure connection) | ~2.4 KB (~5.7 KB the very first time) |
| Sending a text | ~0.3 KB, plus a ~0.1 KB confirmation |
| Receiving a text | ~0.2 KB |
| Staying connected, per hour (keep-alive only after 50 s of silence) | up to ~18 KB |
| A photo: Saver (1024 px, default) | ~25–45 KB in daylight, ~40–60 KB indoors |
| A photo: Better (1600 px) | ~55–190 KB |
| A video: Saver (640 px, default) | ~1.5–3 MB per minute |
| A video: Better (960 px) | ~4–6.5 MB per minute |
| A notification (Android) | ~1 KB |

A typical heavy day of 2 hours of chatting, 300 texts, 30 photos and 5 one-minute videos (sent and received)
uses about **10–17 MB**, almost all of it the videos. Everything except photos and videos is under 0.5 MB.
Settings shows a data meter for today and this month.

**What keeps it small**

- Photos and videos are shrunk on the phone before sending (WebP/JPEG; videos are recorded small).
- Uploads and downloads resume after a dropout instead of restarting, in pieces sized to the current speed
  (~12 KB on 2G up to 256 KB on good signal).
- One connection for everything. It closes 20 s after you leave the app, and a sent message is confirmed with
  its id only, not echoed back.
- Photos you never scroll to are never downloaded; videos download when you tap them.
- No fonts, images, trackers or third-party requests. Styling and icons cost ~13 KB once.

### Ultra saver

For when you have almost no data (Settings → Ultra saver):

- **No keep-alive at all.** The connection closes after 90 s of quiet; new messages arrive as Android
  notifications with the full text, over the connection the phone keeps for Google services anyway.
- Reconnects only when you open the app, send, receive a notification, or tap **↻ Refresh**.
- No online status, last seen or photo previews, in either direction.
- Smallest media (photos ~15–25 KB, videos ~1.1–1.7 MB/min), and photos load only when tapped.
- 2.5× more patience on slow links, so transfers aren't restarted and paid for twice.

Measured: idle with the app open, 0 bytes per hour (vs ~18 KB); a friend coming online 5 times and sending
3 photos, 0.4 KB of chat data (vs 2.3 KB).

### Very weak signal

Tested on a simulated 50/25 kbps link with 0.8 s round trips: logging in takes ~2–3 s and a text arrives in
~1 s. If the signal silently dies, the app notices within 12 s, reconnects and resends; nothing is lost.
It also works on the ~64 kbps "after your daily pack" speed many carriers fall back to.

## How it works

```
 Phone (installed web app)                       Cloudflare (free plan)
 ┌───────────────────────────────┐              ┌──────────────────────────────────────┐
 │ App shell, cached offline     │   static     │ Static assets (free, unlimited)      │
 │ (service worker)              │◄────────────►│                                      │
 │                               │              │ Worker ── rate limits at the edge    │
 │ Chats & media in IndexedDB    │  WebSocket   │   │                                  │
 │ Send queue, resumable uploads │◄────────────►│   ▼                                  │
 │                               │  HTTP (media)│ Durable Object "Hub" (SQLite)        │
 │                               │◄────────────►│   users · friends · requests         │
 └───────────────────────────────┘              │   messages · read positions · media  │
          ▲                                     └──────────────┬───────────────────────┘
          │ notifications (Android)                            │ Web Push (VAPID)
          └──────────────── Google / Mozilla / Apple ◄─────────┘
```

- **Client**: vanilla JavaScript (no framework), bundled into one file; all styles inlined into one page.
- **Server**: a Cloudflare Worker in front of a single SQLite-backed Durable Object, using WebSocket
  hibernation (idle connections cost nothing; keep-alive pings are answered without waking it).
- **Sync**: phones keep everything locally and ask only for messages newer than the last one they have.

## Getting started

**Requirements:** Node.js 18+ and a free [Cloudflare account](https://dash.cloudflare.com/sign-up).

```powershell
npm install                        # installs Wrangler, Cloudflare's CLI (one time)
npx wrangler login                 # sign in to Cloudflare in the browser
npm run deploy                     # builds and publishes; prints your link (https://wisp.<subdomain>.workers.dev)
npm run vapid                      # prints a key for Android notifications; copy the whole line
npx wrangler secret put VAPID_JWK  # paste that line
```

Run it locally at http://localhost:8787 with `npm run dev`. To try notifications locally, put the same
`VAPID_JWK=...` line in a `.dev.vars` file (git-ignored).

## Installing on phones

1. Open the link on the phone.
   - **Android (Chrome):** menu ⋮ → *Install app*.
   - **iPhone (Safari):** Share → *Add to Home Screen*, then use the Home Screen app (Safari can clear website
     data that hasn't been used for a while, but not Home Screen apps).
2. Open it, tap *Create an account*, and choose a username and password.
3. Add friends by username (top right). They accept your request, and you can talk.
4. **Android:** turn on notifications when asked (or Settings → New message alerts).

To use the same account on another phone, just log in there.

## Cost

Wisp is designed to run entirely on Cloudflare's **Workers Free plan**, at $0.

| Free plan limit (per day unless noted) | A heavy day for 6 friends |
|---|---|
| 100,000 Worker requests | ~1,300 |
| 100,000 Durable Object requests (WebSocket messages count 1 per 20) | ~1,400 |
| 100,000 rows written · 5,000,000 rows read | ~5,400 written |
| 13,000 GB-s Durable Object duration | a small fraction (idle connections hibernate) |
| 5 GB stored (total) | ~1.2 GB (media is kept 30 days, then deleted) |
| Static assets | free and unlimited |
| Logs: 0.5 GB/day | well under |

On the Free plan, going over a limit **does not cost money**: requests fail with an error until the limit
resets at 00:00 UTC. You are only billed if you subscribe to the Workers Paid plan ($5/month minimum).
Check your plan under *Workers & Pages → Plans* in the Cloudflare dashboard.

## Security

- **Passwords**: salted PBKDF2-SHA256 (100,000 rounds), compared in constant time. Never stored in plain text.
- **Sessions**: random 192-bit tokens, sent in headers only (never in URLs, which end up in logs).
- **Privacy**: you can only message friends, and media can only be downloaded by its sender and recipient.
- **Uploads**: photo and video types only (no SVG/HTML), served with `nosniff` and a sandboxing policy.
- **Push**: notifications go only to real browser push services.
- **Browser hardening**: strict Content Security Policy, no framing, camera and microphone for this app only.

### Rate limits

| What | Limit |
|---|---|
| Log in / sign up (per network, at the edge) | 10 per minute |
| Other requests (per network, at the edge) | 300 per minute |
| Wrong passwords for one username | 8 per 15 minutes, then locked for the rest of the window |
| Wrong passwords from one network | 30 per hour |
| New accounts from one network | 5 per day |
| Friend lookups / requests | 30 per hour, at most 50 waiting for an answer |
| Messages | 60 per minute (extra ones wait and send automatically) |
| Uploads | 500 MB per day, 8 unfinished at once, 40 MB per file |

Configured in `src/server/worker.js` (`LIMITS`) and `wrangler.jsonc` (`ratelimits`).

## Development

```
src/client/        the app (bundled into one file by the build)
  main.js          start-up, back button, app lifecycle, updates
  config.js        version, media quality, timings, motion: everything tunable
  net.js           data meter, API, resumable uploads/downloads, the live connection
  sync.js          incoming data, friends, requests, read receipts, the send queue
  chat.js          a chat: Snapchat-style view, keyboard handling, bubbles, Seen
  list.js          the chat list            login.js     log in / sign up
  media.js         media in chats, viewer   photo.js     shrinking photos
  video.js         shrinking gallery videos camera.js    the in-app camera
  settings.js      Settings, notifications  friends.js   add a friend
  motion.js        screen transitions       keyboard.js  the on-screen keyboard
  store.js         what's kept on the phone sheets.js    bottom sheets
  style.css        all styles (inlined)     index.html   the page   sw.js  offline cache & push
src/server/        Cloudflare Worker + Durable Object (worker.js) and Web Push (webpush.js)
public/            icons, manifest, security headers (copied as they are)
scripts/           build.mjs (→ dist/), vapid.mjs (push key), icons.mjs (PNG icons)
```

| Command | What it does |
|---|---|
| `npm run dev` | Build and run locally at http://localhost:8787 (rebuilds on change) |
| `npm run build` | Build `dist/` only |
| `npm run deploy` | Build and publish to Cloudflare |

## Admin

`npm run admin` shows the live app's storage (database size against the free 5 GB, media, messages) and every
user: ID, username, when they joined, last seen, friends, messages sent, and whether notifications and Ultra saver
are on. Add `-- --local` for the local server.

It needs an admin key, kept in a git-ignored `.admin-key` file and as the `ADMIN_KEY` secret on Cloudflare:

```powershell
node scripts/admin.mjs --new-key                 # creates .admin-key
npx wrangler secret put ADMIN_KEY < .admin-key  # gives the server the same key
```

Without the key the admin address answers "not found". Passwords can't be shown to anyone: only their one-way
hashes are stored.

## Versioning

Wisp follows [semantic versioning](https://semver.org). The version lives in one place, `package.json`, and is
shown in Settings. Every build also gets a build id (a hash of the app), so installed apps update themselves on
their next open whenever anything changed.

To release: update the version in `package.json` and add an entry to [CHANGELOG.md](CHANGELOG.md), then run
`npm run deploy`, commit, and tag it (`git tag -a v1.1.0 -m "Wisp 1.1.0"`, then `git push --follow-tags`).
Each update costs every phone about 26 KB once, so batch changes.

## Limitations

- Messages are stored on your Cloudflare account and are **not end-to-end encrypted**.
- There is no password reset.
- iPhone gets no notifications (web push on iPhone is not used); messages arrive when the app is opened.
- Photos and videos are deleted from the server after 30 days (phones keep their own copies).
- Compressing a gallery video takes as long as the video, with the app open.
