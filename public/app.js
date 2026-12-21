// Wisp client: one-on-one chat with friends, photos and videos, built to use as little data as possible.
// Everything is stored on the phone (IndexedDB). The server only sends what the phone doesn't have yet.

// ---------- settings ----------
const DEF = { photo: "saver", video: "saver", autoPhoto: true, autoVideo: false, ultra: false }; // ultra: no online status, no photo previews
const PHOTO = { ultra: [800, 0.45], saver: [1024, 0.55], better: [1600, 0.72] }; // [longest side px, quality] → measured ~25–60 KB / ~55–190 KB
const VIDEO = {
  ultra: { side: 480, vbr: 200_000, abr: 24_000, fps: 20 }, // Ultra saver: about 1.1–1.7 MB per minute
  saver: { side: 640, vbr: 350_000, abr: 32_000, fps: 24 }, // measured 1.5–2.9 MB per minute
  better: { side: 960, vbr: 800_000, abr: 64_000, fps: 30 }, // measured 4–6.5 MB per minute
};
const MAX_VIDEO_SEC = 600;
// Ultra saver: smallest photos/videos, and waits longer before giving up on a slow link (a retry costs data twice).
const photoQ = () => PHOTO[S.set.ultra ? "ultra" : S.set.photo];
const videoQ = () => VIDEO[S.set.ultra ? "ultra" : S.set.video];
const patient = (ms) => (S.set.ultra ? ms * 2.5 : ms);
const SHOW = 60; // messages rendered at once (older ones are one tap away)
const MIMES = [
  "video/mp4;codecs=avc1.42E01E,mp4a.40.2",
  "video/mp4;codecs=avc1,mp4a",
  "video/mp4",
  "video/webm;codecs=vp9,opus",
  "video/webm;codecs=vp8,opus",
  "video/webm",
];

// ---------- tiny DOM helper ----------
const $ = (s) => document.querySelector(s);
function h(tag, props, ...kids) {
  const el = document.createElement(tag);
  for (const k in props || {}) {
    const v = props[k];
    if (k.startsWith("on")) el.addEventListener(k.slice(2), v);
    else if (k === "class") el.className = v;
    else if (k === "style") el.style.cssText = v;
    else if (v != null && v !== false) el.setAttribute(k, v === true ? "" : v);
  }
  for (const c of kids.flat()) if (c != null && c !== false && c !== "") el.append(c.nodeType ? c : String(c));
  return el;
}
const onEnter = (el, fn) =>
  el.addEventListener("keydown", (e) => {
    if (e.key === "Enter") e.preventDefault(), fn();
  });
const fill = (el, ...kids) => el.replaceChildren(...kids.filter(Boolean));
const I = {
  back: '<path d="M15 19l-7-7 7-7"/>',
  gear: '<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 00.3 1.8l.1.1a2 2 0 11-2.8 2.8l-.1-.1a1.7 1.7 0 00-1.8-.3 1.7 1.7 0 00-1 1.5V21a2 2 0 11-4 0v-.1a1.7 1.7 0 00-1.1-1.5 1.7 1.7 0 00-1.8.3l-.1.1a2 2 0 11-2.8-2.8l.1-.1a1.7 1.7 0 00.3-1.8 1.7 1.7 0 00-1.5-1H3a2 2 0 110-4h.1a1.7 1.7 0 001.5-1.1 1.7 1.7 0 00-.3-1.8l-.1-.1a2 2 0 112.8-2.8l.1.1a1.7 1.7 0 001.8.3H9a1.7 1.7 0 001-1.5V3a2 2 0 114 0v.1a1.7 1.7 0 001 1.5 1.7 1.7 0 001.8-.3l.1-.1a2 2 0 112.8 2.8l-.1.1a1.7 1.7 0 00-.3 1.8V9a1.7 1.7 0 001.5 1H21a2 2 0 110 4h-.1a1.7 1.7 0 00-1.5 1z"/>',
  addUser: '<path d="M16 21v-2a4 4 0 00-4-4H5a4 4 0 00-4 4v2"/><circle cx="8.5" cy="7" r="4"/><path d="M20 8v6M23 11h-6"/>',
  camera: '<path d="M23 19a2 2 0 01-2 2H3a2 2 0 01-2-2V8a2 2 0 012-2h4l2-3h6l2 3h4a2 2 0 012 2z"/><circle cx="12" cy="13" r="4"/>',
  photos: '<rect x="3" y="3" width="18" height="18" rx="2"/><circle cx="8.5" cy="8.5" r="1.5"/><path d="M21 15l-5-5L5 21"/>',
  up: '<path d="M12 19V5M5 12l7-7 7 7"/>',
  arrow: '<path d="M5 12h14M13 6l6 6-6 6"/>',
  x: '<path d="M18 6L6 18M6 6l12 12"/>',
  flip: '<path d="M20 11a8 8 0 00-14.3-4L3 9.5M3 4v5.5h5.5M4 13a8 8 0 0014.3 4l2.7-2.500M21 20v-5.500h-5.500"/>',
  save: '<path d="M12 4v11M7 10.5l5 5 5-5M5 20h14"/>',
};
// Brand mark: an open orbit with a signal dot (same as icon.svg).
const MARK = '<svg class="mark" viewBox="0 0 64 64" aria-hidden="true"><path d="M45.79 29.57A14 14 0 1 1 34.43 18.21" fill="none" stroke="currentColor" stroke-width="6.5" stroke-linecap="round"/><circle cx="41.9" cy="22.1" r="3.8" fill="#d4ff3f"/></svg>';
const brand = () => {
  const b = h("span", { class: "brand" });
  b.innerHTML = MARK + "<span>wisp</span>";
  return b;
};
function ico(p, w = 2) {
  const s = document.createElement("span");
  s.innerHTML = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="${w}" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${p}</svg>`;
  return s.firstChild;
}

// ---------- storage ----------
const LS = {
  get(k, d) {
    try {
      const v = localStorage.getItem("lc." + k);
      return v == null ? d : JSON.parse(v);
    } catch {
      return d;
    }
  },
  set(k, v) {
    try {
      localStorage.setItem("lc." + k, JSON.stringify(v));
    } catch {}
  },
};

let dbp;
function db() {
  return (dbp ||= new Promise((res, rej) => {
    const r = indexedDB.open("lowchat", 1);
    r.onupgradeneeded = () => {
      const d = r.result;
      d.createObjectStore("m", { keyPath: "c" }).createIndex("p", "p");
      d.createObjectStore("b");
    };
    r.onsuccess = () => res(r.result);
    r.onerror = () => rej(r.error);
  }));
}
async function idb(store, mode, fn) {
  const d = await db();
  return new Promise((res, rej) => {
    const t = d.transaction(store, mode);
    const r = fn(t.objectStore(store));
    t.oncomplete = () => res(r ? r.result : undefined);
    t.onerror = t.onabort = () => rej(t.error);
  });
}
const getMsg = (c) => idb("m", "readonly", (s) => s.get(c));
const putMsg = (m) => idb("m", "readwrite", (s) => s.put(m));
const chatMsgs = (p) => idb("m", "readonly", (s) => s.index("p").getAll(p));
const getBlob = (k) => idb("b", "readonly", (s) => s.get(k));
const putBlob = (k, b) => idb("b", "readwrite", (s) => s.put(b, k));
const delBlob = (k) => idb("b", "readwrite", (s) => s.delete(k));

// ---------- state ----------
const S = {
  token: LS.get("token"),
  me: LS.get("me"), // {id, name}
  friends: LS.get("friends", {}), // id -> {n, on, seen}
  rq: LS.get("rq", []), // friend requests to me: [[id, name, ts]]
  seen: LS.get("seen", {}), // friend id -> how far I've read their messages (message id)
  seenBy: LS.get("seenBy", {}), // friend id -> how far they've read mine
  rs: LS.get("rs", []), // requests I sent, waiting for an answer: [[id, name]]
  lastId: LS.get("lastId", 0),
  last: LS.get("last", {}), // friend id -> {t, b, f}
  unread: LS.get("unread", {}),
  pending: LS.get("pending", []), // client ids waiting to be sent
  set: { ...DEF, ...LS.get("set", {}) },
  peer: null,
  ws: null,
  ready: false,
  sent: new Set(),
};
const app = $("#app");
let urls = [];
const url = (blob) => {
  const u = URL.createObjectURL(blob);
  urls.push(u);
  return u;
};
const revokeAll = () => {
  const old = urls;
  urls = [];
  setTimeout(() => old.forEach((u) => URL.revokeObjectURL(u)), 1000);
};

// ---------- formatting ----------
function fmtBytes(n) {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${Math.round(n / 1024)} KB`;
  return `${(n / 1048576).toFixed(n < 10 * 1048576 ? 1 : 0)} MB`;
}
const fmtDur = (s) => `${Math.floor(s / 60)}:${String(Math.round(s % 60)).padStart(2, "0")}`;
const clock = (t) => new Date(t).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
const dayKey = (t) => new Date(t).toDateString();
function dayLabel(t) {
  const d = new Date(t), now = new Date();
  if (d.toDateString() === now.toDateString()) return "Today";
  if (d.toDateString() === new Date(now - 864e5).toDateString()) return "Yesterday";
  if (now - d < 6 * 864e5) return d.toLocaleDateString([], { weekday: "long" });
  return d.toLocaleDateString([], { day: "numeric", month: "short", year: d.getFullYear() === now.getFullYear() ? undefined : "numeric" });
}
const fmtShort = (t) => (dayLabel(t) === "Today" ? clock(t) : dayLabel(t));
function ago(t) {
  const s = (Date.now() - t) / 1000;
  if (s < 60) return "just now";
  if (s < 3600) return `${Math.floor(s / 60)} min ago`;
  const l = dayLabel(t);
  return l === "Today" || l === "Yesterday" ? `${l.toLowerCase()} at ${clock(t)}` : l;
}
const preview = (m) => (m.k === "t" ? m.b.slice(0, 80) : m.k === "i" ? "📷 Photo" : "🎥 Video");
const order = (a, b) => (a.i ?? 1e15) - (b.i ?? 1e15) || a.t - b.t;
function avatar(id, sm) {
  const f = S.friends[id] || { n: "?" };
  return h("span", { class: `av${sm ? " sm" : ""}${f.on && !S.set.ultra ? " on" : ""}`, "data-av": id }, f.n[0].toUpperCase(), h("i", { "aria-hidden": "true" }));
}

function toast(msg) {
  const t = h("div", { class: "toast", role: "status" }, msg);
  document.body.append(t);
  setTimeout(() => t.remove(), 3000);
}

// ---------- data usage meter ----------
function usage() {
  const day = new Date().toLocaleDateString("en-CA");
  const u = LS.get("usage", { day, today: 0, mon: day.slice(0, 7), month: 0 });
  if (u.day !== day) (u.day = day), (u.today = 0);
  if (u.mon !== day.slice(0, 7)) (u.mon = day.slice(0, 7)), (u.month = 0);
  return u;
}
const COST = { connect: 3000, frame: 100, request: 1300 };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
// Android tells us when the connection is 2G or Data Saver is on: then photos wait for a tap.
const slowNet = () => {
  const c = navigator.connection;
  return !!c && (c.saveData || /(^|-)2g$/.test(c.effectiveType || ""));
};
function count(n) {
  const u = usage();
  u.today += n;
  u.month += n;
  LS.set("usage", u);
  updateStatus();
}
function updateStatus() {
  const el = $("#status");
  if (!el) return;
  // Data use lives in Settings only. The top bar just says when you are not connected.
  // Ultra saver, resting (no connection): tap to check for new messages.
  const rest = S.set.ultra && !S.ws && navigator.onLine;
  el.textContent = S.ready ? "" : rest ? "↻ Refresh" : navigator.onLine ? "Connecting…" : "Offline";
  el.hidden = S.ready;
  el.classList.toggle("tap", rest);
  el.onclick = rest ? () => ((backoff = 1000), connect(), updateStatus()) : null;
}
// Ultra saver: after 90 s with nothing sent or received, close the connection (no keep-alive pings).
// New messages then arrive as notifications; the app reconnects when opened, when one arrives,
// when you send, or when you tap Refresh.
setInterval(() => {
  if (!S.set.ultra || S.ws?.readyState !== 1 || S.pending.length) return;
  if (Date.now() - Math.max(lastRx, lastTx) > 90_000) S.ws.close(1000);
}, 10_000);

// ---------- network ----------
async function api(path, opts = {}) {
  const headers = { "Content-Type": "application/json" };
  if (S.token) headers.Authorization = "Bearer " + S.token;
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), patient(25_000)); // a dead connection never hangs the app
  let r, text;
  try {
    r = await fetch(path, { ...opts, headers, signal: ctl.signal });
    text = await r.text();
  } catch {
    throw new Error("No connection. Try again.");
  } finally {
    clearTimeout(t);
  }
  count(COST.request + text.length + (typeof opts.body === "string" ? opts.body.length : 0));
  let j = {};
  try {
    j = JSON.parse(text);
  } catch {}
  if (r.status === 401 && S.token) logout();
  if (!r.ok) throw Object.assign(new Error(j.e || `Error ${r.status}`), { status: r.status, got: j.got });
  return j;
}

