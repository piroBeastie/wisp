// Sizes, times and dates.

export function fmtBytes(n) {
  if (n < 1024) return `${n} B`;
  if (n < 1048576) return `${Math.round(n / 1024)} KB`;
  return `${(n / 1048576).toFixed(n < 10 * 1048576 ? 1 : 0)} MB`;
}
export const fmtDur = (s) => `${Math.floor(s / 60)}:${String(Math.round(s % 60)).padStart(2, "0")}`;
export const clock = (t) => new Date(t).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
export const dayKey = (t) => new Date(t).toDateString();
export function dayLabel(t) {
  const d = new Date(t), now = new Date();
  if (d.toDateString() === now.toDateString()) return "Today";
  if (d.toDateString() === new Date(now - 864e5).toDateString()) return "Yesterday";
  if (now - d < 6 * 864e5) return d.toLocaleDateString([], { weekday: "long" });
  return d.toLocaleDateString([], { day: "numeric", month: "short", year: d.getFullYear() === now.getFullYear() ? undefined : "numeric" });
}
export const fmtShort = (t) => (dayLabel(t) === "Today" ? clock(t) : dayLabel(t));
export function ago(t) {
  const s = (Date.now() - t) / 1000;
  if (s < 60) return "just now";
  if (s < 3600) return `${Math.floor(s / 60)} min ago`;
  const l = dayLabel(t);
  return l === "Today" || l === "Yesterday" ? `${l.toLowerCase()} at ${clock(t)}` : l;
}
// Chat list preview of a message.
export const preview = (m) => (m.k === "t" ? m.b.slice(0, 80) : m.k === "i" ? "📷 Photo" : "🎥 Video");
// Message order: by server id (messages still sending go last), then time.
export const order = (a, b) => (a.i ?? 1e15) - (b.i ?? 1e15) || a.t - b.t;
