// Settings (with the data meter) and Android notifications.
import { VERSION, BUILD, IOS } from "./config.js";
import { h, toast } from "./dom.js";
import { S, LS, save } from "./store.js";
import { fmtBytes } from "./format.js";
import { api, wsSend, wake, updateStatus, usage } from "./net.js";
import { logout } from "./sync.js";
import { refreshList } from "./list.js";
import { sheet } from "./sheets.js";

export function showSettings() {
  const u = usage();
  // iPhone-style segmented control with a note underneath; it dims while Ultra saver is on.
  const segs = [];
  const seg = (key, opts, ultraNote) => {
    const wrap = h("div", { class: "seg", role: "group" });
    const note = h("p", { class: "note" });
    const say = () => {
      note.textContent = S.set.ultra ? ultraNote : (opts.find(([v]) => v === S.set[key]) || opts[0])[2];
      wrap.classList.toggle("off", !!S.set.ultra);
    };
    opts.forEach(([val, label], i) => {
      const b = h("button", { class: S.set[key] === val ? "on" : "" }, label);
      if (S.set[key] === val) wrap.style.setProperty("--i", i);
      b.onclick = () => {
        S.set[key] = val;
        save("set");
        wrap.style.setProperty("--i", i);
        for (const x of wrap.children) x.classList.toggle("on", x === b);
        say();
      };
      wrap.append(b);
    });
    say();
    segs.push(say);
    return [wrap, note];
  };
  const tog = (key, label, onChange) => {
    const i = h("input", { type: "checkbox", class: "sw", "aria-label": label });
    i.checked = !!S.set[key];
    i.onchange = () => ((S.set[key] = i.checked), save("set"), onChange?.(i.checked));
    return h("label", { class: "cell" }, h("span", {}, label), i);
  };
  const ultra = tog("ultra", "Ultra saver", (on) => {
    wsSend({ a: "z", q: on ? 1 : 0 }); // the server stops (or restarts) sending online status and previews
    if (!on && !S.ws) wake();
    updateStatus();
    refreshList();
    segs.forEach((say) => say());
  });
  const notif = h("div", { class: "sheet-b" });
  sheet("Settings", h("div", { class: "sheet-b" },
    h("div", { class: "stats" },
      h("div", { class: "stat hl" }, h("span", { class: "mono" }, "Today"), h("b", {}, fmtBytes(u.today))),
      h("div", { class: "stat" }, h("span", { class: "mono" }, "This month"), h("b", {}, fmtBytes(u.month)))),
    h("div", { class: "cells" }, ultra),
    h("p", { class: "note" }, "Uses the least data possible. No online status or previews, smaller photos and videos that load when you tap them, and no connection while idle. New messages arrive as notifications."),
    h("div", { class: "sec mono" }, "Photo quality"),
    seg("photo", [["saver", "Saver", "About 40 KB per photo."], ["better", "Better", "About 120 KB per photo. Sharper, but uses 3 times the data."]], "Ultra saver is on, so photos use about 20 KB."),
    h("div", { class: "sec mono" }, "Video quality"),
    seg("video", [["saver", "Saver", "Up to 3 MB per minute of video."], ["better", "Better", "Up to 6.5 MB per minute of video."]], "Ultra saver is on, so videos use up to 1.7 MB per minute."),
    h("div", { class: "sec mono" }, "Download automatically"),
    h("div", { class: "cells" }, tog("autoPhoto", "Photos"), tog("autoVideo", "Videos")),
    notif,
    h("div", { class: "sec mono" }, "Account"),
    h("div", { class: "cells" },
      h("div", { class: "cell" }, h("span", {}, "Username"), h("span", { class: "v" }, "@" + S.me.name)),
      h("div", { class: "cell" }, h("span", {}, "App version"), h("span", { class: "v mono", title: "Build " + BUILD }, VERSION))),
    h("button", { class: "btn danger", onclick: () => confirm("Log out? Chats on this phone will be removed.") && logout() }, "Log out")));
  if ("PushManager" in window && "serviceWorker" in navigator && window.Notification && !IOS) {
    const sw = h("input", { type: "checkbox", class: "sw", "aria-label": "Notifications" });
    sw.checked = Notification.permission === "granted";
    sw.disabled = true;
    sw.onchange = async () => {
      sw.disabled = true;
      sw.checked = sw.checked ? !!(await enablePush()) : !(await disablePush());
      sw.disabled = false;
    };
    notif.append(h("div", { class: "sec mono" }, "Notifications"), h("div", { class: "cells" }, h("label", { class: "cell" }, h("span", {}, "New message alerts"), sw)));
    navigator.serviceWorker.ready.then(async (reg) => {
      sw.checked = Notification.permission === "granted" && !!(await reg.pushManager.getSubscription());
      sw.disabled = false;
    });
  }
}

// ---------- Android notifications (Web Push) ----------
function b64uToBytes(s) {
  const b = atob(s.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((s.length + 3) % 4));
  return Uint8Array.from(b, (c) => c.charCodeAt(0));
}
async function vapidKey() {
  let k = LS.get("vapid");
  if (!k) {
    k = (await api("/api/vapid")).k || "";
    if (k) LS.set("vapid", k);
  }
  return k;
}
export async function enablePush() {
  try {
    const k = await vapidKey();
    if (!k) return toast("Notifications aren't set up on the server");
    if ((await Notification.requestPermission()) !== "granted") return toast("Notifications were blocked");
    const reg = await navigator.serviceWorker.ready;
    const sub = (await reg.pushManager.getSubscription()) || (await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64uToBytes(k) }));
    await api("/api/sub", { method: "POST", body: JSON.stringify(sub) });
    toast("Notifications on");
    return true;
  } catch (e) {
    toast("Couldn't turn on notifications: " + e.message);
  }
}
// Off: stops the phone's subscription and tells the server to stop sending.
async function disablePush() {
  try {
    await api("/api/sub", { method: "POST", body: "null" });
    const reg = await navigator.serviceWorker.ready;
    await (await reg.pushManager.getSubscription())?.unsubscribe();
    toast("Notifications off");
    return true;
  } catch (e) {
    toast("Couldn't turn off notifications: " + e.message);
    return false;
  }
}
