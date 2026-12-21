// Keeping the phone in step with the server: incoming data, friends and requests, read receipts, and the
// queue of messages waiting to be sent.
import { $, toast } from "./dom.js";
import { S, save, getMsg, putMsg, putMsgs, getBlob, putBlob, delBlob, wipe } from "./store.js";
import { preview } from "./format.js";
import { api, wsSend, connect, updateStatus, uploadResumable, offline } from "./net.js";
import { refreshList, onlineCount } from "./list.js";
import { renderMsg, refreshStamps, presenceText } from "./chat.js";
import { upProgress } from "./media.js";

// ---------- incoming ----------
export async function onData(d) {
  switch (d.a) {
    case "h": // hello: friends, requests, read positions and everything newer than what this phone has
      S.ready = true;
      setFriends(d.fs);
      if (d.rq) setReqs(d.rq, d.rs);
      updateStatus();
      if (d.sm) syncReads(d.sm, d.sb);
      S.restoring = !S.lastId; // nothing on this phone yet: the old history is coming back
      await addMsgs(d.ms, S.restoring);
      if (d.more) wsSend({ a: "y", i: S.lastId });
      else S.restoring = false;
      return flush();
    case "b": // the next page of history
      await addMsgs(d.ms, S.restoring);
      if (d.more) wsSend({ a: "y", i: S.lastId });
      else S.restoring = false;
      return;
    case "m":
      return addMsgs([d.m]);
    case "a":
      return onAck(d);
    case "f":
      return setFriends(d.fs);
    case "q":
      return setReqs(d.rq, d.rs);
    case "o":
      return setPresence(d.i, d.on, d.t);
    case "k":
      return onRead(d);
    case "r": // sending too fast: the server asks to wait, then the queued message goes again
      if (d.c) S.sent.delete(d.c);
      clearTimeout(retryT);
      retryT = setTimeout(flush, Math.min(d.w || 5000, 60_000));
  }
}

// restore = history downloaded after logging in again: it's old, so it only counts as unread past the
// server's read position.
export async function addMsgs(list, restore = false) {
  if (!list?.length) return;
  for (const m of list) m.p = m.f === S.me.id ? m.o : m.f;
  const olds = await putMsgs(list);
  list.forEach((m, k) => {
    const old = olds[k];
    if (old?.s) dropPending(m.c);
    if (m.i > S.lastId) S.lastId = m.i;
    if (!old) {
      if (m.f === S.me.id) S.unread[m.p] = 0; // my reply (from another phone): everything before it is read
      else if (restore ? m.i > (S.seen[m.p] ?? Infinity) : S.peer !== m.p || document.hidden) S.unread[m.p] = (S.unread[m.p] || 0) + 1;
      if (m.f !== S.me.id && S.peer === m.p && !document.hidden) markRead(m.p, m.i); // arrived while reading
      if (!S.last[m.p] || S.last[m.p].t <= m.t) S.last[m.p] = { t: m.t, b: preview(m), f: m.f };
    }
    if (S.peer === m.p) renderMsg(m);
  });
  save("lastId", "unread", "last");
  refreshList();
}

// The server got my message: it now has its id and time (the message itself isn't sent back).
async function onAck({ c, i, t }) {
  const m = await getMsg(c);
  if (!m) return;
  m.i = i;
  m.t = t;
  delete m.s;
  delete m.up;
  await putMsg(m);
  dropPending(c);
  if (i > S.lastId) (S.lastId = i), save("lastId");
  if (S.peer === m.p) renderMsg(m);
}

// ---------- friends, requests, presence ----------
function setFriends(fs) {
  const next = Object.fromEntries((fs || []).map(([id, n, on, seen]) => [id, { n, on, seen }]));
  const changed = JSON.stringify(next) !== JSON.stringify(S.friends);
  for (const id of Object.keys(next)) if (!S.friends[id] && S.rs.some(([r]) => r === +id)) toast(`${next[id].n} accepted your request`);
  S.friends = next;
  save("friends");
  if (changed) refreshList();
}
export function addFriendLocally(id, n) {
  if (!S.friends[id]) (S.friends[id] = { n, on: 0, seen: 0 }), save("friends");
}