// One upload request. Gives up if nothing moves for 20 s (the signal is gone).
function putPiece(path, body, onp) {
  return new Promise((res, rej) => {
    const x = new XMLHttpRequest();
    let moved = Date.now();
    const watch = setInterval(() => Date.now() - moved > patient(20_000) && x.abort(), 2000);
    const done = (fn, v) => (clearInterval(watch), fn(v));
    x.open("PUT", path);
    x.setRequestHeader("Authorization", "Bearer " + S.token);
    x.setRequestHeader("Content-Type", "application/octet-stream");
    x.upload.onprogress = (e) => ((moved = Date.now()), onp?.(e.loaded));
    x.onprogress = () => (moved = Date.now());
    x.onload = () => {
      count(body.size + COST.request);
      let j = {};
      try {
        j = JSON.parse(x.responseText);
      } catch {}
      if (x.status === 200) done(res, j);
      else done(rej, Object.assign(new Error(j.e || `Upload error ${x.status}`), { status: x.status, got: j.got }));
    };
    x.onerror = x.onabort = () => (count(COST.request), done(rej, new Error("No connection")));
    S.xhr = x;
    x.send(body);
  });
}

// Uploads in pieces. Pieces start small and grow while the signal is good; after a dropout
// the upload continues from the last piece the server has, even after the app was closed.
async function uploadResumable(m, blob, onp) {
  if (!m.up) {
    const r = await api("/api/up/new", { method: "POST", body: JSON.stringify({ type: blob.type || "application/octet-stream", size: blob.size }) });
    m.up = { id: r.id, got: 0 };
    await putMsg(m);
  }
  const up = m.up;
  // Each piece is sized to take about 4 seconds at the speed we're actually getting:
  // ~12–16 KB on 2G (a dropout wastes little), up to 256 KB on good signal (fewer requests).
  const MIN = 12 * 1024, MAX = 256 * 1024;
  let piece = MIN, fails = 0;
  const stopped = () => !S.pending.includes(m.c) && Object.assign(new Error("cancelled"), { cancelled: true });
  while (up.got < blob.size) {
    if (stopped()) throw stopped();
    try {
      const t0 = performance.now(), size = Math.min(piece, blob.size - up.got);
      const r = await putPiece(`/api/up/${up.id}?at=${up.got}`, blob.slice(up.got, up.got + piece), (sent) => onp((up.got + sent) / blob.size));
      up.got = r.got;
      fails = 0;
      const perSec = (size * 1000) / Math.max(250, performance.now() - t0);
      piece = Math.round(Math.min(MAX, Math.max(MIN, Math.min(perSec * 4, piece * 4))) / 1024) * 1024;
      await putMsg(m);
    } catch (e) {
      if (stopped()) throw stopped();
      if (e.status === 409 && e.got != null) {
        up.got = e.got; // the server already has more (or less) than we thought: continue from there
        continue;
      }
      if (e.status === 404) {
        delete m.up; // upload expired on the server: start a new one next time
        await putMsg(m);
      }
      if (e.status && e.status !== 409) throw e;
      piece = MIN;
      if (++fails >= 3) throw e;
      onp(-1);
      await sleep(2000 * 2 ** fails);
    }
  }
  return up.id;
}

// Downloads continue where they stopped (also after the app was closed): partial data is kept on the phone.
const loading = new Map();
function fetchMedia(id, onp) {
  if (loading.has(id)) return loading.get(id);
  const p = (async () => {
    const saved = await getBlob("P" + id);
    let parts = saved ? [saved] : [], got = saved?.size || 0, fails = 0, type = saved?.type || "";
    for (;;) {
      const ctl = new AbortController();
      let stall;
      const arm = () => (clearTimeout(stall), (stall = setTimeout(() => ctl.abort(), patient(20_000))));
      let sinceSave = 0;
      try {
        arm();
        const r = await fetch("/api/m/" + id, { headers: { Authorization: "Bearer " + S.token, ...(got ? { Range: `bytes=${got}-` } : {}) }, signal: ctl.signal });
        count(COST.request);
        if (r.status === 404) throw new Error("expired");
        if (!r.ok) throw new Error("Download failed");
        if (got && r.status !== 206) (parts = []), (got = 0);
        type = r.headers.get("Content-Type") || type;
        const total = got + (+r.headers.get("Content-Length") || 0);
        const rd = r.body.getReader();
        for (;;) {
          arm();
          const { done, value } = await rd.read();
          if (done) break;
          parts.push(value);
          got += value.length;
          sinceSave += value.length;
          count(value.length);
          onp?.(total ? got / total : 0);
          if (sinceSave > 96 * 1024) {
            sinceSave = 0;
            parts = [new Blob(parts, { type })];
            await putBlob("P" + id, parts[0]);
          }
        }
        clearTimeout(stall);
        const b = new Blob(parts, { type });
        await putBlob(id, b);
        await delBlob("P" + id);
        return b;
      } catch (e) {
        clearTimeout(stall);
        if (e.message === "expired") throw e;
        if (got) await putBlob("P" + id, new Blob(parts, { type }));
        if (++fails >= 4) throw new Error("Download failed");
        onp?.(-1);
        await sleep(1500 * 2 ** fails);
      }
    }
  })().finally(() => loading.delete(id));
  loading.set(id, p);
  return p;
}

let backoff = 1000, pingT, retryT, hideT, checkT, openT, lastRx = 0, lastTx = 0;
// The server answers every message and ping within a moment. If nothing comes back for 12 s, the
// connection is dead even though the phone thinks it's open (common when signal drops): replace it.
function expectReply() {
  const sentAt = Date.now();
  clearTimeout(checkT);
  checkT = setTimeout(() => S.ws && lastRx < sentAt && abandon(), patient(12_000));
}
function abandon() {
  const ws = S.ws;
  if (!ws) return;
  ws.onopen = ws.onmessage = ws.onclose = ws.onerror = null;
  try {
    ws.close();
  } catch {}
  clearInterval(pingT);
  clearTimeout(checkT);
  clearTimeout(openT);
  S.ws = null;
  S.ready = false;
  updateStatus();
  backoff = 1000;
  connect();
}
function connect() {
  if (S.ws || !S.token || document.hidden) return;
  clearTimeout(retryT);
  S.dozing = false;
  const proto = location.protocol === "https:" ? "wss" : "ws";
  // The login token goes in the protocol header, not the address (addresses end up in server logs).
  const ws = new WebSocket(`${proto}://${location.host}/ws?a=${S.lastId}${S.set.ultra ? "&q=1" : ""}`, ["wisp", S.token]);
  S.ws = ws;
  S.sent = new Set();
  openT = setTimeout(() => S.ws === ws && ws.readyState !== 1 && ws.close(), patient(20_000)); // never wait forever
  ws.onopen = () => {
    clearTimeout(openT);
    count(COST.connect); // secure connection setup (measured: ~2.4 KB resumed, ~5.7 KB first time)
    backoff = 1000;
    expectReply(); // the server greets us straight away
    // Keep-alive: only when nothing has come in for 50 s (any message or reply already proves the line works).
    // (Ultra saver sends none: the connection simply closes when quiet, see below.)
    pingT = setInterval(() => !S.set.ultra && Date.now() - lastRx > 50_000 && wsSend("p", true), 10_000);
  };
  ws.onmessage = (e) => {
    lastRx = Date.now();
    count(e.data.length + COST.frame);
    if (e.data === "o") return;
    try {
      onData(JSON.parse(e.data));
    } catch (err) {
      console.error(err);
    }
  };
  ws.onclose = (e) => {
    clearInterval(pingT);
    clearTimeout(checkT);
    clearTimeout(openT);
    if (S.ws === ws) S.ws = null;
    S.ready = false;
    updateStatus();
    if (e.code === 4001) return logout();
    // Ultra saver doesn't redial by itself unless something is waiting to be sent.
    if (S.set.ultra) S.dozing = true;
    if (!document.hidden && (!S.set.ultra || S.pending.length)) retryT = setTimeout(connect, backoff);
    backoff = Math.min(backoff * 2, 30_000);
  };
}
function wsSend(o, raw) {
  const s = raw ? o : JSON.stringify(o);
  if (S.ws?.readyState !== 1) return false;
  S.ws.send(s);
  lastTx = Date.now();
  count(s.length + COST.frame);
  expectReply();
  return true;
}

async function onData(d) {
  if (d.a === "h") {
    S.ready = true;
    setFriends(d.fs);
    if (d.rq) setReqs(d.rq, d.rs);
    updateStatus();
    if (d.sm) {
      const server = Object.fromEntries(d.sm);
      for (const [f, i] of d.sm) if (i > (S.seen[f] || 0)) S.seen[f] = i;
      for (const [f, i] of Object.entries(S.seen)) if (i > (server[f] || 0)) wsSend({ a: "k", p: +f, i }); // read while offline
      for (const [f, i] of d.sb || []) S.seenBy[f] = Math.max(S.seenBy[f] || 0, i);
      LS.set("seen", S.seen);
      LS.set("seenBy", S.seenBy);
      refreshStamps();
    }
    S.restoring = !S.lastId; // nothing on this phone yet: this is the old history coming back
    await addMsgs(d.ms, S.restoring);
    if (d.more) wsSend({ a: "y", i: S.lastId });
    else S.restoring = false;
    flush();
  } else if (d.a === "m") await addMsgs([d.m]);
  else if (d.a === "b") {
    await addMsgs(d.ms, S.restoring);
    if (d.more) wsSend({ a: "y", i: S.lastId });
    else S.restoring = false;
  } else if (d.a === "f") setFriends(d.fs);
  else if (d.a === "q") setReqs(d.rq, d.rs);
  else if (d.a === "k") {
    if (d.r === S.me.id) {
      // I read this chat on another phone
      if (d.i > (S.seen[d.f] || 0)) (S.seen[d.f] = d.i), LS.set("seen", S.seen);
      if (S.unread[d.f]) (S.unread[d.f] = 0), LS.set("unread", S.unread), refreshList();
    } else if (d.f === S.me.id) {
      // they read my messages
      S.seenBy[d.r] = Math.max(S.seenBy[d.r] || 0, d.i);
      LS.set("seenBy", S.seenBy);
      if (S.peer === d.r) refreshStamps();
    }
  }
  else if (d.a === "o") setPresence(d.i, d.on, d.t);
  else if (d.a === "r") {
    // Sending too fast: the server asks to wait, then the queued message goes again.
    if (d.c) S.sent.delete(d.c);
    clearTimeout(retryT2);
    retryT2 = setTimeout(flush, Math.min(d.w || 5000, 60_000));
  }
}

function setFriends(fs) {
  const next = Object.fromEntries((fs || []).map(([id, n, on, seen]) => [id, { n, on, seen }]));
  const changed = JSON.stringify(next) !== JSON.stringify(S.friends);
  for (const id of Object.keys(next)) if (!S.friends[id] && S.rs.some(([r]) => r === +id)) toast(`${next[id].n} accepted your request`);
  S.friends = next;
  LS.set("friends", next);
  if (changed) refreshList();
}

function setReqs(rq = [], rs = []) {
  const changed = JSON.stringify([rq, rs]) !== JSON.stringify([S.rq, S.rs]);
  S.rq = rq;
  S.rs = rs;
  LS.set("rq", rq);
  LS.set("rs", rs);
  if (changed) refreshList();
}
async function answerReq(id, n, ok, row) {
  const btns = row.querySelectorAll("button");
  btns.forEach((b) => (b.disabled = true));
  try {
    await api("/api/friend/answer", { method: "POST", body: JSON.stringify({ id, ok }) });
    if (ok && !S.friends[id]) (S.friends[id] = { n, on: 0, seen: 0 }), LS.set("friends", S.friends);
    setReqs(S.rq.filter(([r]) => r !== id), S.rs);
    refreshList();
    if (ok) toast(`You and ${n} are now friends`);
  } catch (e) {
    toast(offline(e) ? "No connection. Try again." : e.message);
    btns.forEach((b) => (b.disabled = false));
  }
}
async function cancelReq(id, n, btn) {
  btn.disabled = true;
  try {
    await api("/api/friend/cancel", { method: "POST", body: JSON.stringify({ id }) });
    setReqs(S.rq, S.rs.filter(([r]) => r !== id));
    toast(`Request to ${n} cancelled`);
  } catch (e) {
    toast(offline(e) ? "No connection. Try again." : e.message);
    btn.disabled = false;
  }
}
const initial = (n) => h("span", { class: "av" }, n[0].toUpperCase());

function setPresence(id, on, t) {
  const f = S.friends[id];
  if (!f) return;
  f.on = on ? 1 : 0;
  if (t) f.seen = t;
  LS.set("friends", S.friends);
  for (const el of document.querySelectorAll(`[data-av="${id}"]`)) el.classList.toggle("on", !!on && !S.set.ultra);
  if (S.peer === id) presenceText($("#pst"), f);
  onlineCount();
}
function onlineCount() {
  const el = $("#onl");
  if (!el) return;
  const n = S.set.ultra ? 0 : Object.values(S.friends).filter((f) => f.on).length;
  el.textContent = n ? `● ${n} online` : "";
}
// "Seen 2 min ago" ages on screen without any network use.
setInterval(() => {
  if (S.peer != null && !document.hidden) presenceText($("#pst"), S.friends[S.peer] || {});
}, 30_000);
function presenceText(el, f) {
  if (!el) return;
  el.textContent = S.set.ultra ? "" : f.on ? "Online" : f.seen ? `Seen ${ago(f.seen)}` : "";
  el.className = f.on ? "pst mono on" : "pst mono"; // styled by class: the id is removed while the screen slides away
}

