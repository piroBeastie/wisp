// Add a friend: sends a request (or, if they already asked, makes you friends right away).
import { h, ico, I, toast, onEnter } from "./dom.js";
import { S } from "./store.js";
import { api, offline } from "./net.js";
import { setReqs, addFriendLocally } from "./sync.js";
import { refreshList } from "./list.js";
import { sheet } from "./sheets.js";
import { showErr, clearErr } from "./login.js";

export function addFriendSheet() {
  const inp = h("input", { id: "f-friend", autocapitalize: "none", autocorrect: "off", spellcheck: "false", enterkeyhint: "done" });
  const msg = h("div", { class: "err", role: "alert" });
  const field = h("div", { class: "field" }, h("label", { class: "mono", for: "f-friend" }, "Their username"), inp);
  inp.addEventListener("input", () => clearErr(msg));
  const label = h("span", {}, "Send request");
  const btn = h("button", { class: "btn" }, label, ico(I.arrow));
  const close = sheet("Add a friend", h("div", { class: "sheet-b" },
    field,
    msg,
    h("p", { class: "muted small" }, `They'll get a request to accept. Your username is @${S.me.name}: share it so friends can add you too.`),
    btn));
  btn.onclick = async () => {
    const name = inp.value.trim().replace(/^@/, "");
    if (!name) return showErr(msg, "Type their username", field);
    if (name.toLowerCase() === S.me.name.toLowerCase()) return showErr(msg, "That's your own username", field);
    btn.disabled = true;
    label.textContent = "Sending…";
    clearErr(msg);
    try {
      const r = await api("/api/friend", { method: "POST", body: JSON.stringify({ name }) });
      inp.blur();
      close();
      if (r.state === "sent") {
        if (!S.rs.some(([i]) => i === r.id)) setReqs(S.rq, [[r.id, r.name], ...S.rs]);
        toast(`Request sent to ${r.name}`);
      } else {
        // Already friends, or they had asked me first (so this was a yes).
        addFriendLocally(r.id, r.name);
        if (r.added) setReqs(S.rq.filter(([i]) => i !== r.id), S.rs);
        refreshList();
        toast(r.added ? `You and ${r.name} are now friends` : `You're already friends with ${r.name}`);
      }
    } catch (e) {
      if (offline(e)) showErr(msg, "No connection");
      else if (e.status === 404) showErr(msg, `No one called @${name}`, field);
      else if (e.status === 429) showErr(msg, e.message, field);
      else showErr(msg, "Couldn't add them", field);
      btn.disabled = false;
      label.textContent = "Send request";
    }
  };
  onEnter(inp, () => btn.click());
}
