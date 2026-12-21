// Wisp server: one Cloudflare Worker in front of one Durable Object ("Hub") that keeps everything in SQLite:
// users, friends and requests, messages, read positions, media (in 1 MB chunks) and rate-limit counters.
// Phones keep one WebSocket for messages; media goes over plain HTTP (resumable both ways).
import { DurableObject } from "cloudflare:workers";
import { sendPush, vapidPublicKey, b64u } from "./webpush.js";

const CHUNK = 1_000_000; // SQLite rows top out at 2 MB, so media is stored in 1 MB chunks
const MAX_UPLOAD = 40_000_000; // 40 MB hard cap per file
const KEEP_MEDIA_MS = 30 * 864e5; // photos/videos are deleted from the server after 30 days
const PAGE = 300; // messages per sync page

// Rate limits: [how many, per how long]. Generous for real people, tight for scripts.
const LIMITS = {
  wrongPass: [8, 15 * 60e3], // wrong passwords for one username, then that username is locked for the rest of the window
  wrongPassIp: [30, 60 * 60e3], // wrong passwords from one network
  create: [5, 864e5], // new accounts from one network per day
  friend: [30, 60 * 60e3], // friend lookups per user per hour (also stops guessing usernames)
  upBytes: [500e6, 864e5], // upload bytes per user per day
  msg: [60, 60e3], // messages per user per minute
  sync: [30, 60e3], // history requests per user per minute
  read: [120, 60e3], // "read up to here" updates per user per minute
};
const MAX_OPEN_UPLOADS = 8; // unfinished uploads per user
const MAX_SENT_REQUESTS = 50; // friend requests waiting for an answer, per user
// Only types the app makes (no SVG or HTML, which could carry scripts).
const MEDIA_TYPES = /^(image\/(jpeg|webp|png|gif|avif)|video\/(mp4|webm|quicktime|3gpp|x-matroska))$/;
// Notifications may only go to real browser push services, never to any other address.
const PUSH_HOSTS = /^https:\/\/([\w-]+\.)*(fcm\.googleapis\.com|push\.services\.mozilla\.com|push\.apple\.com|notify\.windows\.com)\//;

const te = new TextEncoder();
const json = (d, status = 200) =>
  new Response(JSON.stringify(d), {
    status,
    headers: { "Content-Type": "application/json", "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" },
  });
const randomId = (bytes) => b64u.enc(crypto.getRandomValues(new Uint8Array(bytes)));
const mins = (ms) => Math.max(1, Math.ceil(ms / 60e3));
// Small JSON bodies only (a huge body is never a real request).
async function readJson(req) {
  const t = await req.text();
  if (t.length > 65_536) throw new Error("Request too large");
  return JSON.parse(t || "null") || {};
}
// Compares without leaking, through timing, how much of a password hash matched.
function sameHash(a, b) {
  const x = te.encode(a), y = te.encode(b);
  return x.length === y.length && crypto.subtle.timingSafeEqual(x, y);
}

async function hashPassword(pass, salt) {
  const key = await crypto.subtle.importKey("raw", te.encode(pass), "PBKDF2", false, ["deriveBits"]);
  const bits = await crypto.subtle.deriveBits({ name: "PBKDF2", hash: "SHA-256", salt, iterations: 100_000 }, key, 256);
  return b64u.enc(bits);
}

export default {
  async fetch(req, env) {
    const { pathname } = new URL(req.url);
    if (pathname.startsWith("/api/") || pathname === "/ws") {
      // Floods from one network are turned away here, at Cloudflare's edge.
      const ip = req.headers.get("CF-Connecting-IP") || "local";
      const limiter = pathname === "/api/auth" ? env.AUTH_LIMIT : env.API_LIMIT;
      if (limiter && !(await limiter.limit({ key: ip })).success)
        return json({ e: pathname === "/api/auth" ? "Too many tries. Wait a minute." : "Too many requests. Wait a minute." }, 429);
      return env.HUB.get(env.HUB.idFromName("main")).fetch(req);
    }
    return env.ASSETS.fetch(req);
  },
};