// restore = history downloaded after logging in again: it's old, so none of it counts as unread.
async function addMsgs(list, restore = false) {
  if (!list?.length) return;
  for (const m of list) {
    m.p = m.f === S.me.id ? m.o : m.f;
    const old = await getMsg(m.c);
    await putMsg(m);
    if (old?.s) dropPending(m.c);
    if (m.i > S.lastId) S.lastId = m.i;
    if (!old) {
      // A reply from me means I've seen everything before it in that chat.
      if (m.f === S.me.id) S.unread[m.p] = 0;
      else if (restore ? m.i > (S.seen[m.p] ?? Infinity) : S.peer !== m.p || document.hidden) S.unread[m.p] = (S.unread[m.p] || 0) + 1;
      if (m.f !== S.me.id && S.peer === m.p && !document.hidden) markRead(m.p, m.i); // arrived while reading
      if (!S.last[m.p] || S.last[m.p].t <= m.t) S.last[m.p] = { t: m.t, b: preview(m), f: m.f };
    }
    if (S.peer === m.p) renderMsg(m);
  }
  LS.set("lastId", S.lastId);
  LS.set("unread", S.unread);
  LS.set("last", S.last);
  refreshList();
}

// "Read up to here", sent once per moment (a burst of messages = one tiny update).
const readOut = {};
let readT;
function markRead(pid, id) {
  if (!(id > (S.seen[pid] || 0))) return;
  S.seen[pid] = id;
  LS.set("seen", S.seen);
  readOut[pid] = id;
  clearTimeout(readT);
  readT = setTimeout(() => {
    for (const [p, i] of Object.entries(readOut)) if (wsSend({ a: "k", p: +p, i })) delete readOut[p];
    // (not sent while offline or resting: the next sync sends it)
  }, 1200);
}
const theirLast = (ms, pid) => ms.reduce((x, m) => (m.f === pid && m.i > x ? m.i : x), 0);
// "Seen" under the last of my messages the other person has read (just one, like Snapchat's "Opened").
function refreshStamps() {
  const list = $("#msgs");
  if (!list || S.peer == null) return;
  const upto = S.seenBy[S.peer] || 0;
  let last = null;
  for (const el of list.querySelectorAll(".msg.me")) {
    el.classList.remove("seen");
    el.querySelector(".seen-t")?.remove();
    if (+el.dataset.i && +el.dataset.i <= upto) last = el;
  }
  if (last) last.classList.add("seen"), last.querySelector(".stamp")?.append(h("span", { class: "seen-t" }, " · Seen"));
}

function dropPending(c) {
  S.pending = S.pending.filter((x) => x !== c);
  LS.set("pending", S.pending);
}

// Sends queued messages (uploading media first). Safe to call any time.
let flushing = false, again = false, retryIn = 3000, retryT2;
async function flush() {
  if (flushing) return void (again = true);
  flushing = true;
  try {
    for (const c of [...S.pending]) {
      if (!S.ready || S.ws?.readyState !== 1) {
        connect(); // Ultra saver may be resting: wake up to send
        break;
      }
      if (S.sent.has(c)) continue;
      const m = await getMsg(c);
      if (!m || !m.s) {
        dropPending(c);
        continue;
      }
      if (m.k !== "t" && !m.m) {
        const blob = await getBlob("L" + c);
        if (!blob) {
          dropPending(c);
          continue;
        }
        m.m = await uploadResumable(m, blob, (p) => upProgress(c, p));
        delete m.up;
        await putBlob(m.m, blob);
        await putMsg(m);
        await delBlob("L" + c);
      }
      if (!wsSend({ a: "s", c, o: m.o, k: m.k, b: m.b, m: m.m, h: m.h, x: m.x })) {
        connect();
        break;
      }
      S.sent.add(c);
    }
    retryIn = 3000;
  } catch (e) {
    if (e.cancelled) return void (again = true);
    // Lost signal is normal on a bad network: wait and try again quietly (the bubble says "Waiting for signal").
    if (e.status && e.status < 500) toast(e.message);
    clearTimeout(retryT2);
    retryT2 = setTimeout(flush, retryIn);
    retryIn = Math.min(retryIn * 2, 60_000);
  } finally {
    flushing = false;
    if (again) (again = false), flush();
  }
}

