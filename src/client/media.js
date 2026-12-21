// Photos and videos in chats: loading (only near the screen), one video player at a time, the photo viewer,
// saving to the phone, and upload progress.
import { IOS } from "./config.js";
import { h, $, fill, ico, I, toast } from "./dom.js";
import { S, save, getMsg, delMsg, getBlob, putBlob, delBlob, chatMsgs } from "./store.js";
import { fmtBytes, fmtDur, preview, order } from "./format.js";
import { fetchMedia, slowNet, abortUpload } from "./net.js";
import { dropPending } from "./sync.js";
import { regroup } from "./chat.js";
import { fit, canvas, toBlob, waitFor } from "./photo.js";

// Short-lived object URLs (camera previews), freed when the screen changes.
let urls = [];
export function url(blob) {
  const u = URL.createObjectURL(blob);
  urls.push(u);
  return u;
}
export function revokeAll() {
  const old = urls;
  urls = [];
  setTimeout(() => old.forEach((u) => URL.revokeObjectURL(u)), 1000);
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

// Only one video player exists at a time, and only after you tap play. (Android has few video decoders;
// one per video made reopening chats slower and slower.)
let player = null;
export function stopPlayer() {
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

// Media loads only when it comes near the screen (photos you never scroll to aren't downloaded).
let near = null;
export function watchNear(list) {
  near?.disconnect();
  near = window.IntersectionObserver
    ? new IntersectionObserver((es) => es.forEach((e) => e.isIntersecting && (near.unobserve(e.target), e.target._load?.())), { root: list, rootMargin: "250px 0px" })
    : null;
}
export function stopNear() {
  near?.disconnect();
  near = null;
}
function whenNear(box, load) {
  if (!near) return load();
  box._load = load;
  near.observe(box);
}

export function mediaEl(m) {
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
    // Ultra saver, 2G and Data Saver: tap to load.
    if (!slowNet() && !S.set.ultra && ((m.k === "i" && S.set.autoPhoto) || (m.k === "v" && S.set.autoVideo))) go();
  });
  return box;
}

// Stop a photo/video that hasn't finished sending (e.g. a big video on limited data).
async function cancelSend(c) {
  const m = await getMsg(c);
  if (!m?.s || !S.pending.includes(c)) return;
  if (!confirm(m.k === "v" ? "Stop sending this video?" : "Stop sending this photo?")) return;
  dropPending(c);
  abortUpload();
  await delMsg(c);
  await delBlob("L" + c);
  const list = $("#msgs");
  document.getElementById("m-" + c)?.remove();
  if (list) regroup(list);
  const rest = (await chatMsgs(m.p)).sort(order).pop();
  if (rest) S.last[m.p] = { t: rest.t, b: preview(rest), f: rest.f };
  else delete S.last[m.p];
  save("last");
  toast("Stopped. Nothing more will be sent.");
}

export function upProgress(c, p) {
  const box = document.getElementById("m-" + c)?.querySelector(".media");
  if (!box) return;
  let pill = box.querySelector(".pill.up");
  if (!pill) box.append((pill = h("button", { class: "pill up", title: "Tap to stop sending", onclick: (e) => (e.stopPropagation(), cancelSend(c)) })));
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
  v.addEventListener("click", (e) => (e.target === v || e.target.tagName === "IMG") && close());
  history.pushState({ ...(history.state || {}), v: 1 }, "");
  document.body.append(v);
}

// Saves a photo/video that's already on the phone (no data used). iPhone: the share sheet ("Save Image" puts
// it in Photos). Android: a download into the gallery.
const EXT = { "image/webp": "webp", "image/jpeg": "jpg", "image/png": "png", "video/mp4": "mp4", "video/webm": "webm", "video/quicktime": "mov" };
export async function saveMedia(blob) {
  if (!blob) return;
  const stamp = new Date().toISOString().slice(0, 19).replace(/[-:T]/g, "");
  const name = `wisp-${stamp}.${EXT[blob.type] || blob.type.split("/")[1] || "bin"}`;
  const file = new File([blob], name, { type: blob.type });
  if (IOS && navigator.canShare?.({ files: [file] })) {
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
