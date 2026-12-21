// Everything that touches the network: the data meter, API calls, resumable uploads and downloads,
// and the one live connection (WebSocket) that carries messages.
import { COST, PING_IDLE, ULTRA_IDLE, PROTOCOL } from "./config.js";
import { $, sleep } from "./dom.js";
import { LS, S, getBlob, putBlob, delBlob, putMsg } from "./store.js";
import { onData, logout } from "./sync.js";

// ---------- data meter (shown in Settings) ----------
let meter = null, meterT;
export function usage() {
  const day = new Date().toLocaleDateString("en-CA");
  meter ||= LS.get("usage", { day, today: 0, mon: day.slice(0, 7), month: 0 });
  if (meter.day !== day) (meter.day = day), (meter.today = 0);
  if (meter.mon !== day.slice(0, 7)) (meter.mon = day.slice(0, 7)), (meter.month = 0);
  return meter;
}
export function count(n) {
  const u = usage();
  u.today += n;
  u.month += n;
  clearTimeout(meterT);
  meterT = setTimeout(saveMeter, 2000); // written in batches, not on every network frame
}
export const saveMeter = () => meter && LS.set("usage", meter);

// Ultra saver waits longer before giving up on a slow link (a retry costs data twice).
export const patient = (ms) => (S.set.ultra ? ms * 2.5 : ms);
// Android reports 2G or Data Saver: then photos wait for a tap.
export const slowNet = () => {
  const c = navigator.connection;
  return !!c && (c.saveData || /(^|-)2g$/.test(c.effectiveType || ""));
};
export const offline = (e) => !e.status && /connection|fetch/i.test(e.message);

// ---------- API ----------
export async function api(path, opts = {}) {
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

// ---------- uploads: in pieces, resumable ----------
let xhr = null; // the piece being sent right now (cancelling a send aborts it)
export const abortUpload = () => xhr?.abort();

// One piece. Gives up if nothing moves for 20 s (the signal is gone).
function putPiece(path, body, onp) {
  return new Promise((res, rej) => {
    const x = (xhr = new XMLHttpRequest());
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
    x.send(body);
  });
}

// Pieces are sized to take ~4 s at the speed we're actually getting: ~12 KB on 2G (a dropout wastes little),
// up to 256 KB on good signal (fewer requests). After a dropout the upload continues from the last piece the
// server has, even after the app was closed. Returns the media id.
export async function uploadResumable(m, blob, onp) {
  if (!m.up) {
    const r = await api("/api/up/new", { method: "POST", body: JSON.stringify({ type: blob.type || "application/octet-stream", size: blob.size }) });
    m.up = { id: r.id, got: 0 };
    await putMsg(m);
  }
  const up = m.up;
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
        up.got = e.got; // the server has more (or less) than we thought: continue from there
        continue;
      }
      if (e.status === 404) {
        delete m.up; // expired on the server: start a new upload next time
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

// ---------- downloads: continue where they stopped (partial data is kept on the phone) ----------
const loading = new Map();
export function fetchMedia(id, onp) {
  if (loading.has(id)) return loading.get(id);
  const p = (async () => {
    const saved = await getBlob("P" + id);
    let parts = saved ? [saved] : [], got = saved?.size || 0, fails = 0, type = saved?.type || "";
    for (;;) {
      const ctl = new AbortController();
      let stall, sinceSave = 0;
      const arm = () => (clearTimeout(stall), (stall = setTimeout(() => ctl.abort(), patient(20_000))));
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

// ---------- the live connection ----------
let backoff = 1000, pingT, retryT, checkT, openT, lastRx = 0, lastTx = 0;
export const sinceRx = () => Date.now() - lastRx;

// The server answers every message and ping within a moment. Nothing back for 12 s means the connection is
// dead even though the phone thinks it's open (common when signal drops): replace it.
function expectReply() {
  const sentAt = Date.now();
  clearTimeout(checkT);
  checkT = setTimeout(() => S.ws && lastRx < sentAt && abandon(), patient(12_000));
}
export function abandon() {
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
  wake();
}
// Connect now (resetting the retry delay).
export function wake() {
  backoff = 1000;
  connect();
}
export function connect() {
  if (S.ws || !S.token || document.hidden) return;
  clearTimeout(retryT);
  const proto = location.protocol === "https:" ? "wss" : "ws";
  // The login token goes in the protocol header, not the address (addresses end up in server logs).
  const ws = new WebSocket(`${proto}://${location.host}/ws?a=${S.lastId}&v=${PROTOCOL}${S.set.ultra ? "&q=1" : ""}`, ["wisp", S.token]);
  S.ws = ws;
  S.sent = new Set();
  openT = setTimeout(() => S.ws === ws && ws.readyState !== 1 && ws.close(), patient(20_000)); // never wait forever
  ws.onopen = () => {
    clearTimeout(openT);
    count(COST.connect);
    backoff = 1000;
    expectReply(); // the server greets us straight away
    // Keep-alive only after 50 s of silence (any message already proves the line works). Ultra saver sends none.
    pingT = setInterval(() => !S.set.ultra && Date.now() - lastRx > PING_IDLE && wsSend("p", true), 10_000);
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
    if (!document.hidden && (!S.set.ultra || S.pending.length)) retryT = setTimeout(connect, backoff);
    backoff = Math.min(backoff * 2, 30_000);
  };
}
export function wsSend(o, raw) {
  const s = raw ? o : JSON.stringify(o);
  if (S.ws?.readyState !== 1) return false;
  S.ws.send(s);
  lastTx = Date.now();
  count(s.length + COST.frame);
  expectReply();
  return true;
}
// Ultra saver: after 90 s with nothing sent or received, close the connection (no keep-alive pings).
// New messages then arrive as notifications; the app reconnects when opened, when one arrives, when you
// send, or when you tap Refresh.
setInterval(() => {
  if (!S.set.ultra || S.ws?.readyState !== 1 || S.pending.length) return;
  if (Date.now() - Math.max(lastRx, lastTx) > ULTRA_IDLE) S.ws.close(1000);
}, 10_000);

// The top bar only says something when you're not connected.
export function updateStatus() {
  const el = $("#status");
  if (!el) return;
  const rest = S.set.ultra && !S.ws && navigator.onLine; // Ultra saver resting: tap to check for messages
  el.textContent = S.ready ? "" : rest ? "↻ Refresh" : navigator.onLine ? "Connecting…" : "Offline";
  el.hidden = S.ready;
  el.classList.toggle("tap", rest);
  el.onclick = rest ? () => (wake(), updateStatus()) : null;
}
