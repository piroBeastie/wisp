// The on-screen keyboard. Android shrinks the page for it (interactive-widget=resizes-content); iPhone doesn't,
// so there the app is sized to the visible area instead.
import { IOS } from "./config.js";
import { h } from "./dom.js";

// K.fullH: screen height with the keyboard closed (a smaller height while typing is the keyboard).
// K.onResize: set by the login screen while it's open.
export const K = { fullH: 0, onResize: null };
export const viewH = () => window.visualViewport?.height || window.innerHeight;

function trackFull() {
  const hgt = viewH(), typing = document.activeElement?.matches?.("input,textarea");
  if (!K.fullH || hgt > K.fullH || !typing) K.fullH = hgt;
}
const onResize = () => (trackFull(), K.onResize?.());
addEventListener("resize", onResize);
window.visualViewport?.addEventListener("resize", onResize);
trackFull();

// iPhone: size the app to the visible area. (Android already resizes the page; doing it twice made the
// screen shift in two steps.)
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

// iPhone only opens the keyboard for a field focused during the tap itself. So the tap focuses a tiny stand-in
// field, and the message field takes over (the keyboard stays up) once the chat is on screen.
export function grabKeyboard() {
  if (!IOS) return;
  const p = h("input", { class: "kb-proxy", type: "text", tabindex: -1, "aria-hidden": "true", autocomplete: "off" });
  document.body.append(p);
  p.focus({ preventScroll: true });
  setTimeout(() => p.remove(), 1500);
}
