// The chat list: friend requests, chats (newest first) and requests I've sent.
import { h, $, ico, I, brand, onEnter, sleep } from "./dom.js";
import { S, LS } from "./store.js";
import { fmtShort } from "./format.js";
import { updateStatus } from "./net.js";
import { answerReq, cancelReq } from "./sync.js";
import { screen, settled } from "./motion.js";
import { openChat } from "./chat.js";
import { openCamera } from "./camera.js";
import { stopNear, revokeAll } from "./media.js";
import { grabKeyboard } from "./keyboard.js";
import { addFriendSheet } from "./friends.js";
import { showSettings, enablePush } from "./settings.js";

let listTop = 0, listDue = false;
export const rememberListTop = () => (listTop = $("#lm")?.scrollTop ?? listTop);

export function showList(anim) {
  S.peer = null;
  stopNear();
  revokeAll();
  const main = h("main", { id: "lm" }, listBody(anim === "fade"));
  const nav = h("div", { class: "nav" },
    brand(),
    h("span", { class: "sp" }),
    h("span", { id: "status", class: "status mono" }),
    h("button", { class: "nb", "aria-label": "Add friend", onclick: addFriendSheet }, ico(I.addUser, 1.7)),
    h("button", { class: "nb", "aria-label": "Settings", onclick: showSettings }, ico(I.gear, 1.7)));
  main.onscroll = () => nav.classList.toggle("solid", main.scrollTop > 24);
  screen(anim, nav, main);
  main.scrollTop = listTop; // come back to where you were
  updateStatus();
}

// New messages or friends: update the list where it is. Never interrupts a screen change or moves the scroll.
export function refreshList() {
  if (listDue) return;
  listDue = true;
  // Wait for a screen change to finish, but never longer than 0.6 s (e.g. the app was put away mid-slide).
  Promise.race([settled(), sleep(600)]).then(() => {
    listDue = false;
    const main = $("#lm");
    if (S.peer != null || !main) return;
    const top = main.scrollTop;
    main.replaceChildren(...listBody(false));
    main.scrollTop = top;
  });
}

const onlineN = () => (S.set.ultra ? 0 : Object.values(S.friends).filter((f) => f.on).length);
export function onlineCount() {
  const el = $("#onl");
  if (!el) return;
  const n = onlineN();
  el.textContent = n ? `● ${n} online` : "";
}
export function avatar(id) {
  const f = S.friends[id] || { n: "?" };
  return h("span", { class: `av${f.on && !S.set.ultra ? " on" : ""}`, "data-av": id }, f.n[0].toUpperCase(), h("i", { "aria-hidden": "true" }));
}
const initial = (n) => h("span", { class: "av" }, n[0].toUpperCase());
const reqRow = (n, sub, ...right) =>
  h("div", { class: "row req" }, initial(n), h("div", { class: "t" }, h("div", { class: "n" }, h("span", {}, n)), h("div", { class: "p" }, h("span", {}, sub))), ...right);

function listBody(stagger) {
  const fr = Object.entries(S.friends)
    .map(([id, f]) => ({ id: +id, ...f }))
    .sort((a, b) => (S.last[b.id]?.t || 0) - (S.last[a.id]?.t || 0) || a.n.localeCompare(b.n));
  const online = onlineN();
  const out = [
    h("div", { class: "head" },
      h("h1", { class: stagger ? "rise" : "" }, "Chats", fr.length ? h("sup", {}, String(fr.length).padStart(2, "0")) : ""),
      h("span", { id: "onl", class: "mono" }, online ? `● ${online} online` : "")),
  ];
  if (/Android/i.test(navigator.userAgent) && "PushManager" in window && window.Notification?.permission === "default" && !LS.get("hintNo") && fr.length) {
    const hint = h("div", { class: "hint" },
      h("span", {}, "Get a notice when a message arrives?"),
      h("button", { onclick: () => (LS.set("hintNo", 1), hint.remove()) }, "Later"),
      h("button", { class: "go", onclick: async () => (hint.remove(), await enablePush()) }, "Turn on"));
    out.push(hint);
  }
  // Friend requests to me: accept or decline right here.
  if (S.rq.length) {
    const box = h("div", { class: "list" });
    for (const [id, n] of S.rq) {
      const row = reqRow(n, "Wants to be friends");
      if (stagger) row.classList.add("rise");
      row.append(
        h("button", { class: "dec", "aria-label": `Decline ${n}`, onclick: () => answerReq(id, n, false, row) }, ico(I.x, 1.8)),
        h("button", { class: "acc", onclick: () => answerReq(id, n, true, row) }, "Accept"));
      box.append(row);
    }
    out.push(h("div", { class: "lsec mono" }, "Requests"), box);
  }
  if (!fr.length && !S.rq.length) {
    out.push(h("div", { class: `empty${stagger ? " rise" : ""}`, style: "--d:120ms" },
      h("h2", {}, "Quiet in here."),
      h("p", {}, `Add a friend by their username to start. Yours is @${S.me.name}.`),
      h("button", { class: "btn", onclick: addFriendSheet }, h("span", {}, "Add a friend"), ico(I.arrow))));
  }
  const list = h("div", { class: "list" });
  fr.forEach((f, i) => {
    const l = S.last[f.id], u = S.unread[f.id];
    const cam = h("button", { class: "cam", "aria-label": `Send a photo or video to ${f.n}` }, ico(I.camera, 1.7));
    cam.onclick = (e) => (e.stopPropagation(), openCamera(f.id));
    const row = h("div", {
      class: `row${u ? " unread" : ""}${stagger ? " rise" : ""}`,
      style: stagger ? `--d:${80 + i * 45}ms` : null,
      role: "button",
      tabindex: 0,
      onclick: () => (grabKeyboard(), openChat(f.id, true, "push", true)),
    },
      avatar(f.id),
      h("div", { class: "t" },
        h("div", { class: "n" }, h("span", {}, f.n), l ? h("time", { class: "mono" }, fmtShort(l.t)) : ""),
        h("div", { class: "p" },
          h("span", {}, l ? [l.f === S.me.id ? h("em", {}, "You: ") : "", l.b] : h("em", {}, "Say hi")),
          u ? h("b", { class: "badge" }, u) : "")),
      cam);
    onEnter(row, () => openChat(f.id));
    list.append(row);
  });
  out.push(list);
  // Requests I sent, until they answer.
  if (S.rs.length) {
    const box = h("div", { class: "list" });
    for (const [id, n] of S.rs) {
      const btn = h("button", { class: "cancel" }, "Cancel");
      btn.onclick = () => cancelReq(id, n, btn);
      const row = reqRow(n, "Waiting for them to accept", btn);
      row.classList.add("sent");
      box.append(row);
    }
    out.push(h("div", { class: "lsec mono" }, "Sent"), box);
  }
  return out;
}