async function queue(fields, blob, p = S.peer) {
  if (p == null) return;
  const c = `${S.me.id}.${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
  const m = { c, f: S.me.id, o: p, p, t: Date.now(), s: "q", ...fields };
  if (blob) await putBlob("L" + c, blob);
  await putMsg(m);
  S.pending.push(c);
  LS.set("pending", S.pending);
  S.last[p] = { t: m.t, b: preview(m), f: m.f };
  LS.set("last", S.last);
  S.peer === p ? renderMsg(m) : refreshList();
  flush();
}

// ---------- screens ----------
// Only transform and opacity are animated, so the phone's GPU does all the work.
const calm = matchMedia("(prefers-reduced-motion:reduce)");
let moving = Promise.resolve(); // settles when the current screen change has finished
function glide(el, frames, ms) {
  if (calm.matches) return Promise.resolve();
  return el.animate(frames, { duration: ms, easing: "cubic-bezier(.32,.72,0,1)", fill: "both" }).finished.catch(() => {});
}
function screen(anim, ...kids) {
  const s = h("div", { class: "screen" }, ...kids);
  app.querySelectorAll(".leaving").forEach((e) => e.remove());
  const old = app.querySelector(".screen");
  if (anim === "fade" || !anim || !old || calm.matches) {
    app.replaceChildren(s);
    if (anim === "fade") moving = glide(s, [{ opacity: 0 }, { opacity: 1 }], 360);
    return s;
  }
  // The old screen stays underneath while the new one slides over it (or the other way round).
  old.classList.add("leaving");
  old.removeAttribute("id");
  old.querySelectorAll("[id]").forEach((e) => e.removeAttribute("id"));
  const here = { transform: "none", opacity: 1 }, behind = { transform: "translateX(-22%)", opacity: 0.55 };
  const right = { transform: "translateX(100%)", opacity: 1 };
  const push = anim === "push";
  push ? app.append(s) : app.prepend(s);
  const ms = push ? 380 : 320; // going back is a touch quicker, like iOS
  const opts = { duration: ms, easing: "cubic-bezier(.32,.72,0,1)", fill: "both" };
  const a = s.animate([push ? right : behind, here], opts);
  const b = old.animate([here, push ? behind : right], opts);
  stopPlayer();
  moving = Promise.all([a.finished, b.finished].map((p) => p.catch(() => {}))).then(() => {
    old.remove();
    // If another screen change started meanwhile, this screen is already sliding away: leave that alone.
    if (!s.classList.contains("leaving")) a.cancel();
  });
  return s;
}

function boot() {
  if (!S.token || !S.me) return showLogin();
  const m = location.hash.match(/^#c(\d+)$/);
  history.replaceState(null, "", location.pathname);
  showList("fade");
  if (m) openChat(+m[1]);
  connect();
}

// Error: one line of red text under the field, and the field gets a red underline.
function showErr(box, title, hint, field) {
  box.replaceChildren();
  void box.offsetWidth; // replay the entrance each time
  box.textContent = title;
  document.querySelectorAll(".field.bad").forEach((x) => x.classList.remove("bad"));
  if (field) void field.offsetWidth, field.classList.add("bad");
}
function clearErr(box) {
  box.replaceChildren();
  document.querySelectorAll(".field.bad").forEach((x) => x.classList.remove("bad"));
}
const offline = (e) => !e.status && /connection|fetch/i.test(e.message);

function showLogin() {
  S.peer = null;
  let create = false;
  // No placeholders: a faint "••••" placeholder looked like a password was still typed.
  const name = h("input", { id: "f-user", autocomplete: "username", autocapitalize: "none", autocorrect: "off", spellcheck: "false", maxlength: 20, enterkeyhint: "next" });
  const pass = h("input", { id: "f-pass", type: "password", autocomplete: "current-password", enterkeyhint: "go" });
  const eye = h("button", { class: "reveal mono", type: "button", "aria-label": "Show password" }, "Show");
  eye.onclick = () => {
    const show = pass.type === "password";
    pass.type = show ? "text" : "password";
    eye.textContent = show ? "Hide" : "Show";
    eye.setAttribute("aria-label", show ? "Hide password" : "Show password");
    pass.focus();
  };
  const hintP = h("span", { class: "hint-txt mono" });
  const label = h("span", {}, "Log in");
  const btn = h("button", { class: "btn" }, label, ico(I.arrow, 2));
  const msg = h("p", { class: "err", role: "alert" });
  const swap = h("button", { class: "link" });
  const setMode = () => {
    label.textContent = create ? "Create account" : "Log in";
    swap.replaceChildren(create ? "Have an account? " : "New here? ", h("b", {}, create ? "Log in" : "Create an account"));
    pass.autocomplete = create ? "new-password" : "current-password";
    hintP.textContent = create ? "At least 6 characters" : "";
    clearErr(msg);
  };
  swap.onclick = () => ((create = !create), setMode());
  setMode();
  for (const i of [name, pass]) i.addEventListener("input", () => clearErr(msg));
  const nameF = h("div", { class: "field" }, h("label", { class: "mono", for: "f-user" }, "Username"), name);
  const passF = h("div", { class: "field" }, h("label", { class: "mono", for: "f-pass" }, "Password", hintP), h("div", { class: "pw" }, pass, eye));
  btn.onclick = async () => {
    if (!name.value.trim()) return showErr(msg, "Enter your username", null, nameF);
    if (!pass.value) return showErr(msg, "Enter your password", null, passF);
    btn.disabled = true;
    label.textContent = create ? "Creating…" : "Logging in…";
    clearErr(msg);
    try {
      const r = await api("/api/auth", { method: "POST", body: JSON.stringify({ name: name.value, pass: pass.value, create }) });
      S.token = r.token;
      S.me = { id: r.id, name: r.name };
      LS.set("token", r.token);
      LS.set("me", S.me);
      boot();
    } catch (e) {
      const who = "@" + name.value.trim().replace(/^@/, "");
      if (offline(e)) showErr(msg, "No connection", "Check your signal and try again.");
      else if (e.status === 404) showErr(msg, `No account called ${who}`, "Check the spelling, or create an account below.", nameF);
      else if (e.status === 403) showErr(msg, "Wrong password", "Passwords are case-sensitive. Tap Show to check it.", passF);
      else if (e.status === 409) showErr(msg, `${who} is taken`, "Try a different username.", nameF);
      else if (/Password/.test(e.message)) showErr(msg, "Password too short", "Use at least 6 characters.", passF);
      else if (/Username/.test(e.message)) showErr(msg, "That username won't work", "Use 3–20 letters, numbers, _ or .", nameF);
      else if (e.status === 429) showErr(msg, e.message, "", e.message.includes("password") ? passF : null);
      else showErr(msg, "Couldn't log in", e.message);
      btn.disabled = false;
      label.textContent = create ? "Create account" : "Log in";
    }
  };
  // Only react to Enter. (Returning false from onkeydown would block every other key, including Backspace.)
  onEnter(name, () => pass.focus());
  onEnter(pass, () => btn.click());
  const line = (d, ...kids) => h("span", { class: "line" }, h("span", { style: `--d:${d}ms` }, ...kids));
  screen("fade",
    h("div", { class: "login" }, h("div", { class: "lin" },
      h("div", { class: "glow-wrap" }, h("div", { class: "glow" })),
      h("div", { class: "top" }, brand(), h("span", { class: "mono" }, "Low-data messenger")),
      h("div", { class: "gap" }),
      h("div", { class: "fold" }, h("div", { class: "hero" },
        h("h1", {}, line(80, "Say more,"), line(200, h("span", { class: "serif" }, "with less."))),
        h("p", { class: "rise", style: "--d:420ms" }, "Texts, photos and videos that barely touch your data plan."))),
      h("div", { class: "form rise", style: "--d:520ms" },
        nameF,
        passF,
        msg,
        btn, swap),
      h("div", { class: "fold" }, h("div", { class: "foot mono rise", style: "--d:640ms" }, h("span", {}, "App ≈ 26 KB once"), h("span", {}, "Photo ≈ 40 KB"), h("span", {}, "Text ≈ 0.3 KB"))))));
  typingMode($(".login"), [name, pass]);
  // Tapping these while typing keeps the field focused, so the keyboard stays up (switch modes and keep typing).
  for (const b of [swap, eye, btn]) b.addEventListener("mousedown", (e) => e.preventDefault());
}

let listTop = 0, listDue = false;
function showList(anim) {
  S.peer = null;
  near?.disconnect();
  near = null;
  revokeAll();
  const main = h("main", { id: "lm" }, listBody(anim === "fade"));
  const nav = h("div", { class: "nav" },
    brand(),
    h("span", { class: "sp" }),
    h("span", { id: "status", class: "status mono" }),
    h("button", { class: "nb", "aria-label": "Add friend", onclick: addFriendSheet }, ico(I.addUser, 1.7)),
    h("button", { class: "nb", "aria-label": "Settings", onclick: showSettings }, ico(I.gear, 1.7)));
  main.onscroll = () => nav.classList.toggle("solid", main.scrollTop > 24);
  screen(anim, nav, main);
  main.scrollTop = listTop; // come back to where you were
  updateStatus();
}

// New messages or friends: update the list where it is. Never interrupts a screen change or moves the scroll.
function refreshList() {
  if (listDue) return;
  listDue = true;
  // Wait for a screen change to finish, but never longer than 0.6 s (e.g. if the app was put away mid-slide).
  Promise.race([moving, sleep(600)]).then(() => {
    listDue = false;
    const main = $("#lm");
    if (S.peer != null || !main) return;
    const top = main.scrollTop;
    main.replaceChildren(...listBody(false));
    main.scrollTop = top;
  });
}

function listBody(stagger) {
  const fr = Object.entries(S.friends)
    .map(([id, f]) => ({ id: +id, ...f }))
    .sort((a, b) => (S.last[b.id]?.t || 0) - (S.last[a.id]?.t || 0) || a.n.localeCompare(b.n));
  const online = S.set.ultra ? 0 : fr.filter((f) => f.on).length;
  const out = [
    h("div", { class: "head" },
      h("h1", { class: stagger ? "rise" : "" }, "Chats", fr.length ? h("sup", {}, String(fr.length).padStart(2, "0")) : ""),
      h("span", { id: "onl", class: "mono", style: "color:var(--signal);padding-bottom:6px" }, online ? `● ${online} online` : ""))];

  if (/Android/i.test(navigator.userAgent) && "PushManager" in window && window.Notification?.permission === "default" && !LS.get("hintNo") && fr.length) {
    const hint = h("div", { class: "hint" },
      h("span", {}, "Get a notice when a message arrives?"),
      h("button", { onclick: () => (LS.set("hintNo", 1), hint.remove()) }, "Later"),
      h("button", { class: "go", onclick: async () => (hint.remove(), await enablePush()) }, "Turn on"));
    out.push(hint);
  }
  // Friend requests to me: accept or decline right here.
  if (S.rq.length) {
    out.push(h("div", { class: "lsec mono" }, "Requests"));
    const box = h("div", { class: "list" });
    for (const [id, n] of S.rq) {
      const row = h("div", { class: `row req${stagger ? " rise" : ""}` });
      row.append(
        initial(n),
        h("div", { class: "t" }, h("div", { class: "n" }, h("span", {}, n)), h("div", { class: "p" }, h("span", {}, "Wants to be friends"))),
        h("button", { class: "dec", "aria-label": `Decline ${n}`, onclick: () => answerReq(id, n, false, row) }, ico(I.x, 1.8)),
        h("button", { class: "acc", onclick: () => answerReq(id, n, true, row) }, "Accept"));
      box.append(row);
    }
    out.push(box);
  }
  if (!fr.length && !S.rq.length) {
    out.push(h("div", { class: `empty${stagger ? " rise" : ""}`, style: "--d:120ms" },
      h("h2", {}, "Quiet in here."),
      h("p", {}, `Add a friend by their username to start. Yours is @${S.me.name}.`),
      h("button", { class: "btn", onclick: addFriendSheet }, h("span", {}, "Add a friend"), ico(I.arrow))));
  }
  const list = h("div", { class: "list" });
  fr.forEach((f, i) => {
    const l = S.last[f.id], u = S.unread[f.id];
    const cam = h("button", { class: "cam", "aria-label": `Send a photo or video to ${f.n}` }, ico(I.camera, 1.7));
    cam.onclick = (e) => (e.stopPropagation(), openCamera(f.id));
    const row = h("div", { class: `row${u ? " unread" : ""}${stagger ? " rise" : ""}`, style: stagger ? `--d:${80 + i * 45}ms` : null, role: "button", tabindex: 0, onclick: () => (grabKeyboard(), openChat(f.id, true, "push", true)) },
      avatar(f.id),
      h("div", { class: "t" },
        h("div", { class: "n" }, h("span", {}, f.n), l ? h("time", { class: "mono" }, fmtShort(l.t)) : ""),
        h("div", { class: "p" },
          h("span", {}, l ? [l.f === S.me.id ? h("em", {}, "You: ") : "", l.b] : h("em", {}, "Say hi")),
          u ? h("b", { class: "badge" }, u) : "")),
      cam);
    onEnter(row, () => openChat(f.id));
    list.append(row);
  });
  out.push(list);
  // Requests I sent, until they answer.
  if (S.rs.length) {
    out.push(h("div", { class: "lsec mono" }, "Sent"));
    const box = h("div", { class: "list" });
    for (const [id, n] of S.rs) {
      const btn = h("button", { class: "cancel" }, "Cancel");
      btn.onclick = () => cancelReq(id, n, btn);
      box.append(h("div", { class: "row req sent" }, initial(n),
        h("div", { class: "t" }, h("div", { class: "n" }, h("span", {}, n)), h("div", { class: "p" }, h("span", {}, "Waiting for them to accept"))),
        btn));
    }
    out.push(box);
  }
  return out;
}

let late = []; // messages that arrive while a chat is still opening
async function openChat(pid, push = true, anim = "push", kb = false) {
  const f = S.friends[pid];
  if (!f || (push && S.peer === pid)) return;
  if (push) history.pushState({ c: pid }, "", "#c" + pid);
  listTop = $("#lm")?.scrollTop ?? listTop;
  S.peer = pid;
  late = [];
  const ms = (await chatMsgs(pid)).sort(order);
  if (S.peer !== pid) return;
  revokeAll();
  const unreadN = S.unread[pid] || 0;
  if (S.unread[pid]) (S.unread[pid] = 0), LS.set("unread", S.unread);

  const list = h("main", { class: "msgs", id: "msgs", "data-p": pid });
  watchNear(list);
  const ta = h("textarea", { rows: 1, placeholder: `Message ${f.n}`, "aria-label": "Message" });
  const sendBtn = h("button", { class: "sendb", "aria-label": "Send", disabled: true }, ico(I.up, 2.4));
  const bar = h("div", { class: "composer" },
    h("button", { class: "cam", "aria-label": "Send photo or video", onclick: () => openCamera(pid) }, ico(I.camera, 1.7)),
    h("div", { class: "inp" }, ta),
    sendBtn);
  const fit = () => {
    ta.style.height = "auto";
    ta.style.height = Math.min(ta.scrollHeight, 110) + "px"; // up to 5 lines, then it scrolls (no visible scrollbar)
  };
  const sync = () => {
    sendBtn.disabled = !ta.value.trim();
    bar.classList.toggle("ready", !sendBtn.disabled); // field pulls in, send button slides out from behind it
    fit();
  };
  // Re-measure when the box gets narrower/wider (e.g. the send button appearing), so text never hides.
  if (window.ResizeObserver) {
    let w = 0;
    new ResizeObserver(([e]) => {
      if (Math.round(e.contentRect.width) !== w) (w = Math.round(e.contentRect.width)), fit();
    }).observe(ta);
  }
  const send = () => {
    const b = ta.value.trim();
    if (!b) return;
    ta.value = "";
    sync();
    queue({ k: "t", b });
    ta.focus();
  };
  ta.oninput = sync;
  ta.onkeydown = (e) => {
    if (e.key === "Enter" && !e.shiftKey && matchMedia("(pointer:fine)").matches) e.preventDefault(), send();
  };
  sendBtn.onclick = send;
  const st = h("small", { id: "pst" });
  presenceText(st, f);
  const nav = h("div", { class: "nav chat-nav" },
    h("button", { class: "nb", "aria-label": "Back", onclick: goBack }, ico(I.back, 2)),
    h("div", { class: "who" }, h("b", {}, f.n), st));
  list.onscroll = () => nav.classList.toggle("solid", list.scrollTop > 8);
  let pinned = true; // at the newest message?
  list.addEventListener("scroll", () => (pinned = list.scrollHeight - list.scrollTop - list.clientHeight < 60), { passive: true });
  // Older messages: slide up past the top to see them (or pull down when there's nothing to scroll yet).
  let lastTop = 0, busy = false, ty = null;
  const more = () => {
    if (busy || !list._more) return;
    busy = true;
    list._more();
    setTimeout(() => (busy = false), 250);
  };
  list.addEventListener("scroll", () => {
    const t = list.scrollTop;
    if (t < lastTop && t < 2500) more(); // only when you scroll up, and far ahead of the top (nothing pops in)
    lastTop = t;
  }, { passive: true });
  list.addEventListener("touchstart", (e) => (ty = list.scrollTop <= 0 ? e.touches[0].clientY : null), { passive: true });
  list.addEventListener("touchmove", (e) => ty != null && e.touches[0].clientY - ty > 40 && ((ty = null), more()), { passive: true });
  list.addEventListener("wheel", (e) => e.deltaY < 0 && list.scrollTop <= 0 && more(), { passive: true });
  // Keyboard going down: everything on screen stays exactly where it is (the freed space becomes empty
  // room at the bottom), and only the message bar slides down. Keyboard coming up: it takes that room back
  // first, so again nothing moves; the bar slides up.
  let barTop = null, lastH = null, keepTop = 0;
  list.addEventListener("scroll", () => (keepTop = list.scrollTop), { passive: true });
  if (window.ResizeObserver)
    new ResizeObserver(() => {
      const H = list.clientHeight, grow = lastH == null ? 0 : H - lastH, tail = list._tail;
      lastH = H;
      if (grow > 0 && tail?.isConnected) (tail.style.height = tail.offsetHeight + grow + "px"), (list.scrollTop = keepTop);
      else if (grow < 0) {
        if (tail?.isConnected) tail.style.height = Math.max(0, tail.offsetHeight + grow) + "px";
        if (pinned) list._fit?.(), (list.scrollTop = list.scrollHeight);
      } else if (pinned) list._fit?.(), (list.scrollTop = list.scrollHeight);
      if (!bar.isConnected) return;
      // Where the bar sits in the layout (offsetTop ignores any glide in progress).
      const top = bar.offsetTop, d = barTop == null ? 0 : barTop - top;
      barTop = top;
      if (!d || calm.matches) return;
      const run = bar.getAnimations().filter((x) => x.id === "kb");
      if (Math.abs(d) <= 40 && !run.length) return; // the message box growing a line: no glide
      // The keyboard often moves in a few quick steps: carry on from where the bar is on screen right now.
      const now = run.length ? new DOMMatrix(getComputedStyle(bar).transform).m42 : 0;
      run.forEach((x) => x.cancel());
      if (Math.abs(d + now) >= 1)
        bar.animate([{ transform: `translateY(${d + now}px)` }, { transform: "none" }], { duration: 300, easing: "cubic-bezier(.2,.8,.2,1)" }).id = "kb";
    }).observe(list);
  // Snapchat-style: open on what's new only: their messages I haven't read, and mine they haven't read
  // (plus anything still sending). Everything else appears when you slide up.
  const theirs = ms.filter((m) => m.f === pid);
  const readTheirs = S.seen[pid] ?? (unreadN ? theirs[theirs.length - unreadN - 1]?.i || 0 : theirLast(ms, pid));
  const readMine = S.seenBy[pid] ?? Infinity; // not known yet: treat as read
  const fresh = ms.filter((m) => (m.f === S.me.id ? m.s || !m.i || m.i > readMine : m.i > readTheirs));
  renderAll(list, fresh, SHOW, ms);
  markRead(pid, theirLast(ms, pid));
  screen(anim,
    nav,
    list,
    bar);
  // Snapchat-style: the chat opens already laid out for the keyboard (its height is remembered from the
  // last time), so when the keyboard arrives during the slide, nothing moves. Android only.
  const scr = bar.parentElement, vh = () => window.visualViewport?.height || window.innerHeight;
  const kbH = kb && !IOS ? LS.get("kbH", 0) : 0;
  let padded = false;
  const unpad = () => padded && ((padded = false), (scr.style.paddingBottom = ""));
  if (kbH > 150 && vh() > fullH - 60) (scr.style.paddingBottom = kbH + "px"), (padded = true);
  const onKb = () => {
    if (!bar.isConnected) return removeEventListener("resize", onKb);
    const open = fullH - vh();
    if (open > 150) LS.set("kbH", Math.round(open)), unpad(); // the keyboard is here: it takes the space over
  };
  addEventListener("resize", onKb);
  setTimeout(unpad, 1500); // no keyboard came (e.g. a hardware keyboard): give the space back
  refreshStamps();
  list._fit?.(); // what's read sits just above the screen
  list.scrollTop = list.scrollHeight;
  late.splice(0).forEach(renderMsg);
  if (kb) ta.focus({ preventScroll: true }); // keyboard up straight away, like Snapchat
}

// iPhone only opens the keyboard for a field focused during the tap itself. So the tap focuses a tiny
// stand-in field, and the message field takes over (keyboard stays up) once the chat is on screen.
function grabKeyboard() {
  if (!IOS) return;
  const p = h("input", { class: "kb-proxy", type: "text", tabindex: -1, "aria-hidden": "true", autocomplete: "off" });
  document.body.append(p);
  p.focus({ preventScroll: true });
  setTimeout(() => p.remove(), 1500);
}

function chatEmpty() {
  const f = S.friends[S.peer] || { n: "" };
  return h("div", { class: "chat-empty" },
    h("h2", {}, "Say hi to ", h("span", {}, f.n), "."),
    h("p", { class: "mono" }, "Text ≈ 0.3 KB · Photo ≈ 40 KB"));
}

// Draws a chat. With `all` (Snapchat-style) the screen shows only what's new (ms); everything already read
// is drawn just above the top edge, so scrolling up simply brings it into view, one message after another.
// Very long chats: older messages are added far ahead of where you are (list._more), so nothing ever pops in.
const AHEAD = 150, BATCH = 100;
function renderAll(list, ms, n, all) {
  const src = all || ms;
  list.replaceChildren();
  list._more = list._fit = null;
  const tail = (list._tail = h("div", { class: "tail", "aria-hidden": "true" }));
  if (!src.length) return list.append(chatEmpty(), tail);
  const newFrom = all ? (ms.length ? src.indexOf(ms[0]) : src.length) : Math.max(0, src.length - n);
  let start = Math.max(0, newFrom - AHEAD);
  const add = (from, to, into) => {
    let d = "";
    for (const m of src.slice(from, to)) {
      if (dayKey(m.t) !== d) into.append(dayEl(m.t)), (d = dayKey(m.t));
      into.append(bubble(m));
    }
    return d;
  };
  add(start, newFrom, list);
  // Empty space between what's read and what's new, sized so the read part sits just above the screen.
  const gap = h("div", { class: "seen-gap", "aria-hidden": "true" });
  if (all && newFrom > 0) list.append(gap);
  add(newFrom, src.length, list);
  list.append(tail);
  regroup(list);
  list._fit = () => {
    if (!gap.isConnected) return;
    const top = gap.getBoundingClientRect().top - list.getBoundingClientRect().top + list.scrollTop;
    const below = list.scrollHeight - gap.offsetHeight - top;
    gap.style.height = Math.max(0, list.clientHeight - below) + "px";
  };
  const older = () => {
    const from = Math.max(0, start - BATCH), fromEnd = list.scrollHeight - list.scrollTop;
    const frag = document.createDocumentFragment(), d = add(from, start, frag);
    const first = list.firstElementChild; // same day continues: one label for it, at the top
    if (first?.classList.contains("day") && first.dataset.day === d) first.remove();
    list.prepend(frag);
    regroup(list);
    refreshStamps();
    // The browser normally keeps your place by itself (and a fling keeps going); if not, put it back.
    if (Math.abs(list.scrollHeight - list.scrollTop - fromEnd) > 2) list.scrollTop = list.scrollHeight - fromEnd;
    start = from;
    list._more = start > 0 ? older : null;
  };
  list._more = start > 0 ? older : null;
}

const dayEl = (t) => h("div", { class: "day mono", "data-day": dayKey(t) }, h("span", {}, dayLabel(t)));

// Messages from the same person within 3 minutes stack together; only the last one shows the time.
function regroup(list) {
  const rows = [...list.querySelectorAll(".msg")];
  rows.forEach((el, i) => {
    const prev = rows[i - 1], next = rows[i + 1];
    const joins = (a, b) => a && b && a.dataset.f === b.dataset.f && Math.abs(b.dataset.t - a.dataset.t) < 180_000 && a.nextElementSibling === b;
    el.classList.toggle("cont", !!joins(prev, el));
    el.classList.toggle("end", !joins(el, next));
  });
}

function renderMsg(m) {
  const list = $("#msgs");
  if (S.peer !== m.p) return;
  if (list?.dataset.p !== String(m.p)) return void late.push(m);
  const el = document.getElementById("m-" + m.c);
  if (el) {
    // Already on screen (our own message being confirmed): update its status line.
    el.classList.toggle("pending", !!m.s);
    if (m.i) el.dataset.i = m.i;
    el.querySelector(".stamp").replaceWith(stampEl(m));
    refreshStamps();
    if (!m.s) el.querySelector(".pill.up")?.remove(); // upload badge
    return;
  }
  list.querySelector(".chat-empty")?.remove();
  const near = list.scrollHeight - list.scrollTop - list.clientHeight < 150;
  const b = bubble(m);
  b.classList.add("new");
  const firstPending = m.s ? null : list.querySelector(".msg.pending");
  const before = firstPending || (list._tail?.isConnected ? list._tail : null);
  const h0 = list.scrollHeight;
  const lastDay = [...list.querySelectorAll(".day")].pop();
  if (!lastDay || lastDay.dataset.day !== dayKey(m.t)) list.insertBefore(dayEl(m.t), before);
  list.insertBefore(b, before);
  regroup(list);
  const t = list._tail;
  if (t?.isConnected && t.offsetHeight) t.style.height = Math.max(0, t.offsetHeight - (list.scrollHeight - h0)) + "px";
  if (near || m.f === S.me.id) list.scrollTo({ top: list.scrollHeight, behavior: "smooth" });
}

const stampEl = (m) => h("div", { class: "stamp mono" }, clock(m.t), m.f === S.me.id && m.s ? " · Sending" : "");

function bubble(m) {
  const mine = m.f === S.me.id;
  return h("div", { class: `msg ${mine ? "me" : "them"}${m.s ? " pending" : ""}`, id: "m-" + m.c, "data-f": m.f, "data-t": m.t, "data-i": m.i || "" },
    h("div", { class: `b${m.k !== "t" ? " media-b" : ""}` }, m.k === "t" ? m.b : mediaEl(m)),
    stampEl(m));
}

// Photos keep their prepared copy between chats (up to 80), so reopening a chat doesn't decode them again.
const mediaUrls = new Map();
function mediaUrl(key, blob) {
  let u = mediaUrls.get(key);
  if (u) {
    mediaUrls.delete(key);
    mediaUrls.set(key, u); // most recently used goes to the back
    return u;
  }
  u = URL.createObjectURL(blob);
  mediaUrls.set(key, u);
  if (mediaUrls.size > 80) {
    const [k, old] = mediaUrls.entries().next().value;
    mediaUrls.delete(k);
    URL.revokeObjectURL(old);
  }
  return u;
}

// Only one video player exists at a time, and only after you tap play.
// (Android has few video decoders; starting one per video made reopening chats slower and slower.)
let player = null;
function stopPlayer() {
  if (!player) return;
  const { v, restore } = player;
  player = null;
  v.pause();
  v.removeAttribute("src");
  v.load(); // hands the decoder back to the phone right away
  restore();
}
function playVideo(box, src, still) {
  stopPlayer();
  const before = [...box.childNodes];
  const v = h("video", { src, poster: still || null, controls: true, autoplay: true, playsinline: true, "webkit-playsinline": true });
  const done = h("button", { class: "save-mini close-mini", "aria-label": "Stop video", onclick: (e) => (e.stopPropagation(), stopPlayer()) }, ico(I.x, 2));
  box.replaceChildren(v, done);
  player = { v, restore: () => box.isConnected && box.replaceChildren(...before) };
  v.play().catch(() => {});
}

// A still picture for a video (made once, kept on the phone, never sent anywhere).
let stillQ = Promise.resolve();
function stillOf(key, src) {
  const job = stillQ.then(async () => {
    const saved = await getBlob("V" + key);
    if (saved) return saved;
    const v = h("video", { src, muted: true, playsinline: true, "webkit-playsinline": true, preload: "auto" });
    v.muted = true;
    try {
      await waitFor(v, "loadeddata", 8000);
      const { w, h: hh } = fit(v.videoWidth, v.videoHeight, 360);
      const c = canvas(w, hh);
      c.getContext("2d").drawImage(v, 0, 0, w, hh);
      const b = await toBlob(c, "image/jpeg", 0.7);
      if (b) await putBlob("V" + key, b);
      return b;
    } catch {
      return null;
    } finally {
      v.removeAttribute("src");
      v.load();
    }
  });
  stillQ = job.catch(() => {});
  return job;
}

// Media loads only when it comes near the screen (also saves data: photos you never scroll to aren't downloaded).
let near = null;
function whenNear(box, load) {
  if (!near) return load();
  box._load = load;
  near.observe(box);
}
function watchNear(list) {
  near?.disconnect();
  near = window.IntersectionObserver
    ? new IntersectionObserver((es) => es.forEach((e) => e.isIntersecting && (near.unobserve(e.target), e.target._load?.())), { root: list, rootMargin: "250px 0px" })
    : null;
}

function mediaEl(m) {
  const x = m.x || {};
  const w = x.w || 4, hh = x.h || 3;
  const box = h("div", { class: "media", style: `width:${Math.round(Math.min(250, (310 * w) / hh))}px;aspect-ratio:${w}/${hh}` });
  const saveBtn = (blob) => h("button", { class: "save-mini", "aria-label": "Save video to phone", onclick: (e) => (e.stopPropagation(), saveMedia(blob)) }, ico(I.save, 2));
  const show = async (blob, key) => {
    const u = mediaUrl(key, blob);
    if (m.k === "i") {
      const img = h("img", { src: u, alt: "Photo", onclick: () => viewer(u, blob) });
      await img.decode().catch(() => {}); // decoded before it appears, so scrolling and sliding stay smooth
      return fill(box, img);
    }
    // Video: a still picture and ▶ until tapped.
    const play = h("button", { class: "pill", "aria-label": "Play video" }, `▶ ${x.d ? fmtDur(x.d) : "Play"}`);
    const pic = h("img", { class: "still", alt: "" });
    if (m.h) pic.src = m.h;
    play.onclick = (e) => (e.stopPropagation(), playVideo(box, u, pic.getAttribute("src")));
    fill(box, m.h ? pic : null, play, saveBtn(blob));
    const still = await stillOf(key, u);
    if (still && box.isConnected) {
      const s = mediaUrl("V" + key, still);
      const img = h("img", { src: s, alt: "" });
      await img.decode().catch(() => {});
      pic.src = s;
      if (!pic.isConnected && !(player && box.contains(player.v))) box.prepend(pic);
    }
  };
  if (m.h) box.append(h("img", { class: "thumb", src: m.h, alt: "" }));
  whenNear(box, async () => {
    const own = m.m && (await getBlob(m.m));
    const blob = own || (await getBlob("L" + m.c));
    if (blob) return show(blob, own ? m.m : "L" + m.c);
    if (!m.m) return;
    const label = `${m.k === "v" ? "▶" : "↓"} ${fmtBytes(x.s || 0)}${x.d ? " · " + fmtDur(x.d) : ""}`;
    const btn = h("button", { class: "pill" }, label);
    const go = async () => {
      btn.disabled = true;
      btn.textContent = "Loading…";
      try {
        await show(await fetchMedia(m.m, (p) => (btn.textContent = p < 0 ? "Waiting for signal…" : `Loading ${Math.round(p * 100)}%`)), m.m);
      } catch (e) {
        btn.disabled = false;
        btn.textContent = e.message === "expired" ? "Expired" : "Retry " + label;
      }
    };
    btn.onclick = go;
    box.append(btn);
    if (!slowNet() && !S.set.ultra && ((m.k === "i" && S.set.autoPhoto) || (m.k === "v" && S.set.autoVideo))) go(); // Ultra saver: tap to load
  });
  return box;
}

// Stop a photo/video that hasn't finished sending (e.g. a big video on limited data).
async function cancelSend(c) {
  const m = await getMsg(c);
  if (!m?.s || !S.pending.includes(c)) return;
  if (!confirm(m.k === "v" ? "Stop sending this video?" : "Stop sending this photo?")) return;
  dropPending(c);
  S.xhr?.abort();
  await idb("m", "readwrite", (st) => st.delete(c));
  await delBlob("L" + c);
  const el = document.getElementById("m-" + c), list = $("#msgs");
  el?.remove();
  if (list) regroup(list);
  const rest = (await chatMsgs(m.p)).sort(order).pop();
  if (rest) S.last[m.p] = { t: rest.t, b: preview(rest), f: rest.f };
  else delete S.last[m.p];
  LS.set("last", S.last);
  toast("Stopped. Nothing more will be sent.");
}

function upProgress(c, p) {
  const box = document.getElementById("m-" + c)?.querySelector(".media");
  if (!box) return;
  let pill = box.querySelector(".pill.up");
  if (!pill) box.append((pill = h("button", { class: "pill up", onclick: (e) => (e.stopPropagation(), cancelSend(c)) })));
  pill.title = "Tap to stop sending";
  pill.textContent = p < 0 ? "Waiting for signal…" : p >= 1 ? "Sending…" : `Sending ${Math.round(p * 100)}%`;
}

// Full-screen photo with Close and Save. Android's back button closes it too.
function viewer(src, blob) {
  const close = () => (history.state?.v ? history.back() : v.remove());
  const v = h("div", { class: "viewer", role: "dialog", "aria-label": "Photo" },
    h("img", { src, alt: "Photo" }),
    h("div", { class: "vbar" },
      h("button", { class: "nb", "aria-label": "Close", onclick: close }, ico(I.x, 1.8)),
      h("button", { class: "save", onclick: () => saveMedia(blob) }, ico(I.save, 2), "Save")));
  v.addEventListener("click", (e) => {
    if (e.target === v || e.target.tagName === "IMG") close();
  });
  history.pushState({ ...(history.state || {}), v: 1 }, "");
  document.body.append(v);
}

// Save a photo/video that's already on the phone (no data used).
// iPhone: opens the share sheet ("Save Image" puts it in Photos). Android: downloads it to the gallery.
const EXT = { "image/webp": "webp", "image/jpeg": "jpg", "image/png": "png", "video/mp4": "mp4", "video/webm": "webm", "video/quicktime": "mov" };
async function saveMedia(blob) {
  if (!blob) return;
  const stamp = new Date().toISOString().slice(0, 19).replace(/[-:T]/g, "");
  const name = `wisp-${stamp}.${EXT[blob.type] || blob.type.split("/")[1] || "bin"}`;
  const file = new File([blob], name, { type: blob.type });
  const iOS = /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
  if (iOS && navigator.canShare?.({ files: [file] })) {
    try {
      return await navigator.share({ files: [file] });
    } catch (e) {
      if (e.name === "AbortError") return; // closed the share sheet
    }
  }
  const u = URL.createObjectURL(file);
  const a = h("a", { href: u, download: name, style: "display:none" });
  document.body.append(a);
  a.click();
  setTimeout(() => (a.remove(), URL.revokeObjectURL(u)), 5000);
  toast(blob.type.startsWith("video/") ? "Video saved" : "Photo saved");
}

// ---------- sheets ----------
function closeBg(bg, cb) {
  if (bg.classList.contains("out")) return;
  bg.classList.add("out");
  Promise.all(bg.getAnimations({ subtree: true }).map((a) => a.finished.catch(() => {}))).then(() => (bg.remove(), cb?.()));
}

function sheet(title, body, onClose) {
  const bg = h("div", { class: "sheet-bg" });
  const close = () => closeBg(bg, onClose);
  bg.addEventListener("click", (e) => {
    if (e.target === bg) close();
  });
  bg.append(
    h("div", { class: "sheet", role: "dialog", "aria-label": title },
      h("div", { class: "sheet-h" }, h("h2", {}, title), h("button", { class: "nb", "aria-label": "Close", onclick: close }, ico(I.x, 1.8))),
      body),
  );
  document.body.append(bg);
  return close;
}

function addFriendSheet() {
  const inp = h("input", { id: "f-friend", autocapitalize: "none", autocorrect: "off", spellcheck: "false", enterkeyhint: "done" });
  const msg = h("div", { class: "err", role: "alert" });
  const field = h("div", { class: "field" }, h("label", { class: "mono", for: "f-friend" }, "Their username"), inp);
  inp.addEventListener("input", () => clearErr(msg));
  const label = h("span", {}, "Send request");
  const btn = h("button", { class: "btn" }, label, ico(I.arrow));
  const close = sheet("Add a friend", h("div", { class: "sheet-b" },
    field,
    msg,
    h("p", { class: "muted small" }, `They'll get a request to accept. Your username is @${S.me.name}: share it so friends can add you too.`),
    btn));
  btn.onclick = async () => {
    const name = inp.value.trim().replace(/^@/, "");
    if (!name) return showErr(msg, "Type their username", "It's the name they log in with.", field);
    if (name.toLowerCase() === S.me.name.toLowerCase()) return showErr(msg, "That's your own username", "Type your friend's username instead.", field);
    btn.disabled = true;
    label.textContent = "Sending…";
    clearErr(msg);
    try {
      const r = await api("/api/friend", { method: "POST", body: JSON.stringify({ name }) });
      inp.blur();
      close();
      if (r.state === "sent") {
        if (!S.rs.some(([i]) => i === r.id)) setReqs(S.rq, [[r.id, r.name], ...S.rs]);
        toast(`Request sent to ${r.name}`);
      } else {
        // Already friends, or they had asked me first (so this was a yes).
        if (!S.friends[r.id]) (S.friends[r.id] = { n: r.name, on: 0, seen: 0 }), LS.set("friends", S.friends);
        if (r.added) setReqs(S.rq.filter(([i]) => i !== r.id), S.rs);
        refreshList();
        toast(r.added ? `You and ${r.name} are now friends` : `You're already friends with ${r.name}`);
      }
    } catch (e) {
      if (offline(e)) showErr(msg, "No connection", "Check your signal and try again.");
      else if (e.status === 404) showErr(msg, `No one called @${name}`, "Check the spelling. Usernames have no spaces.", field);
      else if (e.status === 429) showErr(msg, e.message, "", field);
      else showErr(msg, "Couldn't add them", e.message, field);
      btn.disabled = false;
      label.textContent = "Send request";
    }
  };
  onEnter(inp, () => btn.click());
}

