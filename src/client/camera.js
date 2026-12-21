// The camera opens inside the app: tap for a photo, hold for a video, gallery one button away. Videos are
// recorded small to begin with, so there's nothing to compress afterwards.
import { PHOTO, VIDEO, REC_MAX, MIMES, MS } from "./config.js";
import { h, fill, ico, I, toast } from "./dom.js";
import { S, LS } from "./store.js";
import { fmtBytes } from "./format.js";
import { queue } from "./sync.js";
import { glide } from "./motion.js";
import { openChat } from "./chat.js";
import { url, saveMedia } from "./media.js";
import { canvas, fit, thumbOf, encode, compressImage } from "./photo.js";
import { mediaSheet } from "./video.js";

export const photoQ = () => PHOTO[S.set.ultra ? "ultra" : S.set.photo];
export const videoQ = () => VIDEO[S.set.ultra ? "ultra" : S.set.video];

let camera = null; // {popped} while the camera is open; the back button calls popped()
export const cameraBack = () => (camera ? (camera.popped(), true) : false);

export function pickFile(capture, cb) {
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

export function openCamera(pid) {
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

  // What you see is what you send: cropped to the visible area, mirrored for the selfie camera.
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
    result.querySelector("video")?.pause();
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
    // The picture shows instantly; it's compressed in the background.
    showShot(cv, { k: "i", ready: encode(cv, q).then((blob) => ({ blob, thumb: thumbOf(cv, w, hh), x: { w, h: hh, s: blob.size } })) });
  };

  // --- video ---
  let holding = false, holdT, downAt = 0;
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
    glide(cam, [{ transform: "none" }, { transform: "translateY(100%)" }], MS.cameraOut).then(() => cam.remove());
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
  glide(cam, [{ transform: "translateY(100%)" }, { transform: "none" }], MS.cameraIn).then(() => cam.getAnimations().forEach((a) => a.cancel()));
  start();
}
