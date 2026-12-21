// A chat: Snapchat-style (opens on what's new; read messages are just above the screen), the message bar
// that rides the keyboard, and the message bubbles.
import { AHEAD, BATCH, EASE, MS, IOS } from "./config.js";
import { h, $, ico, I } from "./dom.js";
import { S, save, LS, chatMsgs } from "./store.js";
import { clock, dayKey, dayLabel, ago, order } from "./format.js";
import { queue, markRead, theirLast } from "./sync.js";
import { screen, calm } from "./motion.js";
import { K, viewH } from "./keyboard.js";
import { rememberListTop } from "./list.js";
import { mediaEl, watchNear, revokeAll } from "./media.js";
import { openCamera } from "./camera.js";
import { goBack } from "./main.js";

let late = []; // messages that arrive while a chat is still opening

export function presenceText(el, f) {
  if (!el) return;
  el.textContent = S.set.ultra ? "" : f.on ? "Online" : f.seen ? `Seen ${ago(f.seen)}` : "";
  el.className = f.on ? "pst mono on" : "pst mono"; // by class: ids are removed while a screen slides away
}
// "Seen 2 min ago" ages on screen without any network use.
setInterval(() => {
  if (S.peer != null && !document.hidden) presenceText($("#pst"), S.friends[S.peer] || {});
}, 30_000);

export async function openChat(pid, push = true, anim = "push", kb = false) {
  const f = S.friends[pid];
  if (!f || (push && S.peer === pid)) return;
  if (push) history.pushState({ c: pid }, "", "#c" + pid);
  rememberListTop();
  S.peer = pid;
  late = [];
  const ms = (await chatMsgs(pid)).sort(order);
  if (S.peer !== pid) return;
  revokeAll();
  const unreadN = S.unread[pid] || 0;
  if (unreadN) (S.unread[pid] = 0), save("unread");

  const list = h("main", { class: "msgs", id: "msgs", "data-p": pid });
  watchNear(list);
  const bar = composer(pid, f);
  const st = h("small", { id: "pst" });
  presenceText(st, f);
  const nav = h("div", { class: "nav chat-nav" },
    h("button", { class: "nb", "aria-label": "Back", onclick: goBack }, ico(I.back, 2)),
    h("div", { class: "who" }, h("b", {}, f.n), st));
  scrolling(list, nav);
  rideKeyboard(list, bar);

  // Open on what's new only: their messages I haven't read and mine they haven't (plus anything still
  // sending). Everything else is drawn above the screen and comes into view as you scroll up.
  const theirs = ms.filter((m) => m.f === pid);
  const readTheirs = S.seen[pid] ?? (unreadN ? theirs[theirs.length - unreadN - 1]?.i || 0 : theirLast(ms, pid));
  const readMine = S.seenBy[pid] ?? Infinity; // not known yet: treat as read
  const fresh = ms.filter((m) => (m.f === S.me.id ? m.s || !m.i || m.i > readMine : m.i > readTheirs));
  renderAll(list, fresh, ms);
  markRead(pid, theirLast(ms, pid));
  screen(anim, nav, list, bar);

  // The chat opens already laid out for the keyboard (its height is remembered from last time), so when the
  // keyboard arrives during the slide, nothing moves. Android only.
  const scr = bar.parentElement;
  const kbH = kb && !IOS ? LS.get("kbH", 0) : 0;
  let padded = false;
  const unpad = () => padded && ((padded = false), (scr.style.paddingBottom = ""));
  if (kbH > 150 && viewH() > K.fullH - 60) (scr.style.paddingBottom = kbH + "px"), (padded = true);
  const onKb = () => {
    if (!bar.isConnected) return removeEventListener("resize", onKb);
    const open = K.fullH - viewH();
    if (open > 150) LS.set("kbH", Math.round(open)), unpad(); // the keyboard is here: it takes the space over
  };
  addEventListener("resize", onKb);
  setTimeout(unpad, 1500); // no keyboard came (e.g. a hardware keyboard): give the space back
  refreshStamps();
  list._fit?.(); // what's read sits just above the screen
  list.scrollTop = list.scrollHeight;
  late.splice(0).forEach(renderMsg);
  if (kb) bar.querySelector("textarea").focus({ preventScroll: true }); // keyboard up straight away
}

