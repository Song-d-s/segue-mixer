// Tiny static server for local use: npm start
import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), ".."), port = +(process.env.PORT || 4173);
const types = { ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8", ".png": "image/png" };
http.createServer((q, r) => {
  let p;
  try { p = path.join(root, decodeURIComponent(new URL(q.url, "http://x").pathname)); } catch { r.writeHead(400).end(); return; }
  if (p.endsWith(path.sep)) p += "index.html";
  if (!p.startsWith(root + path.sep) || /[\\/]\./.test(p.slice(root.length)) || !fs.existsSync(p) || !fs.statSync(p).isFile()) { r.writeHead(404).end("Not found"); return; }
  r.writeHead(200, { "content-type": types[path.extname(p)] || "application/octet-stream", "cache-control": "no-cache" });
  fs.createReadStream(p).pipe(r);
}).listen(port, "127.0.0.1", () => console.log(`Segue is running at http://localhost:${port}`));
