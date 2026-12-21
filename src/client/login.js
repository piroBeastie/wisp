// Log in / create an account.
import { EASE, MS } from "./config.js";
import { h, $, ico, I, brand, onEnter } from "./dom.js";
import { S, save } from "./store.js";
import { api, offline } from "./net.js";
import { screen } from "./motion.js";
import { K, viewH } from "./keyboard.js";
import { boot } from "./main.js";

// Errors: one line of red text under the form, and the field gets a red underline.
export function showErr(box, title, field) {
  box.replaceChildren();
  void box.offsetWidth; // replay the entrance each time
  box.textContent = title;
  document.querySelectorAll(".field.bad").forEach((x) => x.classList.remove("bad"));
  if (field) void field.offsetWidth, field.classList.add("bad");
}
export function clearErr(box) {
  box.replaceChildren();
  document.querySelectorAll(".field.bad").forEach((x) => x.classList.remove("bad"));
}

export function showLogin() {
  S.peer = null;
  let create = false;
  // No placeholders: a faint "••••" placeholder looked like a password was still typed.
  const name = h("input", { id: "f-user", autocomplete: "username", autocapitalize: "none", autocorrect: "off", spellcheck: "false", maxlength: 20, enterkeyhint: "next" });
  const pass = h("input", { id: "f-pass", type: "password", autocomplete: "current-password", enterkeyhint: "go" });
  const eye = h("button", { class: "reveal mono", type: "button", "aria-label": "Show password" }, "Show");
  eye.onclick = () => {
    const show = pass.type === "password";
    pass.type = show ? "text" : "password";
    eye.textContent = show ? "Hide" : "Show";
    eye.setAttribute("aria-label", show ? "Hide password" : "Show password");
    pass.focus();
  };
  const hintP = h("span", { class: "hint-txt mono" });
  const label = h("span", {}, "Log in");
  const btn = h("button", { class: "btn" }, label, ico(I.arrow, 2));
  const msg = h("p", { class: "err", role: "alert" });
  const swap = h("button", { class: "link" });
  const setMode = () => {
    label.textContent = create ? "Create account" : "Log in";
    swap.replaceChildren(create ? "Have an account? " : "New here? ", h("b", {}, create ? "Log in" : "Create an account"));
    pass.autocomplete = create ? "new-password" : "current-password";
    hintP.textContent = create ? "At least 6 characters" : "";
    clearErr(msg);
  };
  swap.onclick = () => ((create = !create), setMode());
  setMode();
  for (const i of [name, pass]) i.addEventListener("input", () => clearErr(msg));
  const nameF = h("div", { class: "field" }, h("label", { class: "mono", for: "f-user" }, "Username"), name);
  const passF = h("div", { class: "field" }, h("label", { class: "mono", for: "f-pass" }, "Password", hintP), h("div", { class: "pw" }, pass, eye));
  btn.onclick = async () => {
    if (!name.value.trim()) return showErr(msg, "Enter your username", nameF);
    if (!pass.value) return showErr(msg, "Enter your password", passF);
    btn.disabled = true;
    label.textContent = create ? "Creating…" : "Logging in…";
    clearErr(msg);
    try {
      const r = await api("/api/auth", { method: "POST", body: JSON.stringify({ name: name.value, pass: pass.value, create }) });
      S.token = r.token;
      S.me = { id: r.id, name: r.name };
      save("token", "me");
      boot();
    } catch (e) {
      const who = "@" + name.value.trim().replace(/^@/, "");
      if (offline(e)) showErr(msg, "No connection");
      else if (e.status === 404) showErr(msg, `No account called ${who}`, nameF);
      else if (e.status === 403) showErr(msg, "Wrong password", passF);
      else if (e.status === 409) showErr(msg, `${who} is taken`, nameF);
      else if (/Password/.test(e.message)) showErr(msg, "Password too short", passF);
      else if (/Username/.test(e.message)) showErr(msg, "That username won't work", nameF);
      else if (e.status === 429) showErr(msg, e.message, e.message.includes("password") ? passF : null);
      else showErr(msg, "Couldn't log in");
      btn.disabled = false;
      label.textContent = create ? "Create account" : "Log in";
    }
  };
  onEnter(name, () => pass.focus());
  onEnter(pass, () => btn.click());
  const line = (d, ...kids) => h("span", { class: "line" }, h("span", { style: `--d:${d}ms` }, ...kids));
  screen("fade",
    h("div", { class: "login" }, h("div", { class: "lin" },
      h("div", { class: "glow-wrap" }, h("div", { class: "glow" })),
      h("div", { class: "top" }, brand(), h("span", { class: "mono" }, "Low-data messenger")),
      h("div", { class: "gap" }),
      h("div", { class: "fold" }, h("div", { class: "hero" },
        h("h1", {}, line(80, "Say more,"), line(200, h("span", { class: "serif" }, "with less."))),
        h("p", { class: "rise", style: "--d:420ms" }, "Texts, photos and videos that barely touch your data plan."))),
      h("div", { class: "form rise", style: "--d:520ms" }, nameF, passF, msg, btn, swap),
      h("div", { class: "fold" }, h("div", { class: "foot mono rise", style: "--d:640ms" }, h("span", {}, "App ≈ 26 KB once"), h("span", {}, "Photo ≈ 40 KB"), h("span", {}, "Text ≈ 0.3 KB"))))));
  typingMode($(".login"), [name, pass]);
  // Tapping these while typing keeps the field focused, so the keyboard stays up.
  for (const b of [swap, eye, btn]) b.addEventListener("mousedown", (e) => e.preventDefault());
}

