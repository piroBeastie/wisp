// Screen changes. Only transform and opacity are animated, so the phone's GPU does all the work.
import { EASE, MS } from "./config.js";
import { h } from "./dom.js";
import { stopPlayer } from "./media.js";

export const calm = matchMedia("(prefers-reduced-motion:reduce)");
const app = document.getElementById("app");
let moving = Promise.resolve(); // settles when the current screen change has finished
export const settled = () => moving;

export function glide(el, frames, ms) {
  if (calm.matches) return Promise.resolve();
  return el.animate(frames, { duration: ms, easing: EASE.screen, fill: "both" }).finished.catch(() => {});
}

// Shows a new screen. anim: "push" (slides in from the right), "pop" (back), "fade", or "" (no animation).
export function screen(anim, ...kids) {
  const s = h("div", { class: "screen" }, ...kids);
  app.querySelectorAll(".leaving").forEach((e) => e.remove());
  const old = app.querySelector(".screen");
  if (anim === "fade" || !anim || !old || calm.matches) {
    app.replaceChildren(s);
    if (anim === "fade") moving = glide(s, [{ opacity: 0 }, { opacity: 1 }], MS.fade);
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
  const opts = { duration: push ? MS.push : MS.pop, easing: EASE.screen, fill: "both" }; // back is a touch quicker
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
