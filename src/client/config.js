// Everything tunable in one place: version, media quality, timings and motion.

// Filled in by scripts/build.mjs from package.json (version) and the build's content hash (build).
export const VERSION = typeof __VERSION__ === "string" ? __VERSION__ : "dev";
export const BUILD = typeof __BUILD__ === "string" ? __BUILD__ : "dev";
// Bumped when the app and server start speaking differently (sent when connecting).
export const PROTOCOL = 2;

// ---------- settings ----------
// ultra: no online status, no photo previews, smallest media, no connection while idle.
export const DEFAULTS = { photo: "saver", video: "saver", autoPhoto: true, autoVideo: false, ultra: false };
// [longest side px, quality]. Measured: saver ~25–60 KB, better ~55–190 KB, ultra ~15–25 KB.
export const PHOTO = { ultra: [800, 0.45], saver: [1024, 0.55], better: [1600, 0.72] };
// Measured: ultra ~1.1–1.7 MB/min, saver 1.5–2.9 MB/min, better 4–6.5 MB/min.
export const VIDEO = {
  ultra: { side: 480, vbr: 200_000, abr: 24_000, fps: 20 },
  saver: { side: 640, vbr: 350_000, abr: 32_000, fps: 24 },
  better: { side: 960, vbr: 800_000, abr: 64_000, fps: 30 },
};
export const MAX_VIDEO_SEC = 600; // gallery videos
export const REC_MAX = 60; // camera videos, seconds
export const MAX_FILE = 40e6; // the server's limit per file
export const MIMES = [
  "video/mp4;codecs=avc1.42E01E,mp4a.40.2",
  "video/mp4;codecs=avc1,mp4a",
  "video/mp4",
  "video/webm;codecs=vp9,opus",
  "video/webm;codecs=vp8,opus",
  "video/webm",
];

// ---------- chats ----------
export const AHEAD = 150; // read messages drawn above the screen when a chat opens
export const BATCH = 100; // older messages added at a time, far ahead of the scroll position

// ---------- network ----------
// Rough on-the-wire costs for the data meter (measured: ~2.4 KB per resumed secure connection).
export const COST = { connect: 3000, frame: 100, request: 1300 };
export const PING_IDLE = 50_000; // keep-alive only after this much silence
export const ULTRA_IDLE = 90_000; // Ultra saver closes the connection after this much silence
export const HIDDEN_CLOSE = 20_000; // the connection closes this long after the app is put away

// ---------- motion ----------
// Only transform and opacity are animated (the GPU does the work).
export const EASE = {
  screen: "cubic-bezier(.32,.72,0,1)", // screen slides and the camera
  keyboard: "cubic-bezier(.2,.8,.2,1)", // the message bar riding the keyboard
  login: "cubic-bezier(.3,.8,.15,1)", // the login form folding for the keyboard
};
export const MS = { push: 380, pop: 320, fade: 360, keyboard: 300, login: 620, cameraIn: 420, cameraOut: 340 };

export const IOS = /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