export function setReqs(rq = [], rs = []) {
  const changed = JSON.stringify([rq, rs]) !== JSON.stringify([S.rq, S.rs]);
  S.rq = rq;
  S.rs = rs;
  save("rq", "rs");
  if (changed) refreshList();
}
export async function answerReq(id, n, ok, row) {
  const btns = row.querySelectorAll("button");
  btns.forEach((b) => (b.disabled = true));
  try {
    await api("/api/friend/answer", { method: "POST", body: JSON.stringify({ id, ok }) });
    if (ok) addFriendLocally(id, n);
    setReqs(S.rq.filter(([r]) => r !== id), S.rs);
    refreshList();
    if (ok) toast(`You and ${n} are now friends`);
  } catch (e) {
    toast(offline(e) ? "No connection. Try again." : e.message);
    btns.forEach((b) => (b.disabled = false));
  }
}
export async function cancelReq(id, n, btn) {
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

function setPresence(id, on, t) {
  const f = S.friends[id];
  if (!f) return;
  f.on = on ? 1 : 0;
  if (t) f.seen = t;
  save("friends");
  for (const el of document.querySelectorAll(`[data-av="${id}"]`)) el.classList.toggle("on", !!on && !S.set.ultra);
  if (S.peer === id) presenceText($("#pst"), f);
  onlineCount();
}

// ---------- read receipts ----------
// Merges the server's read positions; reads made while offline go to the server now.
function syncReads(sm, sb = []) {
  const server = Object.fromEntries(sm);
  for (const [f, i] of sm) if (i > (S.seen[f] || 0)) S.seen[f] = i;
  for (const [f, i] of Object.entries(S.seen)) if (i > (server[f] || 0)) wsSend({ a: "k", p: +f, i });
  for (const [f, i] of sb) S.seenBy[f] = Math.max(S.seenBy[f] || 0, i);
  save("seen", "seenBy");
  refreshStamps();
}
function onRead(d) {
  if (d.r === S.me.id) {
    // I read this chat on another phone
    if (d.i > (S.seen[d.f] || 0)) (S.seen[d.f] = d.i), save("seen");
    if (S.unread[d.f]) (S.unread[d.f] = 0), save("unread"), refreshList();
  } else if (d.f === S.me.id) {
    // they read my messages
    S.seenBy[d.r] = Math.max(S.seenBy[d.r] || 0, d.i);
    save("seenBy");
    if (S.peer === d.r) refreshStamps();
  }
}
// "Read up to here", sent once per moment (a burst of messages = one tiny update). Not sent while offline or
// resting: the next sync sends it.
const readOut = {};
let readT;
export function markRead(pid, id) {
  if (!(id > (S.seen[pid] || 0))) return;
  S.seen[pid] = id;
  save("seen");
  readOut[pid] = id;
  clearTimeout(readT);
  readT = setTimeout(() => {
    for (const [p, i] of Object.entries(readOut)) if (wsSend({ a: "k", p: +p, i })) delete readOut[p];
  }, 1200);
}
export const theirLast = (ms, pid) => ms.reduce((x, m) => (m.f === pid && m.i > x ? m.i : x), 0);

// ---------- sending ----------
export function dropPending(c) {
  S.pending = S.pending.filter((x) => x !== c);
  save("pending");
}

// Puts a message in the queue (and on screen right away), then sends it.
export async function queue(fields, blob, p = S.peer) {
  if (p == null) return;
  const c = `${S.me.id}.${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
  const m = { c, f: S.me.id, o: p, p, t: Date.now(), s: "q", ...fields };
  if (blob) await putBlob("L" + c, blob);
  await putMsg(m);
  S.pending.push(c);
  S.last[p] = { t: m.t, b: preview(m), f: m.f };
  save("pending", "last");
  S.peer === p ? renderMsg(m) : refreshList();
  flush();
}

// Sends queued messages (uploading media first). Safe to call any time; lost signal just waits and retries.
let flushing = false, again = false, retryIn = 3000, retryT;
export async function flush() {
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
    if (e.status && e.status < 500) toast(e.message);
    clearTimeout(retryT);
    retryT = setTimeout(flush, retryIn);
    retryIn = Math.min(retryIn * 2, 60_000);
  } finally {
    flushing = false;
    if (again) (again = false), flush();
  }
}

export async function logout() {
  try {
    S.ws?.close();
  } catch {}
  await wipe();
  location.hash = "";
  location.reload();
}