export class Hub extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.sql = ctx.storage.sql;
    this.sql.exec(`
      CREATE TABLE IF NOT EXISTS users (
        id INTEGER PRIMARY KEY, name TEXT UNIQUE COLLATE NOCASE, pw TEXT, salt TEXT,
        token TEXT UNIQUE, sub TEXT, seen INTEGER, ts INTEGER);
      CREATE TABLE IF NOT EXISTS friends (a INTEGER, b INTEGER, PRIMARY KEY (a, b));
      CREATE TABLE IF NOT EXISTS msgs (
        id INTEGER PRIMARY KEY AUTOINCREMENT, frm INTEGER, too INTEGER, c TEXT, ts INTEGER,
        k TEXT, b TEXT, m TEXT, h TEXT, x TEXT, UNIQUE (frm, c));
      CREATE INDEX IF NOT EXISTS msgs_too ON msgs (too, id);
      CREATE TABLE IF NOT EXISTS media (id TEXT PRIMARY KEY, owner INTEGER, type TEXT, size INTEGER, ts INTEGER);
      CREATE TABLE IF NOT EXISTS chunks (id TEXT, i INTEGER, data BLOB, PRIMARY KEY (id, i));
      CREATE TABLE IF NOT EXISTS hits (k TEXT PRIMARY KEY, n INTEGER, until INTEGER);
      -- Friend requests. hid = 1: declined (hidden from the person asked; the sender still sees "Requested").
      CREATE TABLE IF NOT EXISTS requests (frm INTEGER, too INTEGER, ts INTEGER, hid INTEGER DEFAULT 0, PRIMARY KEY (frm, too));
      CREATE INDEX IF NOT EXISTS requests_too ON requests (too);
      -- Read positions: rd has read frm's messages up to message id upto.
      CREATE TABLE IF NOT EXISTS reads (rd INTEGER, frm INTEGER, upto INTEGER, PRIMARY KEY (rd, frm));
      CREATE INDEX IF NOT EXISTS reads_frm ON reads (frm);
      CREATE INDEX IF NOT EXISTS msgs_m ON msgs (m);
    `);
    this.mem = new Map(); // fast per-minute counters for chat messages (no disk write per message)
    // Older databases: media rows get a "done" flag (existing rows count as complete).
    try {
      this.sql.exec("ALTER TABLE media ADD COLUMN done INTEGER DEFAULT 1");
    } catch {}
    // lean = Ultra saver is on: full message text in notifications, no online/offline broadcasts.
    try {
      this.sql.exec("ALTER TABLE users ADD COLUMN lean INTEGER DEFAULT 0");
    } catch {}
    // Keep-alive pings are answered without waking the object up.
    ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair("p", "o"));
  }

  // ---------- rate limits ----------
  // Fixed-window counter kept on disk (survives restarts). Returns false once the limit is used up.
  hit(key, [max, ms], add = 1) {
    const now = Date.now();
    const r = this.sql.exec("SELECT n, until FROM hits WHERE k = ?", key).toArray()[0];
    if (!r || r.until <= now) {
      this.sql.exec("INSERT OR REPLACE INTO hits (k, n, until) VALUES (?, ?, ?)", key, add, now + ms);
      return add <= max;
    }
    if (r.n + add > max) return false;
    this.sql.exec("UPDATE hits SET n = n + ? WHERE k = ?", add, key);
    return true;
  }
  // Milliseconds until the limit frees up again (0 = not blocked). Doesn't count anything.
  blocked(key, [max]) {
    const r = this.sql.exec("SELECT n, until FROM hits WHERE k = ?", key).toArray()[0];
    return r && r.until > Date.now() && r.n >= max ? r.until - Date.now() : 0;
  }
  allow(key, [max, ms]) {
    const now = Date.now();
    let r = this.mem.get(key);
    if (!r || r.until <= now) this.mem.set(key, (r = { n: 0, until: now + ms }));
    return ++r.n <= max ? 0 : r.until - now;
  }

  // ---------- helpers ----------
  userByToken(t) {
    if (!t) return null;
    return this.sql.exec("SELECT id, name FROM users WHERE token = ?", t).toArray()[0] || null;
  }
  online(id) {
    return this.ctx.getWebSockets(String(id)).some((ws) => ws.readyState === 1);
  }
  friendIds(uid) {
    return this.sql.exec("SELECT b FROM friends WHERE a = ?", uid).toArray().map((r) => r.b);
  }
  // [[id, name, online 0/1, lastSeen]]
  friends(uid) {
    return this.sql
      .exec("SELECT u.id, u.name, u.seen FROM friends f JOIN users u ON u.id = f.b WHERE f.a = ? ORDER BY u.name", uid)
      .toArray()
      .map((r) => [r.id, r.name, this.online(r.id) ? 1 : 0, r.seen || 0]);
  }
  // Requests to me (waiting for my answer) and requests I sent (waiting for theirs).
  reqs(uid) {
    return {
      rq: this.sql
        .exec("SELECT u.id, u.name, r.ts FROM requests r JOIN users u ON u.id = r.frm WHERE r.too = ? AND r.hid = 0 ORDER BY r.ts DESC", uid)
        .toArray()
        .map((r) => [r.id, r.name, r.ts]),
      rs: this.sql
        .exec("SELECT u.id, u.name FROM requests r JOIN users u ON u.id = r.too WHERE r.frm = ? ORDER BY r.ts DESC", uid)
        .toArray()
        .map((r) => [r.id, r.name]),
    };
  }
  pushReqs(ids) {
    for (const id of new Set(ids)) this.sendTo([id], { a: "q", ...this.reqs(id) });
  }
  makeFriends(a, b) {
    this.sql.exec("INSERT OR IGNORE INTO friends (a, b) VALUES (?, ?), (?, ?)", a, b, b, a);
    this.sql.exec("DELETE FROM requests WHERE (frm = ? AND too = ?) OR (frm = ? AND too = ?)", a, b, b, a);
    this.sendTo([a], { a: "f", fs: this.friends(a) });
    this.sendTo([b], { a: "f", fs: this.friends(b) });
    this.pushReqs([a, b]);
  }
  // sm: how far I've read each friend's messages. sb: how far each friend has read mine.
  seenLists(uid) {
    return {
      sm: this.sql.exec("SELECT frm, upto FROM reads WHERE rd = ?", uid).toArray().map((r) => [r.frm, r.upto]),
      sb: this.sql.exec("SELECT rd, upto FROM reads WHERE frm = ?", uid).toArray().map((r) => [r.rd, r.upto]),
    };
  }
  isFriend(a, b) {
    return this.sql.exec("SELECT 1 FROM friends WHERE a = ? AND b = ?", a, b).toArray().length > 0;
  }
  // quiet = Ultra saver: messages come without their blurry photo previews.
  since(uid, after, quiet) {
    const rows = this.sql
      .exec("SELECT * FROM msgs WHERE id > ? AND (frm = ? OR too = ?) ORDER BY id LIMIT ?", after, uid, uid, PAGE + 1)
      .toArray();
    const out = { ms: rows.slice(0, PAGE).map((r) => toMsg(r, quiet)) };
    if (rows.length > PAGE) out.more = true;
    return out;
  }
  // Ultra saver phones get `quietData` instead (null = nothing at all, e.g. online/offline updates).
  // `skip`: a socket that shouldn't get it (the phone the update came from).
  sendTo(ids, data, quietData, skip) {
    const s = JSON.stringify(data);
    const q = quietData === undefined ? s : quietData && JSON.stringify(quietData);
    for (const id of new Set(ids))
      for (const ws of this.ctx.getWebSockets(String(id))) {
        if (ws === skip) continue;
        const out = ws.deserializeAttachment()?.q ? q : s;
        if (!out) continue;
        try {
          ws.send(out);
        } catch {}
      }
  }

  // ---------- HTTP ----------
  async fetch(req) {
    const url = new URL(req.url);
    const p = url.pathname;
    try {
      if (p === "/ws") return this.openSocket(req, url);
      if (p === "/api/auth" && req.method === "POST") return await this.auth(await readJson(req), req.headers.get("CF-Connecting-IP") || "local");
      if (p === "/api/vapid") return json({ k: vapidPublicKey(this.env) });
      if (p === "/api/admin" && req.method === "GET") return this.admin(req);

      const user = this.userByToken((req.headers.get("Authorization") || "").replace(/^Bearer /, ""));
      if (!user) return json({ e: "Please log in again" }, 401);

      if (p === "/api/friend" && req.method === "POST") return await this.addFriend(await readJson(req), user);
      if (p === "/api/friend/answer" && req.method === "POST") return this.answer(await readJson(req), user);
      if (p === "/api/friend/cancel" && req.method === "POST") return this.cancel(await readJson(req), user);
      if (p === "/api/up/new" && req.method === "POST") return this.upNew(await readJson(req), user);
      const piece = p.match(/^\/api\/up\/([\w-]+)$/);
      if (piece && req.method === "PUT") return await this.upPiece(piece[1], +url.searchParams.get("at"), req, user);
      if (p.startsWith("/api/m/")) return this.download(p.slice(7), req.headers.get("Range"), user);
      if (p === "/api/sub" && req.method === "POST") return this.subscribe(await readJson(req), user);
      return json({ e: "Not found" }, 404);
    } catch (e) {
      return json({ e: e.message || String(e) }, 400);
    }
  }

  async auth({ name, pass, create }, ip) {
    name = String(name || "").trim().replace(/^@/, "");
    pass = String(pass || "");
    if (!/^[a-zA-Z0-9_.]{3,20}$/.test(name)) return json({ e: "Username: 3–20 letters, numbers, _ or ." }, 400);
    if (pass.length < 6) return json({ e: "Password must be at least 6 characters" }, 400);
    if (pass.length > 200) return json({ e: "Password is too long (200 characters max)" }, 400);
    const u = this.sql.exec("SELECT * FROM users WHERE name = ?", name).toArray()[0];

    if (create) {
      if (u) return json({ e: "That username is taken" }, 409);
      if (!this.hit("create:" + ip, LIMITS.create)) return json({ e: "Too many new accounts from this network today. Try again tomorrow." }, 429);
      const salt = crypto.getRandomValues(new Uint8Array(16));
      const token = randomId(24);
      this.sql.exec(
        "INSERT INTO users (name, pw, salt, token, ts) VALUES (?, ?, ?, ?, ?)",
        name, await hashPassword(pass, salt), b64u.enc(salt), token, Date.now(),
      );
      const id = this.sql.exec("SELECT id FROM users WHERE token = ?", token).one().id;
      return json({ id, name, token });
    }
    if (!u) return json({ e: "No account with that username" }, 404);
    // Locked usernames and networks are refused before the (slow) password check runs.
    const wait = this.blocked("pw:" + u.id, LIMITS.wrongPass) || this.blocked("pwip:" + ip, LIMITS.wrongPassIp);
    if (wait) return json({ e: `Too many wrong passwords. Try again in ${mins(wait)} min.` }, 429);
    if (!sameHash(await hashPassword(pass, b64u.dec(u.salt)), u.pw)) {
      this.hit("pw:" + u.id, LIMITS.wrongPass);
      this.hit("pwip:" + ip, LIMITS.wrongPassIp);
      return json({ e: "Wrong password" }, 403);
    }
    this.sql.exec("DELETE FROM hits WHERE k = ?", "pw:" + u.id); // the right password clears the count
    return json({ id: u.id, name: u.name, token: u.token });
  }

  async addFriend({ name }, user) {
    if (!this.hit("friend:" + user.id, LIMITS.friend)) return json({ e: "Too many friend requests. Try again in an hour." }, 429);
    name = String(name || "").trim().replace(/^@/, "");
    const f = this.sql.exec("SELECT id, name FROM users WHERE name = ?", name).toArray()[0];
    if (!f) return json({ e: `No one is called “${name}”` }, 404);
    if (f.id === user.id) return json({ e: "That's you 🙂" }, 400);
    if (this.isFriend(user.id, f.id)) return json({ id: f.id, name: f.name, state: "friends" });
    // They already asked me (even if I declined before): adding them back means yes.
    if (this.sql.exec("SELECT 1 FROM requests WHERE frm = ? AND too = ?", f.id, user.id).toArray().length) {
      this.makeFriends(user.id, f.id);
      return json({ id: f.id, name: f.name, state: "friends", added: true });
    }
    const waiting = this.sql.exec("SELECT COUNT(*) AS n FROM requests WHERE frm = ?", user.id).one().n;
    if (waiting >= MAX_SENT_REQUESTS) return json({ e: "Too many requests waiting for an answer. Cancel some first." }, 429);
    // (Checked explicitly: SQLite counts an ignored duplicate as a written row.)
    const fresh = !this.sql.exec("SELECT 1 FROM requests WHERE frm = ? AND too = ?", user.id, f.id).toArray().length;
    if (fresh) this.sql.exec("INSERT INTO requests (frm, too, ts, hid) VALUES (?, ?, ?, 0)", user.id, f.id, Date.now());
    this.pushReqs(fresh ? [user.id, f.id] : [user.id]);
    // A notification at most once a day per person (cancel + re-send can't be used to spam).
    if (fresh && !this.online(f.id) && this.hit(`rqn:${user.id}:${f.id}`, [1, 864e5]))
      await this.notify(f.id, user.id, null, "wants to be friends");
    return json({ id: f.id, name: f.name, state: "sent" });
  }

  answer({ id, ok }, user) {
    id = +id;
    if (!this.sql.exec("SELECT 1 FROM requests WHERE frm = ? AND too = ? AND hid = 0", id, user.id).toArray().length)
      return json({ ok: true }); // already answered or cancelled
    if (ok) this.makeFriends(user.id, id);
    else {
      // Quietly declined: the sender isn't told, and can't send it again to pester.
      this.sql.exec("UPDATE requests SET hid = 1 WHERE frm = ? AND too = ?", id, user.id);
      this.pushReqs([user.id]);
    }
    return json({ ok: true });
  }

  cancel({ id }, user) {
    id = +id;
    this.sql.exec("DELETE FROM requests WHERE frm = ? AND too = ?", user.id, id);
    this.pushReqs([user.id, id]);
    return json({ ok: true });
  }

  subscribe(sub, user) {
    let value = null;
    if (sub && typeof sub.endpoint === "string" && PUSH_HOSTS.test(sub.endpoint) && sub.keys?.p256dh && sub.keys?.auth) {
      value = JSON.stringify({ endpoint: sub.endpoint, keys: { p256dh: sub.keys.p256dh, auth: sub.keys.auth } });
    }
    if (sub && !value) return json({ e: "This browser's notification service isn't supported" }, 400);
    this.sql.exec("UPDATE users SET sub = ? WHERE id = ?", value, user.id);
    return json({ ok: true });
  }

  // ---------- admin (owner only) ----------
  // Storage and users, for whoever holds the ADMIN_KEY secret (`npm run admin`). Passwords are never shown:
  // only their PBKDF2 hashes are stored, which can't be turned back into passwords.
  admin(req) {
    const key = this.env.ADMIN_KEY, given = (req.headers.get("Authorization") || "").replace(/^Bearer /, "");
    if (!key || !given || !sameHash(given, key)) return json({ e: "Not found" }, 404);
    const one = (q, ...a) => this.sql.exec(q, ...a).one();
    const users = this.sql
      .exec(
        `SELECT u.id, u.name, u.ts, u.seen, (u.sub IS NOT NULL) AS push, u.lean,
           (SELECT COUNT(*) FROM friends f WHERE f.a = u.id) AS friends,
           (SELECT COUNT(*) FROM msgs m WHERE m.frm = u.id) AS sent
         FROM users u ORDER BY u.id`,
      )
      .toArray()
      .map((u) => ({ id: u.id, name: u.name, joined: u.ts, lastSeen: this.online(u.id) ? "online" : u.seen || null, friends: u.friends, sent: u.sent, notifications: !!u.push, ultraSaver: !!u.lean }));
    return json({
      storage: {
        databaseBytes: this.ctx.storage.sql.databaseSize,
        freeLimitBytes: 5e9,
        media: one("SELECT COUNT(*) AS n, COALESCE(SUM(size), 0) AS bytes FROM media WHERE done = 1"),
        unfinishedUploads: one("SELECT COUNT(*) AS n FROM media WHERE done = 0").n,
        messages: one("SELECT COUNT(*) AS n FROM msgs").n,
        pendingRequests: one("SELECT COUNT(*) AS n FROM requests WHERE hid = 0").n,
      },
      users,
    });
  }

  // Delete media older than 30 days, and unfinished uploads older than 2 days.
  tidy() {
    const old = Date.now() - KEEP_MEDIA_MS, stale = Date.now() - 2 * 864e5;
    const where = "ts < ? OR (done = 0 AND ts < ?)";
    this.sql.exec(`DELETE FROM chunks WHERE id IN (SELECT id FROM media WHERE ${where})`, old, stale);
    this.sql.exec(`DELETE FROM media WHERE ${where}`, old, stale);
    this.sql.exec("DELETE FROM hits WHERE until < ?", Date.now());
  }

  // ---- resumable uploads: the phone sends pieces; after a dropout it continues where the server stopped ----
  received(id) {
    return this.sql.exec("SELECT COALESCE(SUM(LENGTH(data)), 0) AS n FROM chunks WHERE id = ?", id).one().n;
  }
  upNew({ type, size }, user) {
    type = String(type || "").split(";")[0];
    size = Math.floor(+size);
    if (!MEDIA_TYPES.test(type)) return json({ e: "Only photos and videos" }, 415);
    if (!(size > 0) || size > MAX_UPLOAD) return json({ e: "File is empty or too large" }, 413);
    const open = this.sql.exec("SELECT COUNT(*) AS n FROM media WHERE owner = ? AND done = 0 AND ts > ?", user.id, Date.now() - 2 * 864e5).one().n;
    if (open >= MAX_OPEN_UPLOADS) return json({ e: "Too many uploads at once. Wait for the others to finish." }, 429);
    if (!this.hit("up:" + user.id, LIMITS.upBytes, size)) return json({ e: "Daily upload limit reached (500 MB). Try again tomorrow." }, 429);
    const id = randomId(12);
    this.sql.exec("INSERT INTO media (id, owner, type, size, ts, done) VALUES (?, ?, ?, ?, ?, 0)", id, user.id, type, size, Date.now());
    this.tidy();
    return json({ id });
  }
  async upPiece(id, at, req, user) {
    const info = this.sql.exec("SELECT owner, size, done FROM media WHERE id = ?", id).toArray()[0];
    if (!info || info.owner !== user.id) return json({ e: "Upload expired" }, 404);
    let got = this.received(id);
    if (info.done || at !== got) return json({ got }, 409); // tells the phone where to continue
    const buf = new Uint8Array(await req.arrayBuffer());
    got = this.received(id); // another copy of this piece may have landed while it was arriving
    if (at !== got) return json({ got }, 409);
    if (!buf.length || buf.length > CHUNK || got + buf.length > info.size) return json({ e: "Bad piece" }, 400);
    const n = this.sql.exec("SELECT COUNT(*) AS n FROM chunks WHERE id = ?", id).one().n;
    this.sql.exec("INSERT INTO chunks (id, i, data) VALUES (?, ?, ?)", id, n, buf);
    got += buf.length;
    if (got === info.size) this.sql.exec("UPDATE media SET done = 1 WHERE id = ?", id);
    return json({ got });
  }

  // Supports "Range: bytes=N-" so an interrupted download continues instead of starting over.
  // Only the sender and the person it was sent to can download a file.
  download(id, range, user) {
    const info = this.sql.exec("SELECT owner, type, size FROM media WHERE id = ? AND done = 1", id).toArray()[0];
    if (!info) return json({ e: "File expired" }, 404);
    if (info.owner !== user.id && !this.sql.exec("SELECT 1 FROM msgs WHERE m = ? AND too = ? LIMIT 1", id, user.id).toArray().length)
      return json({ e: "File expired" }, 404);
    const from = Math.min(+(/^bytes=(\d+)-$/.exec(range || "") || [])[1] || 0, info.size);
    const out = new Uint8Array(info.size - from);
    let pos = 0, o = 0;
    for (const r of this.sql.exec("SELECT data FROM chunks WHERE id = ? ORDER BY i", id)) {
      const part = new Uint8Array(r.data);
      if (pos + part.length > from) {
        const skip = Math.max(0, from - pos);
        out.set(part.subarray(skip), o);
        o += part.length - skip;
      }
      pos += part.length;
    }
    const headers = {
      "Content-Type": MEDIA_TYPES.test(info.type) ? info.type : "application/octet-stream",
      "Cache-Control": "private, max-age=31536000, immutable",
      "Accept-Ranges": "bytes",
      // A file can never run as a page, even if someone opens its address directly.
      "X-Content-Type-Options": "nosniff",
      "Content-Security-Policy": "sandbox; default-src 'none'",
    };
    if (from) headers["Content-Range"] = `bytes ${from}-${info.size - 1}/${info.size}`;
    return new Response(out, { status: from ? 206 : 200, headers });
  }

  // ---------- WebSocket ----------
  openSocket(req, url) {
    if (req.headers.get("Upgrade") !== "websocket") return json({ e: "Expected a WebSocket" }, 426);
    const [client, server] = Object.values(new WebSocketPair());
    // The login token travels in the WebSocket protocol header, not the address (addresses end up in logs).
    // "?t=" is only for copies of the app cached before this change; they update themselves on next open.
    const proto = (req.headers.get("Sec-WebSocket-Protocol") || "").split(",").map((x) => x.trim());
    const viaHeader = proto[0] === "wisp";
    const headers = viaHeader ? { "Sec-WebSocket-Protocol": "wisp" } : {};
    const user = this.userByToken(viaHeader ? proto[1] : url.searchParams.get("t"));
    if (!user) {
      server.accept();
      server.close(4001, "auth");
      return new Response(null, { status: 101, webSocket: client, headers });
    }
    const wasOnline = this.online(user.id);
    const quiet = url.searchParams.get("q") === "1"; // Ultra saver
    this.ctx.acceptWebSocket(server, [String(user.id)]);
    // v: the app's protocol version (2+: a sent message is confirmed with a short ack, not echoed back).
    server.serializeAttachment({ u: user.id, q: quiet ? 1 : 0, v: +url.searchParams.get("v") || 1 });
    this.sql.exec("UPDATE users SET lean = ? WHERE id = ?", quiet ? 1 : 0, user.id);
    server.send(
      JSON.stringify({ a: "h", me: user.id, fs: this.friends(user.id), ...this.reqs(user.id), ...this.seenLists(user.id), ...this.since(user.id, +url.searchParams.get("a") || 0, quiet) }),
    );
    if (!wasOnline && !quiet) this.sendTo(this.friendIds(user.id), { a: "o", i: user.id, on: 1 }, null);
    return new Response(null, { status: 101, webSocket: client, headers });
  }

  async webSocketMessage(ws, data) {
    if (typeof data !== "string" || data.length > 20_000) return;
    let d;
    try {
      d = JSON.parse(data);
    } catch {
      return;
    }
    const att = ws.deserializeAttachment(), { u } = att;
    // Ultra saver switched on/off: no reconnect needed. Switching off sends fresh online status once.
    if (d.a === "z") {
      ws.serializeAttachment({ ...att, q: d.q ? 1 : 0 });
      this.sql.exec("UPDATE users SET lean = ? WHERE id = ?", d.q ? 1 : 0, u);
      if (!d.q) ws.send(JSON.stringify({ a: "f", fs: this.friends(u) }));
      return;
    }
    // Over the limit: tell the app to wait and resend (it keeps the message queued).
    const slow = d.a === "s" ? this.allow("s" + u, LIMITS.msg) : d.a === "y" ? this.allow("y" + u, LIMITS.sync) : d.a === "k" ? this.allow("k" + u, LIMITS.read) : 0;
    if (slow) return ws.send(JSON.stringify({ a: "r", c: d.c, w: slow }));
    if (d.a === "s") await this.send(u, d, ws);
    else if (d.a === "k") this.markRead(u, +d.p, +d.i, ws);
    else if (d.a === "y") ws.send(JSON.stringify({ a: "b", ...this.since(u, +d.i || 0, att.q) }));
  }

  webSocketClose(ws, code) {
    try {
      ws.close(code === 1005 || code === 1006 ? 1000 : code);
    } catch {}
    this.wentAway(ws);
  }
  webSocketError(ws) {
    this.wentAway(ws);
  }
  wentAway(ws) {
    const { u, q } = ws.deserializeAttachment() || {};
    if (!u || this.online(u)) return;
    const t = Date.now();
    this.sql.exec("UPDATE users SET seen = ? WHERE id = ?", t, u);
    if (!q) this.sendTo(this.friendIds(u), { a: "o", i: u, on: 0, t }, null);
  }

  // u has read friend p's messages up to message id i: remember it, and tell p (and u's other phones).
  // Ultra saver phones aren't told live; they get it with the next sync.
  markRead(u, p, i, from) {
    if (!(i > 0) || !this.isFriend(u, p)) return;
    this.sql.exec(
      "INSERT INTO reads (rd, frm, upto) VALUES (?, ?, ?) ON CONFLICT (rd, frm) DO UPDATE SET upto = MAX(upto, excluded.upto)",
      u, p, i,
    );
    const upto = this.sql.exec("SELECT upto FROM reads WHERE rd = ? AND frm = ?", u, p).one().upto;
    this.sendTo([u, p], { a: "k", r: u, f: p, i: upto }, null, from);
  }

  async send(u, d, ws) {
    const to = +d.o;
    const c = String(d.c || "").slice(0, 40);
    const k = d.k;
    if (!c || !["t", "i", "v"].includes(k)) return;
    if (!this.isFriend(u, to)) return;

    let b = null, m = null;
    if (k === "t") {
      b = String(d.b || "").slice(0, 8000);
      if (!b.trim()) return;
    } else {
      m = String(d.m || "");
      if (!this.sql.exec("SELECT 1 FROM media WHERE id = ? AND owner = ? AND done = 1", m, u).toArray().length) return;
    }
    const thumb = typeof d.h === "string" && d.h.startsWith("data:image/") && d.h.length < 4000 ? d.h : null;
    let x = null;
    if (d.x && typeof d.x === "object") {
      const o = {};
      for (const key of ["w", "h", "s", "d"]) if (+d.x[key] > 0) o[key] = Math.round(+d.x[key]);
      x = JSON.stringify(o);
    }

    // A resend (after a dropout) of a message the server already has: confirm it again, deliver nothing.
    // (Checked explicitly: SQLite counts an ignored duplicate as a written row.)
    const fresh = !this.sql.exec("SELECT 1 FROM msgs WHERE frm = ? AND c = ?", u, c).toArray().length;
    if (fresh) this.sql.exec("INSERT INTO msgs (frm, too, c, ts, k, b, m, h, x) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)", u, to, c, Date.now(), k, b, m, thumb, x);
    const msg = toMsg(this.sql.exec("SELECT * FROM msgs WHERE frm = ? AND c = ?", u, c).one());

    const bare = msg.h ? { ...msg, h: undefined } : msg; // without the photo preview, for Ultra saver
    // The sending phone already has the message: it gets just the id and time (older apps: the whole message).
    const att = ws.deserializeAttachment() || {};
    ws.send(JSON.stringify(att.v >= 2 ? { a: "a", c, i: msg.i, t: msg.t } : { a: "m", m: att.q ? bare : msg }));
    if (!fresh) return; // a resend after a dropout: confirmed again, nothing else to do
    this.sendTo([u, to], { a: "m", m: msg }, { a: "m", m: bare }, ws);
    if (!this.online(to)) await this.notify(to, u, msg);
  }

  // A message (m), or a friend request (m = null, with its text).
  async notify(to, from, m, text) {
    const row = this.sql.exec("SELECT sub, lean FROM users WHERE id = ?", to).toArray()[0];
    if (!row?.sub || !this.env.VAPID_JWK) return;
    const name = this.sql.exec("SELECT name FROM users WHERE id = ?", from).one().name;
    // Ultra saver gets the whole text (readable without opening the app), within the push size limit.
    const body = !m ? text : m.k === "t" ? (row.lean ? fitBytes(m.b, 2400) : m.b.slice(0, 100)) : m.k === "i" ? "📷 Photo" : "🎥 Video";
    const data = m ? { f: name, i: from, b: body } : { f: name, i: from, b: body, r: 1 };
    try {
      const r = await sendPush(JSON.parse(row.sub), JSON.stringify(data), this.env, (m ? "c" : "r") + from);
      if (r.status === 404 || r.status === 410) this.sql.exec("UPDATE users SET sub = NULL WHERE id = ?", to);
    } catch (e) {
      console.log("push failed", e);
    }
  }
}

// Cut text to at most n bytes of UTF-8 without breaking a character.
function fitBytes(t, n) {
  if (te.encode(t).length <= n) return t;
  let out = "";
  for (const ch of t) {
    if (te.encode(out + ch).length > n - 3) break;
    out += ch;
  }
  return out + "…";
}

function toMsg(r, quiet) {
  const m = { i: r.id, f: r.frm, o: r.too, c: r.c, t: r.ts, k: r.k };
  if (r.b != null) m.b = r.b;
  if (r.m != null) m.m = r.m;
  if (r.h != null && !quiet) m.h = r.h;
  if (r.x != null) m.x = JSON.parse(r.x);
  return m;
}