// ---------- photos ----------
const canvas = (w, hh) => Object.assign(document.createElement("canvas"), { width: w, height: hh });
const toBlob = (c, type, q) => new Promise((r) => c.toBlob(r, type, q));
function fit(w, hh, side) {
  const s = Math.min(1, side / Math.max(w, hh));
  return { w: Math.max(2, Math.round((w * s) / 2) * 2), h: Math.max(2, Math.round((hh * s) / 2) * 2) };
}
// ~500-byte blurry preview that travels inside the message itself.
function thumbOf(src, w, hh) {
  if (S.set.ultra) return null; // Ultra saver: photos travel without the blurry preview
  const tw = w >= hh ? 24 : Math.max(1, Math.round((24 * w) / hh));
  const th = w >= hh ? Math.max(1, Math.round((24 * hh) / w)) : 24;
  const c = canvas(tw, th);
  c.getContext("2d").drawImage(src, 0, 0, tw, th);
  return c.toDataURL("image/jpeg", 0.5);
}

// Android makes WebP (smaller); iPhone can only make JPEG.
async function encode(cv, q) {
  const blob = await toBlob(cv, "image/webp", q);
  return blob?.type === "image/webp" ? blob : toBlob(cv, "image/jpeg", q);
}

async function compressImage(file, [side, q]) {
  const src = URL.createObjectURL(file);
  try {
    const img = new Image();
    img.src = src;
    await img.decode();
    const { w, h: hh } = fit(img.naturalWidth, img.naturalHeight, side);
    const c = canvas(w, hh);
    c.getContext("2d").drawImage(img, 0, 0, w, hh);
    let blob = await encode(c, q);
    if (blob.size >= file.size && w === img.naturalWidth && /^image\/(jpeg|webp)$/.test(file.type)) blob = file;
    return { blob, w, h: hh, thumb: thumbOf(img, w, hh) };
  } finally {
    URL.revokeObjectURL(src);
  }
}