// The message bar: camera, text field, and a send button that slides out of the field as you type.
function composer(pid, f) {
  const ta = h("textarea", { rows: 1, placeholder: `Message ${f.n}`, "aria-label": "Message" });
  const sendBtn = h("button", { class: "sendb", "aria-label": "Send", disabled: true }, ico(I.up, 2.4));
  const bar = h("div", { class: "composer" },
    h("button", { class: "cam", "aria-label": "Send photo or video", onclick: () => openCamera(pid) }, ico(I.camera, 1.7)),
    h("div", { class: "inp" }, ta),
    sendBtn);
  const fit = () => {
    ta.style.height = "auto";
    ta.style.height = Math.min(ta.scrollHeight, 110) + "px"; // up to 5 lines, then it scrolls
  };
  const sync = () => {
    sendBtn.disabled = !ta.value.trim();
    bar.classList.toggle("ready", !sendBtn.disabled);
    fit();
  };
  // Re-measure when the field gets narrower/wider (the send button appearing), so text never hides.
  if (window.ResizeObserver) {
    let w = 0;
    new ResizeObserver(([e]) => Math.round(e.contentRect.width) !== w && ((w = Math.round(e.contentRect.width)), fit())).observe(ta);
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
  ta.onkeydown = (e) => e.key === "Enter" && !e.shiftKey && matchMedia("(pointer:fine)").matches && (e.preventDefault(), send());
  sendBtn.onclick = send;
  return bar;
}

// Scrolling: the header line, "at the newest message", and older messages far ahead of where you are.
function scrolling(list, nav) {
  list.onscroll = () => nav.classList.toggle("solid", list.scrollTop > 8);
  let lastTop = 0, busy = false, ty = null;
  list._pinned = true; // at the newest message?
  const more = () => {
    if (busy || !list._more) return;
    busy = true;
    list._more();
    setTimeout(() => (busy = false), 250);
  };
  list.addEventListener("scroll", () => {
    const t = list.scrollTop;
    list._pinned = list.scrollHeight - t - list.clientHeight < 60;
    if (t < lastTop && t < 2500) more(); // only when you scroll up, and far ahead of the top
    lastTop = t;
  }, { passive: true });
  // Nothing to scroll yet (a short chat): a pull down does the same.
  list.addEventListener("touchstart", (e) => (ty = list.scrollTop <= 0 ? e.touches[0].clientY : null), { passive: true });
  list.addEventListener("touchmove", (e) => ty != null && e.touches[0].clientY - ty > 40 && ((ty = null), more()), { passive: true });
  list.addEventListener("wheel", (e) => e.deltaY < 0 && list.scrollTop <= 0 && more(), { passive: true });
}

// Keyboard going down: everything on screen stays exactly where it is (the freed space becomes empty room at
// the bottom) and only the message bar slides down. Keyboard coming up: it takes that room back first, so
// again nothing moves; the bar slides up. Steps blend into one movement.
function rideKeyboard(list, bar) {
  if (!window.ResizeObserver) return;
  let barTop = null, lastH = null, keepTop = 0;
  list.addEventListener("scroll", () => (keepTop = list.scrollTop), { passive: true });
  new ResizeObserver(() => {
    const H = list.clientHeight, grow = lastH == null ? 0 : H - lastH, tail = list._tail;
    lastH = H;
    if (grow > 0 && tail?.isConnected) (tail.style.height = tail.offsetHeight + grow + "px"), (list.scrollTop = keepTop);
    else if (grow < 0) {
      if (tail?.isConnected) tail.style.height = Math.max(0, tail.offsetHeight + grow) + "px";
      if (list._pinned) list._fit?.(), (list.scrollTop = list.scrollHeight);
    } else if (list._pinned) list._fit?.(), (list.scrollTop = list.scrollHeight);
    if (!bar.isConnected) return;
    const top = bar.offsetTop, d = barTop == null ? 0 : barTop - top; // offsetTop ignores a glide in progress
    barTop = top;
    if (!d || calm.matches) return;
    const run = bar.getAnimations().filter((x) => x.id === "kb");
    if (Math.abs(d) <= 40 && !run.length) return; // the field growing a line: no glide
    const now = run.length ? new DOMMatrix(getComputedStyle(bar).transform).m42 : 0; // carry on from here
    run.forEach((x) => x.cancel());
    if (Math.abs(d + now) >= 1)
      bar.animate([{ transform: `translateY(${d + now}px)` }, { transform: "none" }], { duration: MS.keyboard, easing: EASE.keyboard }).id = "kb";
  }).observe(list);
}

function chatEmpty() {
  const f = S.friends[S.peer] || { n: "" };
  return h("div", { class: "chat-empty" },
    h("h2", {}, "Say hi to ", h("span", {}, f.n), "."),
    h("p", { class: "mono" }, "Text ≈ 0.3 KB · Photo ≈ 40 KB"));
}

// Draws a chat: `all` messages, with the screen showing only `fresh` (the newest part). Read ones sit just
// above the screen behind an empty gap (list._fit sizes it); older ones beyond AHEAD come in BATCHes, far
// ahead of where you're scrolling (list._more). A "tail" at the bottom holds the room the keyboard leaves.
function renderAll(list, fresh, all) {
  list.replaceChildren();
  list._more = list._fit = null;
  const tail = (list._tail = h("div", { class: "tail", "aria-hidden": "true" }));
  if (!all.length) return list.append(chatEmpty(), tail);
  const newFrom = fresh.length ? all.indexOf(fresh[0]) : all.length;
  let start = Math.max(0, newFrom - AHEAD);
  const add = (from, to, into) => {
    let d = "";
    for (const m of all.slice(from, to)) {
      if (dayKey(m.t) !== d) into.append(dayEl(m.t)), (d = dayKey(m.t));
      into.append(bubble(m));
    }
    return d;
  };
  add(start, newFrom, list);
  const gap = h("div", { class: "seen-gap", "aria-hidden": "true" });
  if (newFrom > 0) list.append(gap);
  add(newFrom, all.length, list);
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
    const first = list.firstElementChild; // the same day continues: one label for it, at the top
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
export function regroup(list) {
  const rows = [...list.querySelectorAll(".msg")];
  const joins = (a, b) => a && b && a.dataset.f === b.dataset.f && Math.abs(b.dataset.t - a.dataset.t) < 180_000 && a.nextElementSibling === b;
  rows.forEach((el, i) => {
    el.classList.toggle("cont", !!joins(rows[i - 1], el));
    el.classList.toggle("end", !joins(el, rows[i + 1]));
  });
}

export function renderMsg(m) {
  const list = $("#msgs");
  if (S.peer !== m.p) return;
  if (list?.dataset.p !== String(m.p)) return void late.push(m);
  const el = document.getElementById("m-" + m.c);
  if (el) {
    // Already on screen (my message being confirmed): update its status line.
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
  const before = (m.s ? null : list.querySelector(".msg.pending")) || (list._tail?.isConnected ? list._tail : null);
  const h0 = list.scrollHeight;
  const lastDay = [...list.querySelectorAll(".day")].pop();
  if (!lastDay || lastDay.dataset.day !== dayKey(m.t)) list.insertBefore(dayEl(m.t), before);
  list.insertBefore(b, before);
  regroup(list);
  // The empty room at the bottom is used up first, so nothing above moves.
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

// "Seen" under the last of my messages the other person has read (just one, like Snapchat's "Opened").
export function refreshStamps() {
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
