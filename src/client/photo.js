// Making photos small on the phone before anything is sent.
import { S } from "./store.js";

export const canvas = (w, hh) => Object.assign(document.createElement("canvas"), { width: w, height: hh });
export const toBlob = (c, type, q) => new Promise((r) => c.toBlob(r, type, q));
// Fits w×h inside a square of `side` px (even sizes, for video encoders).
export function fit(w, hh, side) {
  const s = Math.min(1, side / Math.max(w, hh));
  return { w: Math.max(2, Math.round((w * s) / 2) * 2), h: Math.max(2, Math.round((hh * s) / 2) * 2) };
}
export function waitFor(el, ev, ms = 20_000) {
  return new Promise((res, rej) => {
    const t = setTimeout(() => rej(new Error("timeout")), ms);
    el.addEventListener(ev, () => (clearTimeout(t), res()), { once: true });
    el.addEventListener("error", () => (clearTimeout(t), rej(new Error("error"))), { once: true });
  });
}

// A ~0.4 KB blurry preview that travels inside the message (shown while the photo loads). WebP where the
// phone can make it (smaller), JPEG otherwise. None in Ultra saver.
export function thumbOf(src, w, hh) {
  if (S.set.ultra) return null;
  const tw = w >= hh ? 24 : Math.max(1, Math.round((24 * w) / hh));
  const th = w >= hh ? Math.max(1, Math.round((24 * hh) / w)) : 24;
  const c = canvas(tw, th);
  c.getContext("2d").drawImage(src, 0, 0, tw, th);
  const webp = c.toDataURL("image/webp", 0.5);
  return webp.startsWith("data:image/webp") ? webp : c.toDataURL("image/jpeg", 0.5);
}

// Android makes WebP (smaller); iPhone can only make JPEG.
export async function encode(cv, q) {
  const blob = await toBlob(cv, "image/webp", q);
  return blob?.type === "image/webp" ? blob : toBlob(cv, "image/jpeg", q);
}

export async function compressImage(file, [side, q]) {
  const src = URL.createObjectURL(file);
  try {
    const img = new Image();
    img.src = src;
    await img.decode();
    const { w, h: hh } = fit(img.naturalWidth, img.naturalHeight, side);
    const c = canvas(w, hh);
    c.getContext("2d").drawImage(img, 0, 0, w, hh);
    let blob = await encode(c, q);
    // Already small enough (and a type every phone shows): send the original.
    if (blob.size >= file.size && w === img.naturalWidth && /^image\/(jpeg|webp)$/.test(file.type)) blob = file;
    return { blob, w, h: hh, thumb: thumbOf(img, w, hh) };
  } finally {
    URL.revokeObjectURL(src);
  }
}