// A video picked from the gallery: offer to compress it, then send to the open chat.
function mediaSheet(file) {
  const body = h("div", { class: "sheet-b" });
  const ctl = { off: false, fns: [] };
  const close = sheet(`Send to ${S.friends[S.peer]?.n || ""}`, body, () => {
    ctl.off = true;
    ctl.fns.forEach((f) => f());
  });
  videoFlow(file, body, close, ctl);
}

// ---------- camera ----------
// Opens inside the app: tap for a photo, hold for a video. The gallery is one button away.
// Videos are recorded small to begin with, so there is nothing to compress afterwards.
const REC_MAX = 60; // seconds
let camera = null; // {popped} while the camera is open; the back button calls popped()

function pickFile(capture, cb) {
  const inp = h("input", { type: "file", accept: "image/*,video/*", class: "offscreen", capture: capture ? "environment" : null });
  document.body.append(inp);
  const done = () => setTimeout(() => inp.remove(), 1000);
  inp.addEventListener("cancel", done);
  inp.onchange = () => {
    const f = inp.files[0];
    done();
    if (f) cb(f);
  };
  inp.click(); // must run inside the tap
}

function openCamera(pid) {
  const f = S.friends[pid];
  if (!f || camera) return;
  document.activeElement?.blur?.(); // put the keyboard away first
  let facing = LS.get("facing", "environment");
  let stream = null, shot = null, rec = null, closed = false, turn = 0, onPop = null, sending = false;

  const live = h("video", { class: "live", playsinline: true, "webkit-playsinline": true });
  live.muted = true;
  const note = h("div", { class: "cam-note" });
  const result = h("div", { class: "cam-shot" });
  const flash = h("div", { class: "cam-flash" });
  const tip = h("div", { class: "cam-tip mono" }, "Tap for photo · Hold for video");
  const stage = h("div", { class: "stage" }, live, note, result, flash, tip);
  const xBtn = h("button", { class: "nb", "aria-label": "Close camera" }, ico(I.x, 1.8));
  const gallery = h("button", { class: "cbtn", "aria-label": "Choose from gallery" }, ico(I.photos, 1.7));
  const flip = h("button", { class: "cbtn", "aria-label": "Switch camera" }, ico(I.flip, 1.7));
  const shutter = h("button", { class: "shutter", "aria-label": "Take photo. Hold to record a video" });
  shutter.innerHTML = '<svg viewBox="0 0 84 84" aria-hidden="true"><circle cx="42" cy="42" r="39"/><circle class="prog" cx="42" cy="42" r="39" pathLength="100"/></svg><i></i>';
  const keep = h("button", { class: "cbtn", "aria-label": "Save to phone" }, ico(I.save, 1.8));
  const sendBtn = h("button", { class: "btn signal" }, h("span", {}, "Send"), ico(I.arrow, 2.2));
  const cam = h("div", { class: "camera", role: "dialog", "aria-label": `Camera, sending to ${f.n}` },
    stage,
    h("div", { class: "cam-top" }, xBtn, h("span", { class: "mono" }, `To ${f.n}`), h("span", { class: "sp" })),
    h("div", { class: "cam-foot take" }, gallery, shutter, flip),
    h("div", { class: "cam-foot done" }, keep, sendBtn));

  // --- live picture ---
  const stop = () => {
    turn++;
    stream?.getTracks().forEach((t) => t.stop());
    stream = null;
    cam.classList.remove("ready");
  };
  const blocked = (title, text) => {
    cam.classList.add("blocked");
    fill(note,
      h("h2", {}, title),
      h("p", {}, text),
      h("button", { class: "btn", onclick: () => start() }, "Try again"),
      h("button", { class: "btn ghost", onclick: () => pickFile(true, useFile) }, "Use phone camera"));
  };
  const start = async () => {
    stop();
    const my = turn;
    cam.classList.remove("blocked");
    note.replaceChildren();
    if (!navigator.mediaDevices?.getUserMedia) return blocked("No camera here", "This browser can't open the camera inside Wisp.");
    try {
      const s = await navigator.mediaDevices.getUserMedia({
        audio: false,
        video: { facingMode: { ideal: facing }, width: { ideal: 1920 }, height: { ideal: 1080 }, frameRate: { ideal: 30 } },
      });
      if (closed || my !== turn || shot) return s.getTracks().forEach((t) => t.stop());
      stream = s;
      const track = s.getVideoTracks()[0];
      track.onended = () => !closed && stream === s && !shot && (stop(), blocked("Camera stopped", "Another app may be using it."));
      cam.classList.toggle("mirror", (track.getSettings?.().facingMode || facing) === "user");
      live.srcObject = s;
      await live.play().catch(() => {});
      if (stream === s) cam.classList.add("ready");
    } catch (e) {
      if (closed || my !== turn) return;
      if (e.name === "NotAllowedError") blocked("Camera is off", "Allow camera access for Wisp in your browser settings, then try again.");
      else if (e.name === "NotFoundError") blocked("No camera found", "You can still send something from your gallery.");
      else blocked("Camera is busy", "Close other apps that use the camera, then try again.");
    }
  };

  // What you see is what you send: crop to the visible area, mirrored for the selfie camera.
  const frame = () => {
    const W = live.videoWidth, H = live.videoHeight, r = stage.clientWidth / stage.clientHeight;
    const sw = Math.min(W, H * r), sh = Math.min(H, W / r);
    return { sx: (W - sw) / 2, sy: (H - sh) / 2, sw, sh };
  };
  const paint = (ctx, c, w, hh) => {
    if (cam.classList.contains("mirror")) ctx.setTransform(-1, 0, 0, 1, w, 0);
    ctx.drawImage(live, c.sx, c.sy, c.sw, c.sh, 0, 0, w, hh);
  };

  const sendLabel = sendBtn.querySelector("span");
  const showShot = (el, s) => {
    shot = s;
    fill(result, el);
    sendLabel.textContent = "Send";
    if (s.k === "v") s.ready.then((r) => shot === s && (sendLabel.textContent = `Send · ${fmtBytes(r.blob.size)}`));
    cam.classList.add("has");
    xBtn.setAttribute("aria-label", "Retake");
  };
  const retake = () => {
    shot = null;
    const old = result.querySelector("video");
    old?.pause();
    result.replaceChildren();
    cam.classList.remove("has");
    xBtn.setAttribute("aria-label", "Close camera");
    if (!stream) start();
  };

  const takePhoto = () => {
    if (!stream || shot || !live.videoWidth) return;
    const [side, q] = photoQ();
    const c = frame();
    const { w, h: hh } = fit(c.sw, c.sh, side);
    const cv = canvas(w, hh);
    paint(cv.getContext("2d"), c, w, hh);
    flash.animate([{ opacity: 0.7 }, { opacity: 0 }], { duration: 260, easing: "ease-out" });
    navigator.vibrate?.(12);
    // The picture shows instantly; it is compressed in the background.
    showShot(cv, { k: "i", ready: encode(cv, q).then((blob) => ({ blob, thumb: thumbOf(cv, w, hh), x: { w, h: hh, s: blob.size } })) });
  };

  // --- video ---
  let holding = false, holdT;
  const startRec = async () => {
    const mime = window.MediaRecorder && HTMLCanvasElement.prototype.captureStream && MIMES.find((t) => MediaRecorder.isTypeSupported(t));
    if (!mime) return toast("This browser can't record video");
    const mic = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } }).catch(() => null);
    const stopMic = () => mic?.getTracks().forEach((t) => t.stop());
    if (!holding || closed || !stream || shot) {
      stopMic();
      if (!closed) toast("Keep holding to record a video");
      return;
    }
    const Q = videoQ();
    const c = frame();
    const { w, h: hh } = fit(c.sw, c.sh, Q.side);
    const cv = canvas(w, hh), ctx = cv.getContext("2d");
    paint(ctx, c, w, hh);
    const out = cv.captureStream(Q.fps);
    mic?.getAudioTracks().forEach((t) => out.addTrack(t));
    const r = new MediaRecorder(out, { mimeType: mime, videoBitsPerSecond: Q.vbr, audioBitsPerSecond: Q.abr });
    const parts = [], t0 = performance.now();
    let thumb = null, going = true;
    r.ondataavailable = (e) => e.data.size && parts.push(e.data);
    const loop = () => {
      if (!going) return;
      paint(ctx, c, w, hh);
      if (!thumb && performance.now() - t0 > 150) thumb = thumbOf(cv, w, hh);
      live.requestVideoFrameCallback ? live.requestVideoFrameCallback(loop) : requestAnimationFrame(loop);
    };
    const limit = setTimeout(() => stopRec(), REC_MAX * 1000);
    r.onstop = () => {
      going = false;
      clearTimeout(limit);
      stopMic();
      out.getTracks().forEach((t) => t.stop());
      cam.classList.remove("rec");
      rec = null;
      const d = (performance.now() - t0) / 1000;
      const blob = new Blob(parts, { type: mime.split(";")[0] });
      if (closed) return;
      if (d < 0.7 || !blob.size) return toast("Hold a little longer for a video");
      const v = h("video", { playsinline: true, "webkit-playsinline": true, loop: true, src: url(blob) });
      showShot(v, { k: "v", ready: Promise.resolve({ blob, thumb: thumb || thumbOf(cv, w, hh), x: { w, h: hh, d: Math.max(1, Math.round(d)), s: blob.size } }) });
      v.play().catch(() => ((v.muted = true), v.play().catch(() => {})));
    };
    rec = r;
    r.start(1000);
    loop();
    navigator.vibrate?.(20);
    cam.classList.add("rec");
  };
  const stopRec = () => rec?.state === "recording" && rec.stop();

  const release = (tap) => {
    if (!holding) return;
    holding = false;
    clearTimeout(holdT);
    if (rec) stopRec();
    else if (tap) takePhoto();
  };
  let downAt = 0;
  shutter.addEventListener("pointerdown", (e) => {
    if (!stream || shot || holding || e.button > 0) return;
    e.preventDefault();
    try {
      shutter.setPointerCapture(e.pointerId); // sliding off the button keeps recording
    } catch {}
    holding = true;
    downAt = performance.now();
    holdT = setTimeout(startRec, 280);
  });
  shutter.addEventListener("pointerup", () => release(performance.now() - downAt < 280));
  shutter.addEventListener("pointercancel", () => release(false));
  shutter.addEventListener("contextmenu", (e) => e.preventDefault());
  shutter.addEventListener("click", (e) => e.detail === 0 && takePhoto()); // keyboard
  flip.onclick = () => {
    if (rec) return;
    facing = facing === "user" ? "environment" : "user";
    LS.set("facing", facing);
    start();
  };

  // --- gallery ---
  const useFile = async (file) => {
    if (closed) return;
    if (file.type.startsWith("video/")) {
      await leave();
      if (S.peer !== pid) await openChat(pid, true, "");
      shut();
      return mediaSheet(file);
    }
    if (!file.type.startsWith("image/")) return toast("Only photos and videos can be sent");
    try {
      const r = await compressImage(file, photoQ());
      if (closed) return;
      const img = h("img", { src: url(r.blob), alt: "Photo from gallery" });
      await img.decode().catch(() => {});
      showShot(img, { k: "i", ready: Promise.resolve({ blob: r.blob, thumb: r.thumb, x: { w: r.w, h: r.h, s: r.blob.size } }) });
    } catch {
      toast("This photo can't be opened here");
    }
  };
  gallery.onclick = () => !rec && pickFile(false, useFile);
  keep.onclick = async () => shot && saveMedia((await shot.ready).blob);

  // --- leaving ---
  const onVis = () => {
    if (document.hidden) stopRec(), stop(); // never keep the camera on in the background
    else if (!shot && !closed) start();
  };
  const shut = () => {
    if (closed) return;
    closed = true;
    camera = null;
    clearTimeout(holdT);
    stopRec();
    stop();
    document.removeEventListener("visibilitychange", onVis);
    result.querySelector("video")?.pause();
    glide(cam, [{ transform: "none" }, { transform: "translateY(100%)" }], 340).then(() => cam.remove());
  };
  // Takes the camera off the back-button history, then continues.
  const leave = () =>
    new Promise((res) => {
      if (!history.state?.cam) return res();
      onPop = res;
      history.back();
    });
  xBtn.onclick = () => (shot ? retake() : history.state?.cam ? history.back() : shut());
  sendBtn.onclick = async () => {
    if (!shot || sending) return;
    sending = true;
    sendBtn.disabled = true;
    const { k } = shot;
    try {
      const s = await shot.ready;
      await queue({ k, h: s.thumb, x: s.x }, s.blob, pid);
      await leave();
      if (S.peer !== pid) await openChat(pid, true, ""); // the chat is ready behind the camera before it slides away
      shut();
    } catch (e) {
      sending = sendBtn.disabled = false;
      toast("Couldn't send: " + e.message);
    }
  };

  camera = { popped: () => (onPop ? onPop() : shut()) };
  history.pushState({ ...(history.state || {}), cam: 1 }, "");
  document.addEventListener("visibilitychange", onVis);
  document.body.append(cam);
  glide(cam, [{ transform: "translateY(100%)" }, { transform: "none" }], 420).then(() => cam.getAnimations().forEach((a) => a.cancel()));
  start();
}

