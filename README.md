# Wisp — say more, with less data

A tiny one-on-one chat app for iPhone and Android that uses as little mobile data as possible.
Text, photos and videos. Notifications on Android. Runs free on Cloudflare.

**Live app:** https://wisp.wispchat.workers.dev (open it on your phone, then "Add to Home Screen")

## How much data it uses

Measured on the live server and with real photos (December 2026), including encryption and network headers:

| What | Data |
|---|---|
| First visit / install (once; updates are similar) | ~26 KB |
| Opening the app (secure connection) | ~2.4 KB (~5.7 KB the very first time) |
| A text message | ~0.3 KB sent, ~0.2 KB received (messages are compressed) |
| Staying connected for 2 hours (keep-alive) | ~40 KB |
| A photo, Saver (1024 px) | ~25–45 KB daylight, ~40–60 KB indoors/night |
| A photo, Better (1600 px) | ~55–130 KB daylight, ~130–190 KB indoors/night |
| A video, Saver (640 px) | ~1.5–3 MB per minute (the camera's Send button shows the exact size) |
| A video, Better (960 px) | ~4–6.5 MB per minute |
| A notification (Android) | ~1 KB |

Photos and videos you receive show a ~500-byte blurred preview. Videos download only when you tap them
(you can change this in Settings). On Android, photos also wait for a tap when the phone reports a 2G
connection or Data Saver is on. The app's data meter uses the measured costs above.

Example day: 2 hours of chatting with 300 texts, 30 photos and 5 one-minute videos (sent plus received)
uses about **10–17 MB**, mostly the videos. Everything except photos and videos is under 0.5 MB.

### Ultra saver (Settings): for almost no internet

The app does the bare minimum and only uses data when something actually happens:

- **No keep-alive pings.** After 90 s of quiet the connection closes. New messages arrive as Android
  notifications (over the connection the phone keeps for Google services anyway), with the **full text**
  in the notification, so you can read them without opening the app.
- The app reconnects only when you open it, send something, a notification arrives, or you tap **↻ Refresh**.
- **No online status, last seen or blurry previews** (the server stops sending them), and your own
  coming and going isn't broadcast to friends either.
- **Smallest media:** photos ~15–25 KB (800 px), videos ~1.1–1.7 MB/min (480 p), and **photos load only when tapped**.
- **Patient on bad signal:** waits 2.5× longer before giving up, so slow transfers aren't restarted (and paid for twice).

Measured: with a friend opening the app 5 times and sending 3 photos, 0.4 KB instead of 2.3 KB of chat data;
idle with the app open, 0 bytes instead of ~18 KB an hour. Trade-off on iPhone (no notifications): new messages
show when you open the app, send, or tap Refresh.

Everything that costs data for looks is already near zero: styling and icons are about 13 KB once per install,
with system fonts and no images.

## Very weak signal (2G, dropouts)

Tested through a simulated link of 50 kbps down / 25 kbps up with 0.8 s round trips:

- Opening the app: instant from the phone; reconnecting and logging in takes ~2–3 s.
- A text arrives in ~1 s.
- If the signal silently dies, the app notices within 12 s, reconnects and resends; nothing is lost.
- Photos and videos are sent in pieces sized to the current speed (~12 KB on 2G, up to 256 KB on good
  signal). After a dropout — or after closing the app — sending continues where it stopped. A dropout
  costs at most a few seconds' worth of data, not the whole file. Downloads continue the same way.
- Tap "Sending…" on a photo or video to stop it.

## Security

- **Passwords**: never stored, only a salted PBKDF2-SHA256 hash (100,000 rounds), checked in constant time.
- **Logins**: random 192-bit tokens, sent in a header (never in a web address, so they don't end up in logs).
- **Friend requests**: adding someone sends a request; nobody can message you until you accept. Declining is silent (they aren't told, and re-sending doesn't bring it back), and a request notification goes out at most once a day per person.
- **Privacy**: you can only message friends, and a photo or video can only be downloaded by its sender and the person it was sent to.
- **Files**: only real photo/video types are accepted (no SVG or HTML), and they're served so they can never run as a page.
- **Notifications** only go to real browser push services (Google, Mozilla, Apple, Microsoft).
- **Browser protections**: a strict Content Security Policy (only the app's own scripts can run), no embedding in other sites, camera and microphone for this app only.

### Rate limits

| What | Limit |
|---|---|
| Log in / sign up attempts (per network, at Cloudflare's edge) | 10 per minute |
| Any other request (per network, at the edge) | 300 per minute |
| Wrong passwords for one username | 8 per 15 min, then locked for the rest of the 15 min |
| Wrong passwords from one network | 30 per hour |
| New accounts from one network | 5 per day |
| Friend lookups / requests sent | 30 per hour, at most 50 waiting for an answer |
| Messages | 60 per minute (extra ones wait and send automatically) |
| Uploads | 500 MB per day, 8 unfinished at once, 40 MB per file |

Limits are in `src/worker.js` (`LIMITS`) and `wrangler.jsonc` (`ratelimits`).

## Set up (one time, on a computer)

You need a free Cloudflare account (https://dash.cloudflare.com/sign-up) and Node.js.

```powershell
npm install                      # downloads wrangler, Cloudflare's tool (~50–60 MB, one time)
npx wrangler login               # opens the browser to sign in to Cloudflare
npm run deploy                   # publishes the app; prints your link, e.g. https://wisp.<your-subdomain>.workers.dev
npm run vapid                    # prints a key for Android notifications; copy the whole line
npx wrangler secret put VAPID_JWK    # paste that line
```

## Put it on the phones

1. Open your link on each phone.
   - **Android (Chrome):** menu ⋮ → *Install app* / *Add to Home screen*.
   - **iPhone (Safari):** Share → *Add to Home Screen*. Use the Home Screen app from then on.
     iPhone can delete website data that hasn't been used for a while, but not Home Screen apps.
2. Open the installed app and tap *Create an account*. Pick a username and password.
3. Tap the add-friend icon (top right) and type your friend's username. They get a request at the top of their chats; once they tap Accept, you can talk. (If you both add each other, you're friends straight away.)
   Chats open Snapchat-style: only what is new (their messages you have not read, and yours they have not read yet). Slide up to see earlier messages, and your messages show **Seen** once read (about 0.1 KB per chat you open).
4. Tap the camera button next to a friend: the camera opens right in the app (allow it the first time).
   Tap for a photo, hold for a video (up to 60 s), or use the bottom-left button for your gallery.
5. **Android:** tap *Turn on* when it asks about notifications (or use Settings → New message alerts).
6. On another phone, just log in with the same username and password.

## Good to know

- The app keeps its connection open only while it's on screen, and closes it 20 seconds after you switch
  away. Android gets a notification for new messages. On iPhone, messages arrive when you open the app.
- A green dot means that friend has the app open right now. Otherwise the chat shows "last seen".
  Each online/offline change costs about 30 bytes.
- Passwords are stored hashed (PBKDF2). There is no password reset, so remember yours.
- Compressing a video takes as long as the video. Keep the app open until it finishes (the screen stays on).
- Photos and videos are deleted from the server after 30 days. Phones keep their own copies.
- Messages are stored on your Cloudflare account. They are not end-to-end encrypted.
- Free-tier limits (5 GB storage, 100k requests a day) are far more than a few friends will use.

## Changing the app

```
src/client/     the app (bundled into one file by the build)
  main.js       start-up, back button, app lifecycle, updates
  config.js     version, media quality, timings, motion (everything tunable)
  net.js        data meter, API, resumable uploads/downloads, the live connection
  sync.js       incoming messages, friends, requests, read receipts, the send queue
  chat.js       a chat: Snapchat-style view, keyboard handling, bubbles, "Seen"
  list.js       the chat list   ·  login.js  log in / sign up
  media.js      photos & videos in chats, viewer, saving  ·  photo.js / video.js  making them small
  camera.js     the in-app camera  ·  settings.js  Settings & notifications  ·  friends.js  add a friend
  motion.js     screen slides  ·  keyboard.js  the on-screen keyboard  ·  store.js  what's kept on the phone
  style.css     all styles (inlined into the page)  ·  index.html  the page  ·  sw.js  offline cache & push
src/server/     the server (Cloudflare Worker + one Durable Object): worker.js, webpush.js
public/         icons, manifest, security headers (copied as they are)
scripts/        build.mjs (→ dist/), vapid.mjs, icons.mjs
```

- `npm run dev` runs everything locally at http://localhost:8787 (put `VAPID_JWK=...` in a `.dev.vars`
  file to try notifications). Both `dev` and `deploy` build `dist/` first.
- **Versions**: the version lives only in `package.json` (semver). Settings shows it. Every build also gets
  a build id (a hash of the app), so phones update by themselves on their next open whenever anything
  changed; no numbers to bump by hand. For a release: update `package.json` and `CHANGELOG.md`, deploy,
  then tag it (`git tag v1.1.0`).
- Each update costs every phone about 26 KB once, so batch changes before deploying.
