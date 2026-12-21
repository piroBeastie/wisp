// Bottom sheets (Add a friend, Settings, sending a video).
import { h, ico, I } from "./dom.js";

function closeBg(bg, cb) {
  if (bg.classList.contains("out")) return;
  bg.classList.add("out");
  Promise.all(bg.getAnimations({ subtree: true }).map((a) => a.finished.catch(() => {}))).then(() => (bg.remove(), cb?.()));
}

// Returns a function that closes the sheet.
export function sheet(title, body, onClose) {
  const bg = h("div", { class: "sheet-bg" });
  const close = () => closeBg(bg, onClose);
  bg.addEventListener("click", (e) => e.target === bg && close());
  bg.append(
    h("div", { class: "sheet", role: "dialog", "aria-label": title },
      h("div", { class: "sheet-h" }, h("h2", {}, title), h("button", { class: "nb", "aria-label": "Close", onclick: close }, ico(I.x, 1.8))),
      body),
  );
  document.body.append(bg);
  return close;
}
