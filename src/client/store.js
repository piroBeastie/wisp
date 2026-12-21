// What's kept on the phone: small things in localStorage, messages and media in IndexedDB.
// (The "lc." prefix and "lowchat" database name are from the app's first name; renaming them would make
// every phone download its whole history again.)
import { DEFAULTS } from "./config.js";

export const LS = {
  get(k, d) {
    try {
      const v = localStorage.getItem("lc." + k);
      return v == null ? d : JSON.parse(v);
    } catch {
      return d;
    }
  },
  set(k, v) {
    try {
      localStorage.setItem("lc." + k, JSON.stringify(v));
    } catch {}
  },
};

// The app's state. Keys saved to localStorage are written with save("key").
export const S = {
  token: LS.get("token"),
  me: LS.get("me"), // {id, name}
  friends: LS.get("friends", {}), // id -> {n, on, seen}
  rq: LS.get("rq", []), // friend requests to me: [[id, name, ts]]
  rs: LS.get("rs", []), // requests I sent, waiting for an answer: [[id, name]]
  seen: LS.get("seen", {}), // friend id -> how far I've read their messages (message id)
  seenBy: LS.get("seenBy", {}), // friend id -> how far they've read mine
  lastId: LS.get("lastId", 0), // newest message id on this phone (the server sends only newer ones)
  last: LS.get("last", {}), // friend id -> {t, b, f}: the chat list preview
  unread: LS.get("unread", {}),
  pending: LS.get("pending", []), // message ids waiting to be sent
  set: { ...DEFAULTS, ...LS.get("set", {}) },
  peer: null, // the open chat
  ws: null,
  ready: false, // connected and synced
  sent: new Set(), // sent on this connection, waiting for the server's ack
  restoring: false, // downloading the history after logging in again
};
export const save = (...keys) => keys.forEach((k) => LS.set(k, S[k]));

// ---------- IndexedDB: "m" messages (by client id c, indexed by chat p), "b" blobs ----------
// Blob keys: <media id> received/sent media · "L"+c local file waiting to upload · "P"+id partial download
// · "V"+key video still picture.
let dbp;
export function db() {
  return (dbp ||= new Promise((res, rej) => {
    const r = indexedDB.open("lowchat", 1);
    r.onupgradeneeded = () => {
      const d = r.result;
      d.createObjectStore("m", { keyPath: "c" }).createIndex("p", "p");
      d.createObjectStore("b");
    };
    r.onsuccess = () => res(r.result);
    r.onerror = () => rej(r.error);
  }));
}
async function idb(store, mode, fn) {
  const d = await db();
  return new Promise((res, rej) => {
    const t = d.transaction(store, mode);
    const r = fn(t.objectStore(store));
    t.oncomplete = () => res(r ? r.result : undefined);
    t.onerror = t.onabort = () => rej(t.error);
  });
}
export const getMsg = (c) => idb("m", "readonly", (s) => s.get(c));
export const putMsg = (m) => idb("m", "readwrite", (s) => s.put(m));
export const delMsg = (c) => idb("m", "readwrite", (s) => s.delete(c));
export const chatMsgs = (p) => idb("m", "readonly", (s) => s.index("p").getAll(p));
export const getBlob = (k) => idb("b", "readonly", (s) => s.get(k));
export const putBlob = (k, b) => idb("b", "readwrite", (s) => s.put(b, k));
export const delBlob = (k) => idb("b", "readwrite", (s) => s.delete(k));

// Saves many messages in one transaction and returns the copies they replaced (fast history restore).
export async function putMsgs(ms) {
  const d = await db();
  return new Promise((res, rej) => {
    const t = d.transaction("m", "readwrite"), s = t.objectStore("m"), olds = new Array(ms.length);
    ms.forEach((m, k) => {
      s.get(m.c).onsuccess = (e) => {
        olds[k] = e.target.result;
        s.put(m);
      };
    });
    t.oncomplete = () => res(olds);
    t.onerror = t.onabort = () => rej(t.error);
  });
}

export async function wipe() {
  for (const k of Object.keys(localStorage)) if (k.startsWith("lc.") && k !== "lc.usage") localStorage.removeItem(k);
  try {
    (await db()).close();
  } catch {}
  indexedDB.deleteDatabase("lowchat");
}
