// Wisp: one-on-one chat with friends, photos and videos, built to use as little data as possible.
// Everything is kept on the phone; the server only sends what the phone doesn't have yet.
import { HIDDEN_CLOSE } from "./config.js";
import { $ } from "./dom.js";
import { S, save, chatMsgs } from "./store.js";
import { connect, wake, abandon, wsSend, updateStatus, sinceRx, saveMeter } from "./net.js";
import { flush, markRead, theirLast } from "./sync.js";
import { showLogin } from "./login.js";
import { showList } from "./list.js";
import { openChat } from "./chat.js";
import { cameraBack } from "./camera.js";
import "./keyboard.js";

export function boot() {
  if (!S.token || !S.me) return showLogin();
  const m = location.hash.match(/^#c(\d+)$/);
  history.replaceState(null, "", location.pathname);
  showList("fade");
  if (m) openChat(+m[1]);
  connect();
}

// ---------- back ----------
// The back arrow slides right away; the browser's history catches up afterwards (waiting for it first added
// a visible pause on phones).
let skipPop = 0;
export function goBack() {
  document.activeElement?.blur?.();
  showList("pop");
  if (history.state?.c != null) {
    skipPop = Date.now();
    history.back();
  }
}
addEventListener("popstate", (e) => {
  if (!S.token) return;
  if (skipPop && Date.now() - skipPop < 2000) return void (skipPop = 0); // we already went back
  skipPop = 0;
  if (cameraBack()) return;
  const open = $(".viewer");
  if (open) return open.remove(); // the back button closes a full-screen photo first
  document.activeElement?.blur?.();
  const own = !e.hasUAVisualTransition; // iPhone's edge swipe already animates; don't do it twice
  e.state?.c != null ? openChat(e.state.c, false, own ? "push" : "") : showList(own ? "pop" : "");
});

// ---------- lifecycle ----------
let hideT;
document.addEventListener("visibilitychange", () => {
  if (document.hidden) {
    hideT = setTimeout(() => S.ws?.close(1000), HIDDEN_CLOSE); // no background data use
    return saveMeter();
  }
  clearTimeout(hideT);
  if (S.peer != null) {
    if (S.unread[S.peer]) (S.unread[S.peer] = 0), save("unread");
    const pid = S.peer;
    chatMsgs(pid).then((ms) => S.peer === pid && markRead(pid, theirLast(ms, pid))); // back in the chat: it's read
  }
  if (S.ws?.readyState === 1) wsSend("p", true); // a quick check (~0.2 KB): the connection may have died while away
  if (!S.set.ultra || sinceRx() > 60_000) wake(); // Ultra saver: not for a quick app switch
  flush();
});
addEventListener("pagehide", saveMeter);
// Switching between Wi-Fi and mobile data kills the old connection: start a new one right away.
addEventListener("online", () => (S.ws ? abandon() : !S.set.ultra && wake(), updateStatus(), flush()));
addEventListener("offline", updateStatus);

// ---------- updates & notifications ----------
if ("serviceWorker" in navigator) {
  // When an update is installed, reload once so the phone runs the new version right away.
  const hadController = !!navigator.serviceWorker.controller;
  let reloaded = false;
  navigator.serviceWorker.addEventListener("controllerchange", () => {
    if (!hadController || reloaded) return;
    reloaded = true;
    location.reload();
  });
  navigator.serviceWorker.register("/sw.js", { updateViaCache: "imports" }).catch(() => {});
  // A notification was tapped (open that chat), or arrived while the app is open but resting (fetch it).
  navigator.serviceWorker.addEventListener("message", (e) => {
    if (e.data?.open != null && S.token) openChat(+e.data.open);
    if ((e.data?.wake || e.data?.open != null) && S.token && !S.ws) wake();
  });
}

boot();
