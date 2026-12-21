// A video from the gallery: shrink it on the phone (or send it as is), then send it to the open chat.
import { MIMES, MAX_VIDEO_SEC, MAX_FILE } from "./config.js";
import { h, fill, ico, I, toast } from "./dom.js";
import { S } from "./store.js";
import { fmtBytes, fmtDur } from "./format.js";
import { queue } from "./sync.js";
import { sheet } from "./sheets.js";
import { videoQ } from "./camera.js";
import { canvas, fit, thumbOf, waitFor } from "./photo.js";

export function mediaSheet(file) {
  const body = h("div", { class: "sheet-b" });
  const ctl = { off: false, fns: [] };
  const close = sheet(`Send to ${S.friends[S.peer]?.n || ""}`, body, () => {
    ctl.off = true;
    ctl.fns.forEach((f) => f());
  });
  videoFlow(file, body, close, ctl);
}

// Re-encodes by playing the video into a small canvas and recording that. Works on Android Chrome and iPhone
// Safari with nothing to download. Takes as long as the video.
function compressVideo(v, Q, onp) {
  if (!window.MediaRecorder || !HTMLCanvasElement.prototype.captureStream) throw new Error("This browser can't compress videos.");
  const mime = MIMES.find((t) => MediaRecorder.isTypeSupported(t));
  if (!mime) throw new Error("This browser can't record video.");
  const { w, h: hh } = fit(v.videoWidth, v.videoHeight, Q.side);
  const cv = canvas(w, hh);
  cv.className = "preview";
  const ctx = cv.getContext("2d");
  const stream = cv.captureStream(Q.fps);
  const ac = new (window.AudioContext || window.webkitAudioContext)();
  ac.resume?.();
  const dest = ac.createMediaStreamDestination();
  ac.createMediaElementSource(v).connect(dest); // the sound goes to the recorder only, not the speaker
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
  const msg = (t) => h("p", { class: "muted small", style: "text-align:center" }, t);
  body.append(h("p", { class: "muted", style: "text-align:center;padding:30px" }, "Reading video…"));
  try {
    await waitFor(v, "loadedmetadata");
  } catch {
    return fill(body, h("p", { class: "err" }, "This video format can't be opened here."));
  }
  const d = v.duration, Q = videoQ();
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
  const origBtn = (label) => (file.size <= MAX_FILE ? h("button", { class: "btn ghost", onclick: sendOriginal }, label) : null);
  const go = h("button", { class: "btn" }, h("span", {}, "Compress & send"), ico(I.arrow));
  fill(body,
    h("div", { class: "stats" },
      h("div", { class: "stat" }, h("b", {}, fmtBytes(file.size)), h("span", { class: "muted small" }, `original · ${fmtDur(d)}`)),
      h("div", { class: "stat" }, h("b", {}, "≈ " + fmtBytes(est)), h("span", { class: "muted small" }, "after compression"))),
    msg(`Takes about ${fmtDur(d)}. Keep the app open while it works.`),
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
    fill(body, job.canvas, bar, msg("Compressing… keep this screen open."));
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
      if (!ctl.off) fill(body, h("p", { class: "err" }, e.message), msg("Cancel and pick the video again to retry."));
    } finally {
      lock?.release?.();
      document.removeEventListener("visibilitychange", onHide);
    }
  };
}
