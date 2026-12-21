import { DurableObject } from "cloudflare:workers";
import { sendPush, vapidPublicKey, b64u } from "./webpush.js";

const CHUNK = 1_000_000; // SQLite rows top out at 2 MB, so media is stored in 1 MB chunks
const MAX_UPLOAD = 40_000_000; // 40 MB hard cap per file
const KEEP_MEDIA_MS = 30 * 864e5; // photos/videos are deleted from the server after 30 days
const PAGE = 300; // messages per sync page

const te = new TextEncoder();
const json = (d, status = 200) =>
  new Response(JSON.stringify(d), {
    status,
    headers: { "Content-Type": "application/json", "Cache-Control": "no-store" },
  });
const randomId = (bytes) => b64u.enc(crypto.getRandomValues(new Uint8Array(bytes)));

async function hashPassword(pass, salt) {
  const key = await crypto.subtle.importKey("raw", te.encode(pass), "PBKDF2", false, ["deriveBits"]);
  const bits = await crypto.subtle.deriveBits({ name: "PBKDF2", hash: "SHA-256", salt, iterations: 100_000 }, key, 256);
  return b64u.enc(bits);
}

export default {
  fetch(req, env) {
    const { pathname } = new URL(req.url);
    if (pathname.startsWith("/api/") || pathname === "/ws") {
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
    `);
    // Older databases: media rows get a "done" flag (existing rows count as complete).
    try {
      this.sql.exec("ALTER TABLE media ADD COLUMN done INTEGER DEFAULT 1");
    } catch {}
    // Keep-alive pings are answered without waking the object up.
    ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair("p", "o"));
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
  isFriend(a, b) {
    return this.sql.exec("SELECT 1 FROM friends WHERE a = ? AND b = ?", a, b).toArray().length > 0;
  }
  since(uid, after) {
    const rows = this.sql
      .exec("SELECT * FROM msgs WHERE id > ? AND (frm = ? OR too = ?) ORDER BY id LIMIT ?", after, uid, uid, PAGE + 1)
      .toArray();
    const out = { ms: rows.slice(0, PAGE).map(toMsg) };
    if (rows.length > PAGE) out.more = true;
    return out;
  }
  sendTo(ids, data) {
    const s = JSON.stringify(data);
    for (const id of new Set(ids))
      for (const ws of this.ctx.getWebSockets(String(id))) {
        try {
          ws.send(s);
        } catch {}
      }
  }

  // ---------- HTTP ----------
  async fetch(req) {
    const url = new URL(req.url);
    const p = url.pathname;
    try {
      if (p === "/ws") return this.openSocket(req, url);
      if (p === "/api/auth" && req.method === "POST") return await this.auth(await req.json());
      if (p === "/api/vapid") return json({ k: vapidPublicKey(this.env) });

      const user = this.userByToken((req.headers.get("Authorization") || "").replace(/^Bearer /, ""));
      if (!user) return json({ e: "Please log in again" }, 401);

      if (p === "/api/friend" && req.method === "POST") return this.addFriend(await req.json(), user);
      if (p === "/api/up" && req.method === "POST") return await this.upload(req, user);
      if (p === "/api/up/new" && req.method === "POST") return this.upNew(await req.json(), user);
      const piece = p.match(/^\/api\/up\/([\w-]+)$/);
      if (piece && req.method === "PUT") return await this.upPiece(piece[1], +url.searchParams.get("at"), req, user);
      if (p.startsWith("/api/m/")) return this.download(p.slice(7), req.headers.get("Range"));
      if (p === "/api/sub" && req.method === "POST") return this.subscribe(await req.json(), user);
      return json({ e: "Not found" }, 404);
    } catch (e) {
      return json({ e: e.message || String(e) }, 400);
    }
  }

  async auth({ name, pass, create }) {
    name = String(name || "").trim().replace(/^@/, "");
    pass = String(pass || "");
    if (!/^[a-zA-Z0-9_.]{3,20}$/.test(name)) return json({ e: "Username: 3–20 letters, numbers, _ or ." }, 400);
    if (pass.length < 6) return json({ e: "Password must be at least 6 characters" }, 400);
    const u = this.sql.exec("SELECT * FROM users WHERE name = ?", name).toArray()[0];

    if (create) {
      if (u) return json({ e: "That username is taken" }, 409);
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
    if ((await hashPassword(pass, b64u.dec(u.salt))) !== u.pw) return json({ e: "Wrong password" }, 403);
    return json({ id: u.id, name: u.name, token: u.token });
  }

  addFriend({ name }, user) {
    name = String(name || "").trim().replace(/^@/, "");
    const f = this.sql.exec("SELECT id, name FROM users WHERE name = ?", name).toArray()[0];
    if (!f) return json({ e: `No one is called “${name}”` }, 404);
    if (f.id === user.id) return json({ e: "That's you 🙂" }, 400);
    this.sql.exec("INSERT OR IGNORE INTO friends (a, b) VALUES (?, ?), (?, ?)", user.id, f.id, f.id, user.id);
    this.sendTo([f.id], { a: "f", fs: this.friends(f.id) });
    this.sendTo([user.id], { a: "f", fs: this.friends(user.id) });
    return json({ id: f.id, name: f.name });
  }

  subscribe(sub, user) {
    let value = null;
    if (sub && typeof sub.endpoint === "string" && sub.endpoint.startsWith("https://") && sub.keys?.p256dh && sub.keys?.auth) {
      value = JSON.stringify({ endpoint: sub.endpoint, keys: { p256dh: sub.keys.p256dh, auth: sub.keys.auth } });
    }
    this.sql.exec("UPDATE users SET sub = ? WHERE id = ?", value, user.id);
    return json({ ok: true });
  }

  async upload(req, user) {
    const type = (req.headers.get("Content-Type") || "").split(";")[0];
    if (!/^(image|video)\/[\w.+-]+$/.test(type)) return json({ e: "Only photos and videos" }, 415);
    if (+req.headers.get("Content-Length") > MAX_UPLOAD) return json({ e: "File is too large" }, 413);
    const buf = new Uint8Array(await req.arrayBuffer());
    if (!buf.length || buf.length > MAX_UPLOAD) return json({ e: "File is empty or too large" }, 413);

    const id = randomId(12);
    for (let i = 0, n = 0; i < buf.length; i += CHUNK, n++) {
      this.sql.exec("INSERT INTO chunks (id, i, data) VALUES (?, ?, ?)", id, n, buf.subarray(i, i + CHUNK));
    }
    this.sql.exec("INSERT INTO media (id, owner, type, size, ts) VALUES (?, ?, ?, ?, ?)", id, user.id, type, buf.length, Date.now());

    this.tidy();
    return json({ id });
  }

  // Delete media older than 30 days, and unfinished uploads older than 2 days.
  tidy() {
    const old = Date.now() - KEEP_MEDIA_MS, stale = Date.now() - 2 * 864e5;
    const where = "ts < ? OR (done = 0 AND ts < ?)";
    this.sql.exec(`DELETE FROM chunks WHERE id IN (SELECT id FROM media WHERE ${where})`, old, stale);
    this.sql.exec(`DELETE FROM media WHERE ${where}`, old, stale);
  }

  // ---- resumable uploads: the phone sends pieces; after a dropout it continues where the server stopped ----
  received(id) {
    return this.sql.exec("SELECT COALESCE(SUM(LENGTH(data)), 0) AS n FROM chunks WHERE id = ?", id).one().n;
  }
  upNew({ type, size }, user) {
    type = String(type || "").split(";")[0];
    size = Math.floor(+size);
    if (!/^(image|video)\/[\w.+-]+$/.test(type)) return json({ e: "Only photos and videos" }, 415);
    if (!(size > 0) || size > MAX_UPLOAD) return json({ e: "File is empty or too large" }, 413);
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
  download(id, range) {
    const info = this.sql.exec("SELECT type, size FROM media WHERE id = ? AND done = 1", id).toArray()[0];
    if (!info) return json({ e: "File expired" }, 404);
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
    const headers = { "Content-Type": info.type, "Cache-Control": "private, max-age=31536000, immutable", "Accept-Ranges": "bytes" };
    if (from) headers["Content-Range"] = `bytes ${from}-${info.size - 1}/${info.size}`;
    return new Response(out, { status: from ? 206 : 200, headers });
  }

  // ---------- WebSocket ----------
  openSocket(req, url) {
    if (req.headers.get("Upgrade") !== "websocket") return json({ e: "Expected a WebSocket" }, 426);
    const [client, server] = Object.values(new WebSocketPair());
    const user = this.userByToken(url.searchParams.get("t"));
    if (!user) {
      server.accept();
      server.close(4001, "auth");
      return new Response(null, { status: 101, webSocket: client });
    }
    const wasOnline = this.online(user.id);
    this.ctx.acceptWebSocket(server, [String(user.id)]);
    server.serializeAttachment({ u: user.id });
    server.send(
      JSON.stringify({ a: "h", me: user.id, fs: this.friends(user.id), ...this.since(user.id, +url.searchParams.get("a") || 0) }),
    );
    if (!wasOnline) this.sendTo(this.friendIds(user.id), { a: "o", i: user.id, on: 1 });
    return new Response(null, { status: 101, webSocket: client });
  }

  async webSocketMessage(ws, data) {
    if (typeof data !== "string") return;
    let d;
    try {
      d = JSON.parse(data);
    } catch {
      return;
    }
    const { u } = ws.deserializeAttachment();
    if (d.a === "s") await this.send(u, d, ws);
    else if (d.a === "y") ws.send(JSON.stringify({ a: "b", ...this.since(u, +d.i || 0) }));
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
    const { u } = ws.deserializeAttachment() || {};
    if (!u || this.online(u)) return;
    const t = Date.now();
    this.sql.exec("UPDATE users SET seen = ? WHERE id = ?", t, u);
    this.sendTo(this.friendIds(u), { a: "o", i: u, on: 0, t });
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

    const fresh =
      this.sql.exec(
        "INSERT OR IGNORE INTO msgs (frm, too, c, ts, k, b, m, h, x) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
        u, to, c, Date.now(), k, b, m, thumb, x,
      ).rowsWritten > 0;
    const msg = toMsg(this.sql.exec("SELECT * FROM msgs WHERE frm = ? AND c = ?", u, c).one());

    if (!fresh) return ws.send(JSON.stringify({ a: "m", m: msg })); // resend: ack again
    this.sendTo([u, to], { a: "m", m: msg });
    if (!this.online(to)) await this.notify(to, u, msg);
  }

  async notify(to, from, m) {
    const row = this.sql.exec("SELECT sub FROM users WHERE id = ?", to).toArray()[0];
    if (!row?.sub || !this.env.VAPID_JWK) return;
    const name = this.sql.exec("SELECT name FROM users WHERE id = ?", from).one().name;
    const body = m.k === "t" ? m.b.slice(0, 100) : m.k === "i" ? "📷 Photo" : "🎥 Video";
    try {
      const r = await sendPush(JSON.parse(row.sub), JSON.stringify({ f: name, i: from, b: body }), this.env, "c" + from);
      if (r.status === 404 || r.status === 410) this.sql.exec("UPDATE users SET sub = NULL WHERE id = ?", to);
    } catch (e) {
      console.log("push failed", e);
    }
  }
}

function toMsg(r) {
  const m = { i: r.id, f: r.frm, o: r.too, c: r.c, t: r.ts, k: r.k };
  if (r.b != null) m.b = r.b;
  if (r.m != null) m.m = r.m;
  if (r.h != null) m.h = r.h;
  if (r.x != null) m.x = JSON.parse(r.x);
  return m;
}