// On a phone, while typing: the headline folds away and the form rises under the pinned top bar, keeping
// the fields, the button and the "Create an account / Log in" link above the keyboard.
function typingMode(box, inputs) {
  if (!box || !matchMedia("(pointer:coarse)").matches) return;
  let on = false, kbOpen = false, outT, doneT, fullGap = 0;
  const lin = box.firstElementChild, gap = box.querySelector(".gap");
  // The headline really leaves the layout, so the fields truly sit at the top (what Android checks). The
  // space above them moves between fixed sizes, so the keyboard resizing the screen mid-glide can't make it
  // jump; while it moves, the login can't scroll, so Android's own "scroll to the field" has nothing to move.
  const set = (v) => {
    if (on === v) return;
    on = v;
    if (!v) kbOpen = false;
    clearTimeout(doneT);
    if (v && !gap.style.height) fullGap = gap.offsetHeight;
    gap.style.transition = "none";
    gap.style.height = gap.offsetHeight + "px";
    gap.style.flex = "none";
    gap.style.minHeight = "0";
    box.classList.add("moving");
    box.scrollTop = 0;
    void gap.offsetHeight;
    gap.style.transition = `height ${MS.login}ms ${EASE.login}`;
    gap.style.height = (v ? 20 : Math.max(36, fullGap)) + "px";
    box.classList.toggle("typing", v);
    doneT = setTimeout(() => {
      box.classList.remove("moving");
      if (!on) gap.style.cssText = ""; // back to filling the free space
    }, MS.login + 60);
  };
  for (const i of inputs) {
    i.addEventListener("focus", () => (clearTimeout(outT), set(true)));
    // Moving between the two fields briefly leaves neither focused: wait before folding back (no shake).
    i.addEventListener("blur", () => {
      clearTimeout(outT);
      outT = setTimeout(() => !inputs.includes(document.activeElement) && set(false), 180);
    });
  }
  // Elastic ends: when everything fits, dragging stretches the page with growing resistance and it springs
  // back on release. Only a real drag counts (a finger wobbles a few px on every tap).
  const SLOP = 12;
  let y0 = null, live = false;
  box.addEventListener("touchstart", (e) => {
    live = false;
    y0 = box.scrollHeight > box.clientHeight + 1 || e.touches.length > 1 || box.classList.contains("moving") ? null : e.touches[0].clientY;
  }, { passive: true });
  box.addEventListener("touchmove", (e) => {
    if (y0 === null) return;
    let d = e.touches[0].clientY - y0;
    if (!live) {
      if (Math.abs(d) < SLOP) return; // still a tap
      live = true;
      lin.classList.remove("spring");
    }
    d -= Math.sign(d) * SLOP; // start stretching from where the drag began
    const H = box.clientHeight;
    lin.style.setProperty("--pull", Math.sign(d) * (1 - 1 / ((Math.abs(d) * 0.55) / H + 1)) * H * 0.8 + "px");
  }, { passive: true });
  const release = () => {
    y0 = null;
    if (!live) return;
    live = false;
    lin.classList.add("spring");
    lin.style.setProperty("--pull", "0px");
  };
  box.addEventListener("touchend", release);
  box.addEventListener("touchcancel", release);
  // Android's back button hides the keyboard but leaves the field focused: notice the screen growing back.
  K.onResize = () => {
    if (!box.isConnected) return void (K.onResize = null);
    if (!on) return;
    const hgt = viewH();
    if (hgt < K.fullH * 0.8) kbOpen = true;
    else if (kbOpen && hgt > K.fullH * 0.92) {
      document.activeElement?.blur?.();
      set(false);
    }
  };
}