// ---------- videos from the gallery ----------
function waitFor(el, ev, ms = 20_000) {
  return new Promise((res, rej) => {
    const t = setTimeout(() => rej(new Error("timeout")), ms);
    el.addEventListener(ev, () => (clearTimeout(t), res()), { once: true });
    el.addEventListener("error", () => (clearTimeout(t), rej(new Error("error"))), { once: true });
  });
}

// Re-encodes the video by playing it into a small canvas and recording that.
// Works on Android Chrome and iPhone Safari with no downloads. Takes as long as the video.
function compressVideo(v, Q, onp) {
  if (!window.MediaRecorder || !HTMLCanvasElement.prototype.captureStream) throw new Error("This browser can't compress videos.");
  const mime = MIMES.find((t) => MediaRecorder.isTypeSupported(t));
  if (!mime) throw new Error("This browser can't record video.");
  const { w, h: hh } = fit(v.videoWidth, v.videoHeight, Q.side);
  const cv = canvas(w, hh);
  cv.className = "preview";
  const ctx = cv.getContext("2d");
  const stream = cv.captureStream(Q.fps);
  const AC = window.AudioContext || window.webkitAudioContext;
  const ac = new AC();
  ac.resume?.();
  const dest = ac.createMediaStreamDestination();
  ac.createMediaElementSource(v).connect(dest); // audio goes to the recorder only, not the speaker
  for (const t of dest.stream.getAudioTracks()) stream.addTrack(t);
  const rec = new MediaRecorder(stream, { mimeType: mime, videoBitsPerSecond: Q.vbr, audioBitsPerSecond: Q.abr });
  const parts = [];
  rec.ondataavailable = (e) => e.data.size && parts.push(e.data);

  let settle, over = false, thumb = null;
  const done = new Promise((res, rej) => (settle = { res, rej }));
  const end = (err) => {
    if (over) return;
    over = true;
    v.pause();
    rec.onstop = () => {
      stream.getTracks().forEach((t) => t.stop());
      ac.close?.();
      if (err) return settle.rej(new Error(err));
      const blob = new Blob(parts, { type: mime.split(";")[0] });
      blob.size ? settle.res({ blob, w, h: hh, d: Math.round(v.duration), thumb }) : settle.rej(new Error("Compression failed."));
    };
    rec.state !== "inactive" ? rec.stop() : rec.onstop();
  };
  const draw = () => {
    ctx.drawImage(v, 0, 0, w, hh);
    if (!thumb && v.currentTime > 0.05) thumb = thumbOf(cv, w, hh);
    onp(Math.min(1, v.currentTime / v.duration));
  };
  const loop = () => {
    if (over) return;
    const next = () => (over ? 0 : (draw(), loop()));
    v.requestVideoFrameCallback ? v.requestVideoFrameCallback(next) : requestAnimationFrame(next);
  };
  v.onended = () => (draw(), setTimeout(() => end(), 200));
  v.onerror = () => end("The video couldn't be played.");
  rec.start(1000);
  v.play().then(loop, (e) => end("Playback was blocked: " + e.message)); // must run inside the tap
  return { canvas: cv, done, abort: (msg) => end(msg || "Cancelled") };
}

async function videoFlow(file, body, close, ctl) {
  const src = URL.createObjectURL(file);
  const v = h("video", { class: "offscreen", playsinline: true, "webkit-playsinline": true, preload: "auto" });
  v.src = src;
  document.body.append(v);
  ctl.fns.push(() => (v.pause(), v.remove(), URL.revokeObjectURL(src)));
  body.append(h("p", { class: "muted", style: "text-align:center;padding:30px" }, "Reading video…"));
  try {
    await waitFor(v, "loadedmetadata");
  } catch {
    return fill(body, h("p", { class: "err" }, "This video format can't be opened here."));
  }
  const d = v.duration;
  const Q = videoQ();
  if (!isFinite(d) || d <= 0) return fill(body, h("p", { class: "err" }, "Couldn't read this video's length."));
  if (d > MAX_VIDEO_SEC) return fill(body, h("p", { class: "err" }, "Videos can be up to 10 minutes."));
  const est = ((Q.vbr + Q.abr) / 8) * d;

  const sendOriginal = () => {
    const x = { w: v.videoWidth, h: v.videoHeight, d: Math.round(d), s: file.size };
    let th = null;
    try {
      if (v.readyState >= 2) th = thumbOf(v, v.videoWidth, v.videoHeight);
    } catch {}
    close();
    queue({ k: "v", h: th, x }, file);
  };
  const origBtn = (label) => (file.size <= 40e6 ? h("button", { class: "btn ghost", onclick: sendOriginal }, label) : null);
  const go = h("button", { class: "btn" }, h("span", {}, "Compress & send"), ico(I.arrow));
  fill(body,
    h("div", { class: "stats" },
      h("div", { class: "stat" }, h("b", {}, fmtBytes(file.size)), h("span", { class: "muted small" }, `original · ${fmtDur(d)}`)),
      h("div", { class: "stat" }, h("b", {}, "≈ " + fmtBytes(est)), h("span", { class: "muted small" }, "after compression"))),
    h("p", { class: "muted small", style: "text-align:center" }, `Takes about ${fmtDur(d)}. Keep the app open while it works.`),
    go,
    file.size <= est * 1.2 ? origBtn(`Send as is (${fmtBytes(file.size)})`) : null);

  go.onclick = async () => {
    const bar = h("progress", { max: 1, value: 0 });
    let job;
    try {
      job = compressVideo(v, Q, (p) => (bar.value = p));
    } catch (e) {
      return fill(body, h("p", { class: "err" }, e.message), origBtn(`Send original (${fmtBytes(file.size)})`));
    }
    fill(body, job.canvas, bar, h("p", { class: "muted small", style: "text-align:center" }, "Compressing… keep this screen open."));
    ctl.fns.push(() => job.abort());
    const onHide = () => document.hidden && job.abort("Stopped because the app went to the background. Try again and keep the screen on.");
    document.addEventListener("visibilitychange", onHide);
    const lock = await navigator.wakeLock?.request("screen").catch(() => null);
    try {
      const r = await job.done;
      if (ctl.off) return;
      const blob = r.blob.size < file.size ? r.blob : file;
      close();
      queue({ k: "v", h: r.thumb, x: { w: r.w, h: r.h, d: r.d, s: blob.size } }, blob);
      toast(`Video ${fmtBytes(blob.size)} · was ${fmtBytes(file.size)}`);
    } catch (e) {
      if (!ctl.off) fill(body, h("p", { class: "err" }, e.message), h("p", { class: "muted small", style: "text-align:center" }, "Cancel and pick the video again to retry."));
    } finally {
      lock?.release?.();
      document.removeEventListener("visibilitychange", onHide);
    }
  };
}

// ---------- settings & notifications ----------
function b64uToBytes(s) {
  const b = atob(s.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((s.length + 3) % 4));
  return Uint8Array.from(b, (c) => c.charCodeAt(0));
}

async function vapidKey() {
  let k = LS.get("vapid");
  if (!k) {
    k = (await api("/api/vapid")).k || "";
    if (k) LS.set("vapid", k);
  }
  return k;
}

// Turn alerts off: stop the phone's subscription and tell the server to stop sending.
async function disablePush() {
  try {
    await api("/api/sub", { method: "POST", body: "null" });
    const reg = await navigator.serviceWorker.ready;
    await (await reg.pushManager.getSubscription())?.unsubscribe();
    toast("Notifications off");
    return true;
  } catch (e) {
    toast("Couldn't turn off notifications: " + e.message);
    return false;
  }
}

async function enablePush() {
  try {
    const k = await vapidKey();
    if (!k) return toast("Notifications aren't set up on the server");
    if ((await Notification.requestPermission()) !== "granted") return toast("Notifications were blocked");
    const reg = await navigator.serviceWorker.ready;
    const sub = (await reg.pushManager.getSubscription()) || (await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64uToBytes(k) }));
    await api("/api/sub", { method: "POST", body: JSON.stringify(sub) });
    toast("Notifications on");
    return true;
  } catch (e) {
    toast("Couldn't turn on notifications: " + e.message);
  }
}

