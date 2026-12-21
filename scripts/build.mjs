// Builds ./dist from ./public: the same app, minus comments and spaces, so phones download less.
// Runs by itself before `wrangler dev` and `wrangler deploy` (see "build" in wrangler.jsonc).
import { transform } from "esbuild";
import { cp, readFile, writeFile, rm } from "node:fs/promises";

const src = new URL("../public/", import.meta.url), out = new URL("../dist/", import.meta.url);
await rm(out, { recursive: true, force: true });
await cp(src, out, { recursive: true });

const js = async (name) => {
  const code = await readFile(new URL(name, src), "utf8");
  await writeFile(new URL(name, out), (await transform(code, { minify: true, target: "es2020", legalComments: "none" })).code);
};
await js("app.js");
await js("sw.js");

// index.html: shrink the inline CSS, drop comments and indentation.
let html = await readFile(new URL("index.html", src), "utf8");
const styles = [...html.matchAll(/<style>([\s\S]*?)<\/style>/g)];
for (const m of styles) html = html.replace(m[0], `<style>${(await transform(m[1], { loader: "css", minify: true })).code.trim()}</style>`);
html = html.replace(/<!--[\s\S]*?-->/g, "").replace(/\n\s+/g, "\n");
await writeFile(new URL("index.html", out), html);
console.log("built dist/");
