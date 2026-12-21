# Changelog

Versions follow [semver](https://semver.org): the version lives in `package.json` and is shown in Settings.

## Unreleased (server and tools only; no app update for phones)

- `npm run admin`: storage and user overview for the owner, protected by an `ADMIN_KEY` secret.

## 1.0.0 (2026-12-21)

First release.

**Chat**
- One-on-one chats with friends: text, photos and videos.
- Snapchat-style: a chat opens on what's new (their unread messages, and yours they haven't read); scrolling
  up brings earlier messages into view one by one. "Seen" under your last read message.
- The keyboard opens with the chat; the message bar rides the keyboard while messages stay still.
- Friend requests: accept or decline before anyone can message you.
- In-app camera (tap for photo, hold for video), gallery photos and videos, save media to the phone.
- Android notifications (Web Push).

**Low data**
- Photos made small on the phone (WebP/JPEG, ~25–60 KB), videos recorded small (~1.5–3 MB/min).
- Resumable uploads and downloads: a dropout never restarts a transfer.
- One connection, keep-alive only after 50 s of silence; closed 20 s after the app is put away.
- A sent message is confirmed with its id only (it isn't echoed back).
- Ultra saver: no online status or previews, smallest media, tap-to-load photos, no connection while idle
  (new messages arrive as notifications, with the full text).
- The app itself: ~26 KB once, system fonts, no images.

**Security**
- PBKDF2 passwords, tokens in headers (never in addresses), private media, strict browser security headers.
- Rate limits at the edge and per user (logins, sign-ups, messages, friend lookups, uploads).
