// Shows storage and users of the live app (or the local one with --local).
//   npm run admin            live:  https://wisp.wispchat.workers.dev
//   npm run admin -- --local local: http://localhost:8787
// Needs the admin key in a file named .admin-key (git-ignored), the same value as the ADMIN_KEY secret:
//   node scripts/admin.mjs --new-key   creates .admin-key; then: npx wrangler secret put ADMIN_KEY < .admin-key
// Passwords can't be shown: only their one-way hashes are stored.
import { readFile, writeFile } from "node:fs/promises";
import { randomBytes } from "node:crypto";

const file = new URL("../.admin-key", import.meta.url);
if (process.argv.includes("--new-key")) {
  await writeFile(file, randomBytes(32).toString("base64url"), { flag: "wx" }).catch(() => {
    console.error(".admin-key already exists (delete it first to make a new one).");
    process.exit(1);
  });
  console.log("Created .admin-key. Now run: npx wrangler secret put ADMIN_KEY < .admin-key");
  process.exit(0);
}

const base = process.argv.includes("--local") ? "http://localhost:8787" : "https://wisp.wispchat.workers.dev";
const key = (await readFile(file, "utf8").catch(() => "")).trim();
if (!key) {
  console.error("No .admin-key file. Create one with: node scripts/admin.mjs --new-key");
  process.exit(1);
}
const r = await fetch(base + "/api/admin", { headers: { Authorization: "Bearer " + key } });
if (!r.ok) {
  console.error(r.status === 404 ? "Not allowed: the key doesn't match the server's ADMIN_KEY." : `Error ${r.status}`);
  process.exit(1);
}
const { storage: s, users } = await r.json();
const mb = (b) => (b / 1048576).toFixed(b < 10485760 ? 2 : 1) + " MB";
const when = (t) => (t === "online" ? "online now" : t ? new Date(t).toLocaleString() : "never");

console.log(`\nWisp · ${base}\n`);
console.log("Storage");
console.log(`  Database      ${mb(s.databaseBytes)} of the free ${s.freeLimitBytes / 1e9} GB (${((s.databaseBytes / s.freeLimitBytes) * 100).toFixed(2)}%)`);
console.log(`  Media         ${s.media.n} files, ${mb(s.media.bytes)} (kept 30 days)`);
console.log(`  Messages      ${s.messages}`);
console.log(`  Unfinished    ${s.unfinishedUploads} uploads · ${s.pendingRequests} friend requests waiting\n`);
console.log(`Users (${users.length})`);
console.table(
  users.map((u) => ({
    ID: u.id,
    Username: u.name,
    Joined: new Date(u.joined).toLocaleDateString(),
    "Last seen": when(u.lastSeen),
    Friends: u.friends,
    "Messages sent": u.sent,
    Notifications: u.notifications ? "on" : "off",
    "Ultra saver": u.ultraSaver ? "on" : "off",
  })),
);
console.log("Passwords aren't stored, only one-way hashes, so they can't be shown.");
