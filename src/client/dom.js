// Tiny DOM helpers, icons and toasts.

export const $ = (s) => document.querySelector(s);
export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// h("div", { class, style, onclick, ...attrs }, ...children)
export function h(tag, props, ...kids) {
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
export const fill = (el, ...kids) => el.replaceChildren(...kids.filter(Boolean));
// Only reacts to Enter (returning false from onkeydown would block every other key, Backspace too).
export const onEnter = (el, fn) =>
  el.addEventListener("keydown", (e) => {
    if (e.key === "Enter") e.preventDefault(), fn();
  });

export const I = {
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
export function ico(p, w = 2) {
  const s = document.createElement("span");
  s.innerHTML = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="${w}" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${p}</svg>`;
  return s.firstChild;
}

// Brand mark: an open orbit with a signal dot (same as icon.svg).
const MARK =
  '<svg class="mark" viewBox="0 0 64 64" aria-hidden="true"><path d="M45.79 29.57A14 14 0 1 1 34.43 18.21" fill="none" stroke="currentColor" stroke-width="6.5" stroke-linecap="round"/><circle cx="41.9" cy="22.1" r="3.8" fill="#d4ff3f"/></svg>';
export function brand() {
  const b = h("span", { class: "brand" });
  b.innerHTML = MARK + "<span>wisp</span>";
  return b;
}

export function toast(msg) {
  const t = h("div", { class: "toast", role: "status" }, msg);
  document.body.append(t);
  setTimeout(() => t.remove(), 3000);
}
