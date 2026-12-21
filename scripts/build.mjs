// Builds ./dist (what phones download) from src/client + public:
//   app.js      all client modules bundled into one small file
//   index.html  the page, with the styles inlined (one request)
//   sw.js       the service worker, with its cache name set
//   + public/   icons, manifest, security headers (copied as they are)
// The version comes from package.json; the build id is a hash of the output, so any change gives phones a new
// cache name and they update on their next open. Runs by itself before `wrangler dev` and `wrangler deploy`.
import { build, transform } from "esbuild";
import { cp, readFile, writeFile, rm } from "node:fs/promises";
import { createHash } from "node:crypto";

const root = new URL("../", import.meta.url), at = (p) => new URL(p, root);
const { version } = JSON.parse(await readFile(at("package.json"), "utf8"));
const min = { minify: true, target: "es2020", legalComments: "none" };

await rm(at("dist/"), { recursive: true, force: true });
await cp(at("public/"), at("dist/"), { recursive: true });

const ID = "__WISP_BUILD__";
const bundle = await build({
  entryPoints: [at("src/client/main.js").pathname.replace(/^\/(\w:)/, "$1")],
  bundle: true,
  format: "esm",
  write: false,
  ...min,
  define: { __VERSION__: JSON.stringify(version), __BUILD__: JSON.stringify(ID) },
});
let app = bundle.outputFiles[0].text;
const css = (await transform(await readFile(at("src/client/style.css"), "utf8"), { loader: "css", minify: true })).code.trim();
const page = (await readFile(at("src/client/index.html"), "utf8")).replace("/* STYLE */", css).replace(/\n\s+/g, "\n");

const id = createHash("sha256").update(app).update(page).digest("hex").slice(0, 8);
app = app.replaceAll(ID, id);
const sw = (await transform(await readFile(at("src/client/sw.js"), "utf8"), min)).code.replace("__CACHE__", `wisp-${version}-${id}`);

await writeFile(at("dist/app.js"), app);
await writeFile(at("dist/index.html"), page);
await writeFile(at("dist/sw.js"), sw);
console.log(`built dist/ · Wisp ${version} (${id})`);
