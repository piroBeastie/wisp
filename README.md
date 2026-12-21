# Wisp — say more, with less data

A tiny one-on-one chat app for iPhone and Android that uses as little mobile data as possible.
Text, photos and videos. Notifications on Android. Runs free on Cloudflare.

## How much data it uses

Measured on the live server and with real photos (December 2026), including encryption and network headers:

| What | Data |
|---|---|
| First visit / install (once; updates are similar) | ~45 KB |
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

## Very weak signal (2G, dropouts)

Tested through a simulated link of 50 kbps down / 25 kbps up with 0.8 s round trips:

- Opening the app: instant from the phone; reconnecting and logging in takes ~2–3 s.
- A text arrives in ~1 s.
- If the signal silently dies, the app notices within 12 s, reconnects and resends; nothing is lost.
- Photos and videos are sent in pieces sized to the current speed (~12 KB on 2G, up to 256 KB on good
  signal). After a dropout — or after closing the app — sending continues where it stopped. A dropout
  costs at most a few seconds' worth of data, not the whole file. Downloads continue the same way.
- Tap "Sending…" on a photo or video to stop it.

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
3. Tap the add-friend icon (top right) and type your friend's username. You both see each other right away.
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

- `public/`: the app (HTML, JS, service worker). After editing, bump `VERSION` in `public/sw.js`
  so phones download the update, then run `npm run deploy`.
  Deploying (and `npm run dev`) first shrinks `public/` into `dist/` (no comments or spaces), which is
  what phones download. Each update costs every phone about 26 KB once, so batch changes before deploying.
- `src/worker.js`: the server: accounts, messages, media and push.
- `npm run dev` runs everything locally at http://localhost:8787 (put `VAPID_JWK=...` in a `.dev.vars`
  file if you want to try notifications).