function showSettings() {
  const u = usage();
  // iPhone-style segmented control, with a small note underneath that explains the choice.
  // ultraNote: what Ultra saver uses instead (the control dims while it's on).
  const segs = [];
  const seg = (key, opts, ultraNote) => {
    const wrap = h("div", { class: "seg", role: "group" });
    const note = h("p", { class: "note" });
    const say = () => {
      const on = opts.find(([v]) => v === S.set[key]) || opts[0];
      note.textContent = S.set.ultra ? ultraNote : on[2];
      wrap.classList.toggle("off", !!S.set.ultra);
    };
    opts.forEach(([val, label], i) => {
      const b = h("button", { class: S.set[key] === val ? "on" : "" }, label);
      if (S.set[key] === val) wrap.style.setProperty("--i", i);
      b.onclick = () => {
        S.set[key] = val;
        LS.set("set", S.set);
        wrap.style.setProperty("--i", i);
        for (const x of wrap.children) x.classList.toggle("on", x === b);
        say();
      };
      wrap.append(b);
    });
    say();
    segs.push(say);
    return [wrap, note];
  };
  const tog = (key, label) => {
    const i = h("input", { type: "checkbox", class: "sw", "aria-label": label });
    i.checked = !!S.set[key];
    i.onchange = () => ((S.set[key] = i.checked), LS.set("set", S.set));
    return h("label", { class: "cell" }, h("span", {}, label), i);
  };
  const notif = h("div", { class: "sheet-b" });
  const ver = h("span", { class: "v mono" }, "…");
  caches.keys().then((k) => (ver.textContent = (k.find((x) => x.startsWith("wisp-")) || "?").replace("wisp-", "")));
  const ultra = tog("ultra", "Ultra saver");
  ultra.querySelector("input").addEventListener("change", (e) => {
    wsSend({ a: "z", q: e.target.checked ? 1 : 0 }); // the server stops (or restarts) sending online status and previews
    if (!e.target.checked && !S.ws) (backoff = 1000), connect();
    registerSW();
    updateStatus();
    refreshList();
    segs.forEach((say) => say());
  });
  sheet("Settings", h("div", { class: "sheet-b" },
    h("div", { class: "stats" },
      h("div", { class: "stat hl" }, h("span", { class: "mono" }, "Today"), h("b", {}, fmtBytes(u.today))),
      h("div", { class: "stat" }, h("span", { class: "mono" }, "This month"), h("b", {}, fmtBytes(u.month)))),
    h("div", { class: "cells" }, ultra),
    h("p", { class: "note" }, "Uses the least data possible. No online status or previews, smaller photos and videos that load when you tap them, and no connection while idle. New messages arrive as notifications."),
    h("div", { class: "sec mono" }, "Photo quality"),
    seg("photo", [["saver", "Saver", "About 40 KB per photo."], ["better", "Better", "About 120 KB per photo. Sharper, but uses 3 times the data."]], "Ultra saver is on, so photos use about 20 KB."),
    h("div", { class: "sec mono" }, "Video quality"),
    seg("video", [["saver", "Saver", "Up to 3 MB per minute of video."], ["better", "Better", "Up to 6.5 MB per minute of video."]], "Ultra saver is on, so videos use up to 1.7 MB per minute."),
    h("div", { class: "sec mono" }, "Download automatically"),
    h("div", { class: "cells" }, tog("autoPhoto", "Photos"), tog("autoVideo", "Videos")),
    notif,
    h("div", { class: "sec mono" }, "Account"),
    h("div", { class: "cells" },
      h("div", { class: "cell" }, h("span", {}, "Username"), h("span", { class: "v" }, "@" + S.me.name)),
      h("div", { class: "cell" }, h("span", {}, "App version"), ver)),
    h("button", { class: "btn danger", onclick: () => confirm("Log out? Chats on this phone will be removed.") && logout() }, "Log out")));
  if ("PushManager" in window && "serviceWorker" in navigator && window.Notification && !/iPhone|iPad|iPod/.test(navigator.userAgent)) {
    const sw = h("input", { type: "checkbox", class: "sw", "aria-label": "Notifications" });
    sw.checked = Notification.permission === "granted";
    sw.disabled = true;
    sw.onchange = async () => {
      sw.disabled = true;
      sw.checked = sw.checked ? !!(await enablePush()) : !(await disablePush());
      sw.disabled = false;
    };
    notif.append(h("div", { class: "sec mono" }, "Notifications"),
      h("div", { class: "cells" }, h("label", { class: "cell" }, h("span", {}, "New message alerts"), sw)));
    (async () => {
      const reg = await navigator.serviceWorker.ready;
      sw.checked = Notification.permission === "granted" && !!(await reg.pushManager.getSubscription());
      sw.disabled = false;
    })();
  }
}

async function logout() {
  try {
    S.ws?.close();
  } catch {}
  for (const k of Object.keys(localStorage)) if (k.startsWith("lc.") && k !== "lc.usage") localStorage.removeItem(k);
  try {
    (await db()).close();
  } catch {}
  indexedDB.deleteDatabase("lowchat");
  location.hash = "";
  location.reload();
}

// ---------- lifecycle ----------
document.addEventListener("visibilitychange", () => {
  if (document.hidden) {
    // Close the connection shortly after the app is hidden: no background data use.
    hideT = setTimeout(() => S.ws?.close(1000), 20_000);
  } else {
    clearTimeout(hideT);
    if (S.peer != null && S.unread[S.peer]) (S.unread[S.peer] = 0), LS.set("unread", S.unread);
    if (S.peer != null) chatMsgs(S.peer).then((ms) => S.peer != null && markRead(S.peer, theirLast(ms, S.peer)));
    backoff = 1000;
    if (S.ws?.readyState === 1) wsSend("p", true); // a quick check (~0.2 KB): the old connection may have died while away
    if (!S.set.ultra || Date.now() - lastRx > 60_000) connect(); // Ultra saver: not for a quick app switch
    flush();
  }
});
// Switching between Wi-Fi and mobile data kills the old connection: start a new one right away.
addEventListener("online", () => (S.ws ? abandon() : !S.set.ultra && ((backoff = 1000), connect()), updateStatus(), flush()));
addEventListener("offline", updateStatus);
// iPhone: the keyboard doesn't shrink the page, so inputs at the bottom get hidden behind it.
// Size the app to the *visible* area instead (Android already does this).
// ---------- keyboard ----------
const IOS = /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
// Full screen height with the keyboard closed (a smaller height while typing is the keyboard, not the screen).
let fullH = 0;
function trackFull() {
  const hgt = window.visualViewport?.height || window.innerHeight, typing = document.activeElement?.matches?.("input,textarea");
  if (!fullH || hgt > fullH || !typing) fullH = hgt;
}

// Login on a phone: while typing, the headline folds away and the form rises under the pinned top bar,
// keeping the fields, the button and the "Create an account / Log in" link above the keyboard.
let loginKb = null;
function typingMode(box, inputs) {
  if (!box || !matchMedia("(pointer:coarse)").matches) return; // phones and tablets only
  let on = false, kbOpen = false, outT, doneT, fullGap = 0;
  const lin = box.firstElementChild, gap = box.querySelector(".gap");
  const E = "cubic-bezier(.3,.8,.15,1)", MS = 620;
  // The headline really leaves the layout, so the fields truly sit at the top (what Android checks).
  // The space above them moves between fixed sizes, so the keyboard resizing the screen mid-glide can't
  // make it jump. While it moves the login can't scroll at all, so Android's own "scroll to the field"
  // has nothing to move (no fighting it, no shaking).
  const set = (v) => {
    if (on === v) return;
    on = v;
    if (!v) kbOpen = false;
    clearTimeout(doneT);
    if (v && !gap.style.height) fullGap = gap.offsetHeight;
    gap.style.transition = "none";
    gap.style.height = gap.offsetHeight + "px";
    gap.style.flex = "none";
    gap.style.minHeight = "0";
    box.classList.add("moving");
    box.scrollTop = 0;
    void gap.offsetHeight;
    gap.style.transition = `height ${MS}ms ${E}`;
    gap.style.height = (v ? 20 : Math.max(36, fullGap)) + "px";
    box.classList.toggle("typing", v);
    doneT = setTimeout(() => {
      box.classList.remove("moving");
      if (!on) gap.style.cssText = ""; // back to filling the free space
    }, MS + 60);
  };
  for (const i of inputs) {
    i.addEventListener("focus", () => (clearTimeout(outT), set(true)));
    // Moving between username and password briefly leaves no field focused: wait before folding back (no shake).
    i.addEventListener("blur", () => {
      clearTimeout(outT);
      outT = setTimeout(() => !inputs.includes(document.activeElement) && set(false), 180);
    });
  }
  // Elastic ends: when everything fits on screen, dragging stretches the page with growing resistance and
  // it springs back on release. (When it doesn't fit, it scrolls normally and Android stretches the ends.)
  // Only a real drag counts: a finger always wobbles a few px when tapping a field, and reacting to that
  // nudged the whole page on every tap, right as the form started to glide (the jitter on phones).
  const SLOP = 12;
  let y0 = null, live = false;
  box.addEventListener("touchstart", (e) => {
    live = false;
    y0 = box.scrollHeight > box.clientHeight + 1 || e.touches.length > 1 || box.classList.contains("moving") ? null : e.touches[0].clientY;
  }, { passive: true });
  box.addEventListener("touchmove", (e) => {
    if (y0 === null) return;
    let d = e.touches[0].clientY - y0;
    if (!live) {
      if (Math.abs(d) < SLOP) return; // still a tap
      live = true;
      lin.classList.remove("spring");
    }
    d -= Math.sign(d) * SLOP; // start stretching from where the drag began (no jump)
    const H = box.clientHeight;
    lin.style.setProperty("--pull", Math.sign(d) * (1 - 1 / ((Math.abs(d) * 0.55) / H + 1)) * H * 0.8 + "px");
  }, { passive: true });
  const release = () => {
    y0 = null;
    if (!live) return; // a tap: nothing moved, nothing to spring back
    live = false;
    lin.classList.add("spring");
    lin.style.setProperty("--pull", "0px");
  };
  box.addEventListener("touchend", release);
  box.addEventListener("touchcancel", release);
  // Android's back button hides the keyboard but leaves the field focused: notice the screen growing back.
  loginKb = () => {
    if (!box.isConnected) return void (loginKb = null);
    if (!on) return;
    const hgt = window.visualViewport?.height || window.innerHeight;
    if (hgt < fullH * 0.8) kbOpen = true;
    else if (kbOpen && hgt > fullH * 0.92) {
      document.activeElement?.blur?.();
      set(false);
    }
  };
}
const onResize = () => (trackFull(), loginKb?.());
addEventListener("resize", onResize);
window.visualViewport?.addEventListener("resize", onResize);
trackFull();

// iPhone only: the keyboard doesn't shrink the page there, so size the app to the visible area.
// (Android already resizes the page itself; doing it twice made the screen shift in two steps.)
if (window.visualViewport && IOS) {
  const vv = window.visualViewport;
  let last = 0;
  const fitView = () => {
    if (vv.height === last) return void (window.scrollY && window.scrollTo(0, 0));
    last = vv.height;
    document.documentElement.style.setProperty("--vh", `${vv.height}px`);
    if (window.scrollY) window.scrollTo(0, 0);
  };
  vv.addEventListener("resize", fitView);
  vv.addEventListener("scroll", fitView);
  fitView();
}

// The back arrow slides right away; the browser's history catches up afterwards.
// (Waiting for the browser first adds a visible pause on phones: highlight… pause… slide.)
let skipPop = 0;
function goBack() {
  document.activeElement?.blur?.();
  showList("pop");
  if (history.state?.c != null) {
    skipPop = Date.now();
    history.back();
  }
}

addEventListener("popstate", (e) => {
  if (!S.token) return;
  if (skipPop && Date.now() - skipPop < 2000) return void (skipPop = 0); // we already went back
  skipPop = 0;
  if (camera) return camera.popped();
  const open = $(".viewer");
  if (open) return open.remove(); // back button closes a full-screen photo first
  document.activeElement?.blur?.();
  const own = !e.hasUAVisualTransition; // iPhone's edge swipe already animates; don't do it twice
  e.state?.c != null ? openChat(e.state.c, false, own ? "push" : "") : showList(own ? "pop" : "");
});

// Always check for app updates on open (a once-a-day check could leave a phone on an old version).
function registerSW() {
  navigator.serviceWorker?.register("/sw.js", { updateViaCache: "imports" }).catch(() => {});
}
if ("serviceWorker" in navigator) {
  // When an update is installed, reload once so the phone runs the new version right away.
  const hadController = !!navigator.serviceWorker.controller;
  let reloaded = false;
  navigator.serviceWorker.addEventListener("controllerchange", () => {
    if (!hadController || reloaded) return;
    reloaded = true;
    location.reload();
  });
  registerSW();
  navigator.serviceWorker.addEventListener("message", (e) => {
    if (e.data?.open != null && S.token) openChat(+e.data.open);
    if ((e.data?.wake || e.data?.open != null) && S.token && !S.ws) (backoff = 1000), connect(); // fetch the new message
  });
}

boot();
