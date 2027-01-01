import http from "node:http";
import fs from "node:fs";
import fsp from "node:fs/promises";
import path from "node:path";
import os from "node:os";
import dgram from "node:dgram";
import { spawn, spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { URL } from "node:url";
import crypto from "node:crypto";
import {
  createSourceRegistry,
  loadLocalConfig,
  saveLocalConfig,
  discoverDlna,
  listWindowsDrives,
  registerDriveSources,
  browseWebdav,
  webdavFileUrl,
  webdavHeaders,
  dlnaBrowse
} from "./sources.mjs";

function resolveAppDir() {
  try {
    if (typeof process.pkg !== "undefined") return path.dirname(process.execPath);
  } catch {}
  try {
    const sea = process.getBuiltinModule?.("node:sea");
    if (sea && typeof sea.isSea === "function" && sea.isSea()) return path.dirname(process.execPath);
  } catch {}
  try {
    return path.dirname(fileURLToPath(import.meta.url));
  } catch {
    return path.dirname(process.execPath);
  }
}
const __dirname = resolveAppDir();
const config = await loadLocalConfig(__dirname);
const PORT = Number(process.env.PORT || config.port || 8787);
const ROOT = config.root ? path.win32.normalize(config.root).replace(/[\\\/]+$/, "") : "";
const TWONKY = String(config.twonky || "").replace(/\/$/, "");
const registry = createSourceRegistry(config);
registerDriveSources(registry, listWindowsDrives());
const discoveredDlna = new Map();
const CLI_ARGS = new Set(process.argv.slice(2));

function dashboardUrl() {
  return `http://localhost:${PORT}/dashboard`;
}

function playerUrl() {
  return `http://localhost:${PORT}/app`;
}

function isServiceMode() {
  return CLI_ARGS.has("--service") || process.env.LEIEL_NAS_BRIDGE_SERVICE === "1";
}

function shouldOpenBrowser() {
  return !CLI_ARGS.has("--no-browser") && !isServiceMode();
}

function isInteractiveConsole() {
  return !isServiceMode() && Boolean(process.stdin.isTTY && process.stdout.isTTY);
}

function findAppBrowser() {
  const candidates = [
    path.join(process.env["ProgramFiles(x86)"] || "", "Microsoft", "Edge", "Application", "msedge.exe"),
    path.join(process.env.ProgramFiles || "", "Microsoft", "Edge", "Application", "msedge.exe"),
    path.join(process.env.LOCALAPPDATA || "", "Microsoft", "Edge", "Application", "msedge.exe"),
    path.join(process.env.ProgramFiles || "", "Google", "Chrome", "Application", "chrome.exe"),
    path.join(process.env["ProgramFiles(x86)"] || "", "Google", "Chrome", "Application", "chrome.exe"),
    path.join(process.env.LOCALAPPDATA || "", "Google", "Chrome", "Application", "chrome.exe")
  ];
  return candidates.find((file) => file && fs.existsSync(file)) || null;
}

function openDashboard() {
  if (!shouldOpenBrowser()) return;
  const url = playerUrl();
  try {
    if (process.platform === "win32") {
      const browser = findAppBrowser();
      if (browser) {
        spawn(browser, [`--app=${url}`], { detached: true, stdio: "ignore", windowsHide: true }).unref();
        return;
      }
      spawn("cmd.exe", ["/c", "start", "", url], { detached: true, stdio: "ignore", windowsHide: true }).unref();
      return;
    }
    if (process.platform === "darwin") {
      spawn("open", [url], { detached: true, stdio: "ignore" }).unref();
    } else {
      spawn("xdg-open", [url], { detached: true, stdio: "ignore" }).unref();
    }
  } catch (err) {
    console.error(`A lejátszóablak megnyitása nem sikerült: ${err.message || err}`);
    console.error(`Nyisd meg kézzel: ${url}`);
  }
}

async function pauseIfInteractive(message = "Nyomj meg egy billentyűt a bezáráshoz...") {
  if (!isInteractiveConsole()) return;
  console.log(message);
  await new Promise((resolve) => {
    const finish = () => {
      try { if (process.stdin.isTTY) process.stdin.setRawMode(false); } catch {}
      resolve();
    };
    try { process.stdin.setRawMode(true); } catch {}
    process.stdin.resume();
    process.stdin.once("data", finish);
  });
}

async function failAndWait(err) {
  const detail = err && (err.stack || err.message) ? (err.stack || err.message) : String(err);
  console.error("");
  console.error("A LeIeL NAS Bridge nem tudott elindulni.");
  console.error(detail);
  await pauseIfInteractive();
  process.exit(1);
}

async function probeExistingBridge() {
  try {
    const res = await fetch(`http://127.0.0.1:${PORT}/api/health`);
    if (!res.ok) return false;
    const data = await res.json();
    return Boolean(data && data.ok && String(data.name || "").includes("LeIeL"));
  } catch {
    return false;
  }
}

process.on("uncaughtException", (err) => {
  failAndWait(err);
});
process.on("unhandledRejection", (err) => {
  failAndWait(err);
});

const VIDEO_EXT = new Set([".mp4", ".mkv", ".avi", ".mov", ".ts", ".m2ts", ".webm", ".wmv", ".flv", ".m4v"]);
const SUB_EXT = new Set([".srt", ".vtt"]);
const MIME = {
  ".mp4": "video/mp4",
  ".m4v": "video/mp4",
  ".mkv": "video/x-matroska",
  ".avi": "video/x-msvideo",
  ".mov": "video/quicktime",
  ".ts": "video/mp2t",
  ".m2ts": "video/mp2t",
  ".webm": "video/webm",
  ".wmv": "video/x-ms-wmv",
  ".flv": "video/x-flv",
  ".srt": "application/x-subrip",
  ".vtt": "text/vtt; charset=utf-8"
};

function which(cmd) {
  const probe = spawnSync(process.platform === "win32" ? "where" : "which", [cmd], { encoding: "utf8" });
  if (probe.status === 0) {
    const line = String(probe.stdout || "").split(/\r?\n/).map((s) => s.trim()).find(Boolean);
    if (line) return line;
  }
  return null;
}

const FFMPEG = which("ffmpeg");
const FFPROBE = which("ffprobe");
const CACHE_DIR = path.join(__dirname, ".cache");
try {
  await fsp.mkdir(CACHE_DIR, { recursive: true });
} catch (err) {
  await failAndWait(err);
}
const REQUEST_LOG = path.join(CACHE_DIR, "bridge-requests.log");

function logRequest(line) {
  const text = `[${new Date().toISOString()}] ${line}`;
  console.log(text);
  fs.appendFile(REQUEST_LOG, text + "\n", () => {});
}

const TEXT_SUB_CODECS = new Set(["subrip", "srt", "ass", "ssa", "mov_text", "webvtt", "text", "hdmv_text_subtitle"]);
const BITMAP_SUB_CODECS = new Set(["hdmv_pgs_subtitle", "dvd_subtitle", "dvdsub", "pgssub", "xsub"]);
const LANG_NAMES = {
  hun: "Magyar",
  hu: "Magyar",
  eng: "Angol",
  en: "Angol",
  ger: "Német",
  deu: "Német",
  fre: "Francia",
  fra: "Francia",
  spa: "Spanyol",
  ita: "Olasz",
  cze: "Cseh",
  ces: "Cseh",
  slo: "Szlovák",
  slk: "Szlovák",
  pol: "Lengyel",
  rum: "Román",
  ron: "Román",
  und: "Ismeretlen"
};

const probeCache = new Map();
const subtitleCache = new Map();
const STREAM_HWM = 1024 * 1024;

let subExtractor = null;

function killChild(child) {
  if (!child || child.killed) return;
  try { child.kill(); } catch {}
  if (process.platform === "win32" && child.pid) {
    spawn("taskkill", ["/PID", String(child.pid), "/F", "/T"], { windowsHide: true, stdio: "ignore" });
  }
}

function corsHeaders(extra = {}) {
  return {
    "Access-Control-Allow-Origin": "*",
    "Access-Control-Allow-Methods": "GET,HEAD,POST,OPTIONS",
    "Access-Control-Allow-Headers": "Range, Content-Type, SOAPAction, Origin, Accept",
    "Access-Control-Expose-Headers": "Content-Length, Content-Range, Accept-Ranges, Content-Type, X-Subtitle-Status",
    "Cache-Control": "no-store",
    ...extra
  };
}

function sendJson(res, status, body) {
  const data = Buffer.from(JSON.stringify(body, null, 2), "utf8");
  res.writeHead(status, corsHeaders({
    "Content-Type": "application/json; charset=utf-8",
    "Content-Length": data.length
  }));
  res.end(data);
}

function lanAddresses() {
  const out = [];
  const ifs = os.networkInterfaces();
  for (const name of Object.keys(ifs)) {
    for (const info of ifs[name] || []) {
      if (!info || info.internal) continue;
      if (info.family !== "IPv4" && info.family !== 4) continue;
      out.push(info.address);
    }
  }
  return out;
}

function lanUrls() {
  return lanAddresses().map((ip) => `http://${ip}:${PORT}`);
}

function seaApi() {
  try {
    const sea = process.getBuiltinModule?.("node:sea");
    if (sea && typeof sea.isSea === "function" && sea.isSea()) return sea;
  } catch {}
  return null;
}

async function readDiskOrSea(diskFiles, assetKey, asText = false) {
  for (const file of diskFiles) {
    try {
      return asText ? await fsp.readFile(file, "utf8") : await fsp.readFile(file);
    } catch {}
  }
  const sea = seaApi();
  if (sea && typeof sea.getAsset === "function") {
    try {
      const data = sea.getAsset(assetKey);
      if (!data) return null;
      return asText ? Buffer.from(data).toString("utf8") : Buffer.from(data);
    } catch {}
  }
  return null;
}

function playerDiskCandidates(rel) {
  const clean = String(rel || "").replace(/^\/+/, "").replace(/\//g, path.sep);
  return [
    path.join(__dirname, "player", clean),
    path.join(__dirname, "..", "leiel-cinema-app", clean),
    path.join(__dirname, clean)
  ];
}

async function readDashboardHtml() {
  const html = await readDiskOrSea([path.join(__dirname, "dashboard.html")], "dashboard.html", true);
  return html || "<!DOCTYPE html><html><body><h1>LeIeL NAS Bridge</h1><p>dashboard.html missing</p></body></html>";
}

function playerMime(file) {
  const ext = path.extname(file).toLowerCase();
  return {
    ".html": "text/html; charset=utf-8",
    ".css": "text/css; charset=utf-8",
    ".js": "application/javascript; charset=utf-8",
    ".png": "image/png",
    ".jpg": "image/jpeg",
    ".jpeg": "image/jpeg",
    ".svg": "image/svg+xml",
    ".ico": "image/x-icon",
    ".json": "application/json; charset=utf-8"
  }[ext] || "application/octet-stream";
}

function sendBuffer(res, status, data, type) {
  const buf = Buffer.isBuffer(data) ? data : Buffer.from(data);
  res.writeHead(status, corsHeaders({
    "Content-Type": type,
    "Content-Length": buf.length,
    "Cache-Control": "no-store"
  }));
  res.end(buf);
}

function patchPlayerAppJs(source) {
  return String(source)
    .replace(
      /function savedBridgeIp\(\) \{\s*return normalizeBridgeHost\(localStorage\.getItem\("leiel\.bridgeIp"\) \|\| DEFAULT_PC_IP \|\| ""\);\s*\}/,
      `function savedBridgeIp() {
    var host = (typeof location !== "undefined" && location.hostname) || "";
    if (host === "localhost" || host === "127.0.0.1") return host;
    return normalizeBridgeHost(localStorage.getItem("leiel.bridgeIp") || DEFAULT_PC_IP || "");
  }`
    )
    .replace(
      /function bridgeBase\(\) \{\s*var ip = savedBridgeIp\(\);\s*return ip \? "http:\/\/" \+ ip \+ ":8787" : "";\s*\}/,
      `function bridgeBase() {
    var host = (typeof location !== "undefined" && location.hostname) || "";
    if (host === "localhost" || host === "127.0.0.1") return location.origin;
    var ip = savedBridgeIp();
    return ip ? "http://" + ip + ":8787" : "";
  }`
    );
}

async function buildPlayerHtml() {
  let html = await readDiskOrSea(playerDiskCandidates("index.html"), "player/index.html", true);
  if (!html) return null;
  html = html
    .replace('href="css/app.css"', 'href="/app/css/app.css"')
    .replace('src="qr-leielcare.png"', 'src="/app/qr-leielcare.png"')
    .replace('src="webOSTVjs-1.2.13/webOSTV.js"', 'src="/app/webOSTVjs-1.2.13/webOSTV.js"')
    .replace('src="js/i18n.js"', 'src="/app/js/i18n.js"')
    .replace('src="js/app.js"', 'src="/app/player-desktop.js"></script>\n  <script src="/app/js/app.js"');
  if (!html.includes("leiel-desktop-boot")) {
    html = html.replace("<head>", `<head>
  <style id="leiel-desktop-scale">
    html, body { width: 100% !important; height: 100% !important; overflow: hidden !important; background: #14110f !important; }
  </style>
  <script id="leiel-desktop-boot">
    (function () {
      var host = location.hostname;
      if (host === "localhost" || host === "127.0.0.1") {
        try { localStorage.setItem("leiel.bridgeIp", host); } catch (e) {}
      }
    })();
  </script>`);
  }
  return html;
}

async function servePlayerAsset(res, rel) {
  const clean = String(rel || "").replace(/^\/+/, "");
  if (!clean || clean.includes("..") || clean.includes("\0")) {
    sendJson(res, 400, { error: "Érvénytelen útvonal" });
    return;
  }
  if (clean === "player-desktop.js") {
    const js = await readDiskOrSea([path.join(__dirname, "player-desktop.js")], "player-desktop.js", true);
    if (!js) {
      sendJson(res, 404, { error: "player-desktop.js missing" });
      return;
    }
    sendBuffer(res, 200, js, "application/javascript; charset=utf-8");
    return;
  }
  if (clean === "js/app.js") {
    const js = await readDiskOrSea(playerDiskCandidates("js/app.js"), "player/js/app.js", true);
    if (!js) {
      sendJson(res, 404, { error: "app.js missing" });
      return;
    }
    sendBuffer(res, 200, patchPlayerAppJs(js), "application/javascript; charset=utf-8");
    return;
  }
  const data = await readDiskOrSea(playerDiskCandidates(clean), `player/${clean.replace(/\\/g, "/")}`, false);
  if (!data) {
    sendJson(res, 404, { error: "Nincs ilyen fájl" });
    return;
  }
  sendBuffer(res, 200, data, playerMime(clean));
}

function sendText(res, status, text, type = "text/plain; charset=utf-8") {
  const data = Buffer.from(text, "utf8");
  res.writeHead(status, corsHeaders({
    "Content-Type": type,
    "Content-Length": data.length
  }));
  res.end(data);
}

function safeRel(input) {
  const raw = String(input || "").replace(/\//g, "\\").replace(/^\\+/, "");
  if (!raw) return "";
  if (raw.includes("\0") || raw.split("\\").some((part) => part === "..")) {
    const err = new Error("Érvénytelen útvonal");
    err.status = 400;
    throw err;
  }
  return raw;
}

function fsSource(sourceId) {
  const source = registry.get(sourceId);
  if (!source || source.kind !== "fs") {
    const err = new Error("Ismeretlen vagy nem fájlos forrás");
    err.status = 404;
    throw err;
  }
  return source;
}

function resolveSafe(rel, sourceId) {
  const source = fsSource(sourceId);
  const root = source.path;
  const cleaned = safeRel(rel);
  const full = cleaned ? path.win32.normalize(path.win32.join(root, cleaned)) : root;
  const rootNorm = root.toLowerCase();
  const fullNorm = full.toLowerCase();
  if (fullNorm !== rootNorm && !fullNorm.startsWith(rootNorm + "\\")) {
    const err = new Error("Az útvonal a megosztáson kívül esik");
    err.status = 403;
    throw err;
  }
  return full;
}

function toRel(full, sourceId) {
  const source = fsSource(sourceId);
  const rel = path.win32.relative(source.path, full);
  return rel === "" ? "" : rel.replace(/\\/g, "/");
}

function parentRel(rel) {
  const cleaned = safeRel(rel);
  if (!cleaned) return null;
  const parent = path.win32.dirname(cleaned);
  return parent === "." ? "" : parent.replace(/\\/g, "/");
}

function mimeFor(filePath) {
  return MIME[path.extname(filePath).toLowerCase()] || "application/octet-stream";
}

function srtToVtt(srt) {
  const text = String(srt || "").replace(/^\uFEFF/, "").replace(/\r+/g, "");
  const body = text
    .replace(/(\d{2}:\d{2}:\d{2}),(\d{3})/g, "$1.$2")
    .replace(/(\d{2}:\d{2}:\d{2})\.(\d{3})/g, "$1.$2");
  return `WEBVTT\n\n${body.trim()}\n`;
}

async function browse(rel, sourceId) {
  const source = registry.get(sourceId);
  if (source && source.kind === "webdav") return browseWebdav(source, rel);
  const dir = resolveSafe(rel, sourceId);
  const stat = await fsp.stat(dir);
  if (!stat.isDirectory()) {
    const err = new Error("A megadott útvonal nem mappa");
    err.status = 400;
    throw err;
  }
  const entries = await fsp.readdir(dir, { withFileTypes: true });
  const files = [];
  const dirs = [];
  const subsByBase = new Map();

  for (const entry of entries) {
    if (entry.name.startsWith(".")) continue;
    const full = path.win32.join(dir, entry.name);
    if (entry.isDirectory()) {
      dirs.push({
        name: entry.name,
        type: "dir",
        path: toRel(full, sourceId)
      });
      continue;
    }
    if (!entry.isFile()) continue;
    const ext = path.extname(entry.name).toLowerCase();
    if (SUB_EXT.has(ext)) {
      const base = entry.name.slice(0, -ext.length).toLowerCase();
      const list = subsByBase.get(base) || [];
      list.push({
        name: entry.name,
        path: toRel(full, sourceId),
        ext
      });
      subsByBase.set(base, list);
    }
    files.push({ entry, full, ext });
  }

  const videos = [];
  for (const file of files) {
    if (!VIDEO_EXT.has(file.ext)) continue;
    const st = await fsp.stat(file.full);
    const base = file.entry.name.slice(0, -file.ext.length).toLowerCase();
    const sidecar = [];
    for (const [subBase, list] of subsByBase.entries()) {
      if (subBase === base || subBase.startsWith(base + ".") || subBase.startsWith(base + "_") || subBase.startsWith(base + "-")) {
        sidecar.push(...list);
      }
    }
    videos.push({
      name: file.entry.name,
      type: "video",
      path: toRel(file.full, sourceId),
      size: st.size,
      mtime: st.mtime.toISOString(),
      mime: mimeFor(file.full),
      subtitles: sidecar
    });
  }

  dirs.sort((a, b) => a.name.localeCompare(b.name, "hu"));
  videos.sort((a, b) => a.name.localeCompare(b.name, "hu"));
  const current = toRel(dir, sourceId);
  return {
    root: fsSource(sourceId).path,
    source: sourceId || (registry.get() && registry.get().id) || "",
    path: current,
    parent: parentRel(current),
    items: [...dirs, ...videos]
  };
}

function parseRange(rangeHeader, size) {
  if (!rangeHeader) return null;
  const match = /^bytes=(\d*)-(\d*)$/.exec(rangeHeader.trim());
  if (!match) return null;
  let start = match[1] === "" ? null : Number(match[1]);
  let end = match[2] === "" ? null : Number(match[2]);
  if (start === null && end === null) return null;
  if (start === null) {
    const len = Math.min(end, size);
    start = size - len;
    end = size - 1;
  } else {
    if (end === null || end >= size) end = size - 1;
  }
  if (start < 0 || end < start || start >= size) return { invalid: true };
  return { start, end };
}

function tuneSocket(req, res) {
  for (const sock of [req.socket, res.socket]) {
    if (!sock) continue;
    try { sock.setNoDelay(true); } catch {}
  }
}

async function streamFile(req, res, rel, sourceId) {
  const source = registry.get(sourceId);
  if (source && source.kind === "webdav") {
    await proxyRemoteMedia(req, res, webdavFileUrl(source, rel), webdavHeaders(source));
    return;
  }
  if (source && source.kind === "url") {
    await proxyRemoteMedia(req, res, source.url, {});
    return;
  }
  tuneSocket(req, res);
  const full = resolveSafe(rel, sourceId);
  const st = await fsp.stat(full);
  if (!st.isFile()) {
    sendJson(res, 400, { error: "Nem fájl" });
    return;
  }
  const size = st.size;
  const mime = mimeFor(full);
  const range = parseRange(req.headers.range, size);

  if (range && range.invalid) {
    res.writeHead(416, corsHeaders({
      "Content-Range": `bytes */${size}`,
      "Accept-Ranges": "bytes"
    }));
    res.end();
    return;
  }

  const start = range ? range.start : 0;
  const end = range ? range.end : size - 1;
  const chunk = end - start + 1;
  const headers = corsHeaders({
    "Content-Type": mime,
    "Accept-Ranges": "bytes",
    "Content-Length": chunk,
    "Last-Modified": st.mtime.toUTCString()
  });

  if (range) {
    headers["Content-Range"] = `bytes ${start}-${end}/${size}`;
    res.writeHead(206, headers);
  } else {
    res.writeHead(200, headers);
  }
  tuneSocket(req, res);

  if (req.method === "HEAD") {
    res.end();
    return;
  }

  const stream = fs.createReadStream(full, {
    start,
    end,
    highWaterMark: STREAM_HWM
  });
  const stop = () => {
    stream.destroy();
  };
  req.on("close", stop);
  res.on("close", stop);
  stream.on("error", () => {
    if (!res.headersSent) sendJson(res, 500, { error: "Olvasási hiba" });
    else if (!res.destroyed) res.destroy();
  });
  stream.pipe(res);
}

function tagOf(stream, key) {
  const tags = stream.tags || {};
  return tags[key] || tags[key.toUpperCase()] || tags[key.toLowerCase()] || "";
}

function langLabel(code) {
  const raw = String(code || "").trim().toLowerCase();
  if (!raw) return "";
  return LANG_NAMES[raw] || raw.toUpperCase();
}

function channelLabel(stream) {
  const layout = String(stream.channel_layout || "").toLowerCase();
  if (layout.includes("5.1")) return "5.1";
  if (layout.includes("7.1")) return "7.1";
  if (layout === "stereo") return "2.0";
  if (layout === "mono") return "1.0";
  const ch = Number(stream.channels || 0);
  if (ch === 6) return "5.1";
  if (ch === 8) return "7.1";
  if (ch === 2) return "2.0";
  if (ch === 1) return "1.0";
  return ch ? `${ch}ch` : "";
}

function codecLabel(codec) {
  const c = String(codec || "").toLowerCase();
  if (c === "eac3") return "EAC3";
  if (c === "ac3") return "AC3";
  if (c === "aac") return "AAC";
  if (c === "dts") return "DTS";
  if (c === "truehd") return "TrueHD";
  if (c === "flac") return "FLAC";
  if (c === "mp3") return "MP3";
  return c.toUpperCase();
}

function isTextSubtitle(codec) {
  const c = String(codec || "").toLowerCase();
  if (BITMAP_SUB_CODECS.has(c)) return false;
  if (TEXT_SUB_CODECS.has(c)) return true;
  return !c.includes("pgs") && !c.includes("dvd") && !c.includes("vobsub");
}

function audioTitle(stream, order) {
  const lang = langLabel(tagOf(stream, "language"));
  const codec = codecLabel(stream.codec_name);
  const ch = channelLabel(stream);
  const named = String(tagOf(stream, "title") || "").trim();
  const bits = [`${order}.`, lang || named || "Hangsáv", `(${[codec, ch].filter(Boolean).join(" ")})`];
  return bits.filter(Boolean).join(" ").replace(" (", " (");
}

function subtitleTitle(stream, order) {
  const lang = langLabel(tagOf(stream, "language"));
  const named = String(tagOf(stream, "title") || "").trim();
  const codec = String(stream.codec_name || "").toLowerCase();
  const text = isTextSubtitle(codec);
  const kind = text ? (named || "Felirat") : "képes formátum / nem szöveges";
  return `${order}. ${[lang, kind].filter(Boolean).join(" · ")}`;
}

function runProbe(full) {
  if (!FFPROBE) {
    const err = new Error("Az ffprobe nem érhető el ezen a PC-n");
    err.status = 501;
    throw err;
  }
  const result = spawnSync(FFPROBE, [
    "-v", "quiet",
    "-print_format", "json",
    "-show_streams",
    "-show_format",
    full
  ], { encoding: "utf8", windowsHide: true, maxBuffer: 20 * 1024 * 1024 });
  if (result.status !== 0) {
    const err = new Error("ffprobe nem tudta beolvasni a fájlt");
    err.status = 500;
    throw err;
  }
  return JSON.parse(result.stdout || "{}");
}

async function findSidecarSubs(videoFull, sourceId) {
  const dir = path.win32.dirname(videoFull);
  const ext = path.win32.extname(videoFull);
  const base = path.win32.basename(videoFull, ext).toLowerCase();
  const entries = await fsp.readdir(dir, { withFileTypes: true });
  const found = [];
  for (const entry of entries) {
    if (!entry.isFile()) continue;
    const subExt = path.win32.extname(entry.name).toLowerCase();
    if (!SUB_EXT.has(subExt)) continue;
    const subBase = entry.name.slice(0, -subExt.length).toLowerCase();
    if (subBase === base || subBase.startsWith(base + ".") || subBase.startsWith(base + "_") || subBase.startsWith(base + "-")) {
      found.push({
        source: "external",
        streamIndex: null,
        codec: subExt.slice(1),
        language: "",
        title: entry.name,
        isText: true,
        path: toRel(path.win32.join(dir, entry.name), sourceId)
      });
    }
  }
  return found;
}

async function getTracks(rel, sourceId) {
  const full = resolveSafe(rel, sourceId);
  const st = await fsp.stat(full);
  if (!st.isFile()) {
    const err = new Error("Nem fájl");
    err.status = 400;
    throw err;
  }
  const cacheKey = `${full}|${st.size}|${st.mtimeMs}`;
  if (probeCache.has(cacheKey)) return probeCache.get(cacheKey);

  const probed = runProbe(full);
  const streams = Array.isArray(probed.streams) ? probed.streams : [];
  const videoStream = streams.find((s) => s.codec_type === "video" && Number(s.width) > 0 && !["png", "mjpeg", "bmp"].includes(String(s.codec_name || "").toLowerCase()));
  const audioTracks = [];
  const subtitleTracks = await findSidecarSubs(full, sourceId);

  let audioOrder = 0;
  let subOrder = subtitleTracks.length;
  for (const stream of streams) {
    if (stream.codec_type === "audio") {
      audioOrder += 1;
      audioTracks.push({
        streamIndex: stream.index,
        codec: stream.codec_name || "",
        channels: stream.channels || 0,
        channelLayout: stream.channel_layout || channelLabel(stream),
        language: String(tagOf(stream, "language") || "").toLowerCase(),
        title: audioTitle(stream, audioOrder),
        default: Boolean(stream.disposition && stream.disposition.default)
      });
    }
    if (stream.codec_type === "subtitle") {
      subOrder += 1;
      const codec = stream.codec_name || "";
      subtitleTracks.push({
        source: "embedded",
        streamIndex: stream.index,
        codec,
        language: String(tagOf(stream, "language") || "").toLowerCase(),
        title: subtitleTitle(stream, subOrder),
        isText: isTextSubtitle(codec),
        path: toRel(full, sourceId)
      });
    }
  }

  const data = {
    path: toRel(full, sourceId),
    duration: Number(probed.format && probed.format.duration) || 0,
    width: videoStream ? videoStream.width : 0,
    height: videoStream ? videoStream.height : 0,
    videoCodec: videoStream ? videoStream.codec_name : "",
    defaultAudioIndex: audioTracks[0] ? audioTracks[0].streamIndex : null,
    audioTracks,
    subtitleTracks
  };
  probeCache.set(cacheKey, data);
  return data;
}

function cacheFileForSub(full, streamIndex, st) {
  const hash = crypto.createHash("sha1").update(`${full}|${st.size}|${st.mtimeMs}`).digest("hex");
  return path.join(CACHE_DIR, `sub-${hash}-${streamIndex}.vtt`);
}

async function readCachedVtt(file) {
  try {
    const cached = await fsp.readFile(file, "utf8");
    if (cached.startsWith("WEBVTT") && cached.trim().length > 8) return cached;
  } catch {}
  return null;
}

function stopSubExtractor() {
  if (!subExtractor) return;
  const current = subExtractor;
  subExtractor = null;
  killChild(current.child);
}

function startSubExtractor({ key, full, streamIndex, outFile, memKey }) {
  if (subExtractor && subExtractor.key === key) {
    return subExtractor.promise;
  }
  stopSubExtractor();

  const tmp = `${outFile}.part`;
  const args = [
    "-y", "-nostdin", "-v", "error",
    "-probesize", "32k",
    "-i", full,
    "-map", `0:${Number(streamIndex)}`,
    "-vn", "-an", "-dn",
    "-f", "webvtt", tmp
  ];

  const child = spawn(FFMPEG, args, { windowsHide: true });
  const errors = [];
  child.stderr.on("data", (buf) => errors.push(buf));

  const promise = new Promise((resolve, reject) => {
    child.on("error", reject);
    child.on("close", async (code) => {
      if (subExtractor && subExtractor.child === child) subExtractor = null;
      if (code !== 0) {
        try { await fsp.unlink(tmp); } catch {}
        reject(new Error(Buffer.concat(errors).toString("utf8") || "ffmpeg feliratkinyerés sikertelen"));
        return;
      }
      try {
        const text = await fsp.readFile(tmp, "utf8");
        const vtt = text.startsWith("WEBVTT") ? text : `WEBVTT\n\n${text}`;
        await fsp.writeFile(outFile, vtt, "utf8");
        try { await fsp.unlink(tmp); } catch {}
        subtitleCache.set(memKey, vtt);
        resolve(vtt);
      } catch (err) {
        reject(err);
      }
    });
  });

  subExtractor = { key, child, promise, startedAt: Date.now() };
  promise.catch((err) => {
    console.error("[subs]", err.message || err);
  });
  return promise;
}

async function serveEmbeddedSubtitle(res, rel, streamIndex, sourceId) {
  if (!FFMPEG) {
    sendJson(res, 501, { error: "Az ffmpeg nem érhető el ezen a PC-n" });
    return;
  }
  const full = resolveSafe(rel, sourceId);
  const st = await fsp.stat(full);
  const memKey = `${full}|${streamIndex}|${st.size}|${st.mtimeMs}`;
  const cacheFile = cacheFileForSub(full, streamIndex, st);
  const jobKey = memKey;

  if (subtitleCache.has(memKey)) {
    sendText(res, 200, subtitleCache.get(memKey), "text/vtt; charset=utf-8");
    return;
  }
  const cached = await readCachedVtt(cacheFile);
  if (cached) {
    subtitleCache.set(memKey, cached);
    sendText(res, 200, cached, "text/vtt; charset=utf-8");
    return;
  }

  const tracks = await getTracks(rel, sourceId);
  const track = tracks.subtitleTracks.find((t) => t.source === "embedded" && Number(t.streamIndex) === Number(streamIndex));
  if (!track) {
    sendJson(res, 404, { error: "Nincs ilyen beágyazott feliratsáv" });
    return;
  }
  if (!track.isText) {
    sendJson(res, 415, { error: "Ez képes felirat (PGS/VobSub), szövegként nem jeleníthető meg" });
    return;
  }

  if (!subExtractor || subExtractor.key !== jobKey) {
    startSubExtractor({
      key: jobKey,
      full,
      streamIndex,
      outFile: cacheFile,
      memKey
    });
  }
  sendJson(res, 202, { status: "pending", message: "Felirat előkészítése…" });
}

async function serveSubtitle(res, rel, streamIndex, sourceId) {
  if (streamIndex !== null && streamIndex !== undefined && String(streamIndex) !== "") {
    await serveEmbeddedSubtitle(res, rel, streamIndex, sourceId);
    return;
  }
  const full = resolveSafe(rel, sourceId);
  const ext = path.extname(full).toLowerCase();
  if (!SUB_EXT.has(ext)) {
    sendJson(res, 400, { error: "Csak .srt vagy .vtt felirat kérhető" });
    return;
  }
  const raw = await fsp.readFile(full, "utf8");
  const vtt = ext === ".vtt" ? (raw.startsWith("WEBVTT") ? raw : `WEBVTT\n\n${raw}`) : srtToVtt(raw);
  sendText(res, 200, vtt, "text/vtt; charset=utf-8");
}

function attachChildProcess(req, res, child) {
  const stop = () => {
    killChild(child);
  };
  req.on("close", stop);
  res.on("close", stop);
  child.stdout.pipe(res);
  child.stderr.on("data", (buf) => {
    console.error("[ffmpeg]", buf.toString());
  });
  child.on("error", () => {
    if (!res.headersSent) sendJson(res, 500, { error: "ffmpeg indítási hiba" });
    else res.destroy();
  });
  child.on("close", () => {
    if (!res.writableEnded) res.end();
  });
}

async function remuxAudio(req, res, rel, audioIndex, startSec, sourceId) {
  if (!FFMPEG) {
    sendJson(res, 501, { error: "Az ffmpeg nem érhető el ezen a PC-n" });
    return;
  }
  const full = resolveSafe(rel, sourceId);
  const start = Math.max(0, Number(startSec) || 0);
  const args = ["-hide_banner", "-loglevel", "error"];
  if (start > 0) args.push("-ss", String(start));
  args.push(
    "-i", full,
    "-map", "0:v:0",
    "-map", `0:${Number(audioIndex)}`,
    "-c:v", "copy",
    "-c:a", "aac",
    "-ac", "2",
    "-b:a", "256k",
    "-movflags", "frag_keyframe+empty_moov+default_base_moof",
    "-f", "mp4",
    "pipe:1"
  );
  tuneSocket(req, res);
  res.writeHead(200, corsHeaders({
    "Content-Type": "video/mp4",
    "Accept-Ranges": "none"
  }));
  tuneSocket(req, res);
  if (req.method === "HEAD") {
    res.end();
    return;
  }
  const child = spawn(FFMPEG, args, { windowsHide: true });
  attachChildProcess(req, res, child);
}

function decodeXml(value) {
  return String(value || "")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, "&");
}

function parseDidl(didl) {
  const items = [];
  const containerRe = /<container\b([^>]*)>([\s\S]*?)<\/container>/gi;
  const itemRe = /<item\b([^>]*)>([\s\S]*?)<\/item>/gi;
  const attr = (attrs, name) => {
    const m = new RegExp(`${name}="([^"]*)"`, "i").exec(attrs);
    return m ? decodeXml(m[1]) : "";
  };
  const tag = (xml, name) => {
    const m = new RegExp(`<${name}[^>]*>([\\s\\S]*?)<\\/${name}>`, "i").exec(xml);
    return m ? decodeXml(m[1].trim()) : "";
  };

  let match;
  while ((match = containerRe.exec(didl))) {
    items.push({
      type: "dir",
      id: attr(match[1], "id"),
      parentID: attr(match[1], "parentID"),
      childCount: Number(attr(match[1], "childCount") || 0),
      title: tag(match[2], "dc:title") || tag(match[2], "title")
    });
  }
  while ((match = itemRe.exec(didl))) {
    const resMatch = /<res\b([^>]*)>([\s\S]*?)<\/res>/i.exec(match[2]);
    const resAttrs = resMatch ? resMatch[1] : "";
    const sizeMatch = /size="(\d+)"/i.exec(resAttrs);
    const protoMatch = /protocolInfo="([^"]*)"/i.exec(resAttrs);
    items.push({
      type: "video",
      id: attr(match[1], "id"),
      parentID: attr(match[1], "parentID"),
      title: tag(match[2], "dc:title") || tag(match[2], "title"),
      url: resMatch ? decodeXml(resMatch[2].trim()) : "",
      size: sizeMatch ? Number(sizeMatch[1]) : 0,
      protocolInfo: protoMatch ? decodeXml(protoMatch[1]) : "",
      class: tag(match[2], "upnp:class")
    });
  }
  return items;
}

async function twonkyBrowse(objectId, start = 0, count = 200) {
  const envelope = `<?xml version="1.0" encoding="utf-8"?>
<s:Envelope xmlns:s="http://schemas.xmlsoap.org/soap/envelope/" s:encodingStyle="http://schemas.xmlsoap.org/soap/encoding/">
  <s:Body>
    <u:Browse xmlns:u="urn:schemas-upnp-org:service:ContentDirectory:1">
      <ObjectID>${String(objectId || "0").replace(/[<>&]/g, "")}</ObjectID>
      <BrowseFlag>BrowseDirectChildren</BrowseFlag>
      <Filter>*</Filter>
      <StartingIndex>${Number(start) || 0}</StartingIndex>
      <RequestedCount>${Number(count) || 200}</RequestedCount>
      <SortCriteria></SortCriteria>
    </u:Browse>
  </s:Body>
</s:Envelope>`;

  const response = await fetch(`${TWONKY}/ContentDirectory/Control`, {
    method: "POST",
    headers: {
      "Content-Type": 'text/xml; charset="utf-8"',
      SOAPAction: '"urn:schemas-upnp-org:service:ContentDirectory:1#Browse"'
    },
    body: envelope
  });
  const xml = await response.text();
  if (!response.ok) {
    const err = new Error(`Twonky SOAP hiba: HTTP ${response.status}`);
    err.status = 502;
    throw err;
  }
  const resultMatch = /<Result>([\s\S]*?)<\/Result>/i.exec(xml);
  const totalMatch = /<TotalMatches>(\d+)<\/TotalMatches>/i.exec(xml);
  const returnedMatch = /<NumberReturned>(\d+)<\/NumberReturned>/i.exec(xml);
  const didl = resultMatch ? decodeXml(resultMatch[1]) : "";
  return {
    objectId: objectId || "0",
    total: totalMatch ? Number(totalMatch[1]) : 0,
    returned: returnedMatch ? Number(returnedMatch[1]) : 0,
    items: parseDidl(didl)
  };
}

function transcode(req, res, rel, sourceId) {
  if (!FFMPEG) {
    sendJson(res, 501, { error: "Az ffmpeg nem érhető el ezen a PC-n" });
    return;
  }
  const full = resolveSafe(rel, sourceId);
  const args = [
    "-hide_banner",
    "-loglevel", "error",
    "-i", full,
    "-map", "0:v:0",
    "-map", "0:a:0?",
    "-c:v", "libx264",
    "-preset", "veryfast",
    "-crf", "22",
    "-c:a", "aac",
    "-ac", "2",
    "-b:a", "192k",
    "-movflags", "frag_keyframe+empty_moov+default_base_moof",
    "-f", "mp4",
    "pipe:1"
  ];
  res.writeHead(200, corsHeaders({
    "Content-Type": "video/mp4",
    "Accept-Ranges": "none"
  }));
  const child = spawn(FFMPEG, args, { windowsHide: true });
  attachChildProcess(req, res, child);
}

async function proxyRemoteMedia(req, res, targetUrl, extraHeaders = {}) {
  tuneSocket(req, res);
  const url = new URL(targetUrl);
  const headers = { ...extraHeaders };
  if (req.headers.range) headers.Range = req.headers.range;
  const upstream = await fetch(url, { method: req.method === "HEAD" ? "HEAD" : "GET", headers });
  const out = corsHeaders({
    "Content-Type": upstream.headers.get("content-type") || "application/octet-stream",
    "Accept-Ranges": upstream.headers.get("accept-ranges") || "bytes"
  });
  const len = upstream.headers.get("content-length");
  const cr = upstream.headers.get("content-range");
  if (len) out["Content-Length"] = len;
  if (cr) out["Content-Range"] = cr;
  res.writeHead(upstream.status, out);
  tuneSocket(req, res);
  if (req.method === "HEAD" || !upstream.body) {
    res.end();
    return;
  }
  const reader = upstream.body.getReader();
  req.on("close", () => reader.cancel().catch(() => {}));
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    if (!res.write(Buffer.from(value))) {
      await new Promise((resolve) => res.once("drain", resolve));
    }
  }
  res.end();
}

async function proxyTwonkyMedia(req, res, targetUrl) {
  const url = new URL(targetUrl);
  const allowed = new Set();
  if (TWONKY) allowed.add(new URL(TWONKY).origin);
  for (const server of discoveredDlna.values()) {
    try { allowed.add(new URL(server.location).origin); } catch {}
  }
  if (!allowed.has(url.origin)) {
    sendJson(res, 403, { error: "Csak a felderített helyi médiaszerver proxyzható" });
    return;
  }
  await proxyRemoteMedia(req, res, targetUrl);
}

async function readBody(req) {
  const chunks = [];
  for await (const chunk of req) chunks.push(chunk);
  return Buffer.concat(chunks).toString("utf8");
}

async function parseDlnaXml(xml, objectId) {
  const resultMatch = /<Result>([\s\S]*?)<\/Result>/i.exec(xml);
  const totalMatch = /<TotalMatches>(\d+)<\/TotalMatches>/i.exec(xml);
  const returnedMatch = /<NumberReturned>(\d+)<\/NumberReturned>/i.exec(xml);
  const didl = resultMatch ? decodeXml(resultMatch[1]) : "";
  return {
    objectId: objectId || "0",
    total: totalMatch ? Number(totalMatch[1]) : 0,
    returned: returnedMatch ? Number(returnedMatch[1]) : 0,
    items: parseDidl(didl)
  };
}

const server = http.createServer(async (req, res) => {
  try {
    if (req.method === "OPTIONS") {
      res.writeHead(204, corsHeaders());
      res.end();
      return;
    }
    if (req.method !== "GET" && req.method !== "HEAD" && req.method !== "POST") {
      sendJson(res, 405, { error: "Csak GET/HEAD/POST" });
      return;
    }

    const url = new URL(req.url, `http://127.0.0.1:${PORT}`);
    const pathname = url.pathname;
    const started = Date.now();
    res.on("finish", () => {
      if (pathname === "/api/health" || pathname === "/") return;
      logRequest(`${req.method} ${pathname} range=${req.headers.range || "-"} status=${res.statusCode} ms=${Date.now() - started} path=${url.searchParams.get("path") || ""} source=${url.searchParams.get("source") || ""}`);
    });

    if (pathname === "/" || pathname === "/app" || pathname === "/app/" || pathname === "/player" || pathname === "/player/") {
      if (pathname === "/") {
        res.writeHead(302, corsHeaders({ Location: "/app" }));
        res.end();
        return;
      }
      const html = await buildPlayerHtml();
      if (!html) {
        sendJson(res, 500, { error: "A LeIeL Cinema felület nem található" });
        return;
      }
      sendText(res, 200, html, "text/html; charset=utf-8");
      return;
    }

    if (pathname === "/dashboard" || pathname === "/dashboard/") {
      const html = await readDashboardHtml();
      sendText(res, 200, html, "text/html; charset=utf-8");
      return;
    }

    if (pathname.startsWith("/app/") || pathname.startsWith("/player/")) {
      const rel = pathname.replace(/^\/(app|player)\//, "");
      await servePlayerAsset(res, rel);
      return;
    }

    if (pathname === "/api/health") {
      sendJson(res, 200, {
        ok: true,
        name: "LeIeL Cinema NAS Bridge",
        port: PORT,
        lan: lanAddresses(),
        lanUrls: lanUrls(),
        root: ROOT,
        twonky: TWONKY,
        ffmpeg: Boolean(FFMPEG),
        ffprobe: Boolean(FFPROBE),
        ffmpegPath: FFMPEG,
        endpoints: ["/api/browse", "/api/stream", "/api/subtitle", "/api/tracks", "/api/twonky", "/api/dlna", "/api/discover", "/api/drives", "/api/sources", "/api/transcode", "/api/health"]
      });
      return;
    }

    if (pathname === "/api/browse") {
      const data = await browse(url.searchParams.get("path") || "", url.searchParams.get("source") || "");
      sendJson(res, 200, data);
      return;
    }

    if (pathname === "/api/tracks") {
      const data = await getTracks(url.searchParams.get("path") || "", url.searchParams.get("source") || "");
      sendJson(res, 200, data);
      return;
    }

    if (pathname === "/api/stream") {
      const rel = url.searchParams.get("path") || "";
      const sourceId = url.searchParams.get("source") || "";
      const audio = url.searchParams.get("audio");
      const start = url.searchParams.get("start") || "0";
      const source = registry.get(sourceId);
      if (source && source.kind !== "fs") {
        await streamFile(req, res, rel, sourceId);
        return;
      }
      if (audio !== null && audio !== "") {
        const tracks = await getTracks(rel, sourceId);
        const requested = Number(audio);
        const defaultAudio = tracks.defaultAudioIndex;
        if (requested !== Number(defaultAudio)) {
          await remuxAudio(req, res, rel, requested, start, sourceId);
          return;
        }
      }
      await streamFile(req, res, rel, sourceId);
      return;
    }

    if (pathname === "/api/subtitle") {
      await serveSubtitle(res, url.searchParams.get("path") || "", url.searchParams.get("stream"), url.searchParams.get("source") || "");
      return;
    }

    if (pathname === "/api/discover") {
      const servers = await discoverDlna(2800);
      discoveredDlna.clear();
      for (const server of servers) discoveredDlna.set(server.id, server);
      sendJson(res, 200, { servers });
      return;
    }

    if (pathname === "/api/drives") {
      const drives = listWindowsDrives();
      registerDriveSources(registry, drives);
      sendJson(res, 200, { drives, sources: registry.listPublic() });
      return;
    }

    if (pathname === "/api/sources") {
      if (req.method === "POST") {
        const body = JSON.parse((await readBody(req)) || "{}");
        const type = String(body.type || "smb");
        if (type === "webdav") {
          if (!/^https?:\/\//i.test(body.url || "")) {
            sendJson(res, 400, { error: "A WebDAV cím http:// vagy https:// legyen" });
            return;
          }
          const saved = { id: body.id, type: "webdav", name: body.name || body.url, url: body.url, username: body.username || "", password: body.password || "" };
          registry.addWebdavSource(saved);
          await saveLocalConfig(__dirname, saved);
          sendJson(res, 200, { ok: true, sources: registry.listPublic() });
          return;
        }
        if (type === "url") {
          if (!/^https?:\/\//i.test(body.url || "")) {
            sendJson(res, 400, { error: "A videó URL http:// vagy https:// legyen" });
            return;
          }
          const saved = { id: body.id, type: "url", name: body.name || body.url, url: body.url };
          registry.addUrlSource(saved);
          await saveLocalConfig(__dirname, saved);
          sendJson(res, 200, { ok: true, sources: registry.listPublic() });
          return;
        }
        const rawPath = String(body.path || "");
        if (!rawPath || rawPath.includes("\0") || rawPath.split(/[\\/]/).includes("..")) {
          sendJson(res, 400, { error: "Érvénytelen forrásútvonal" });
          return;
        }
        const full = path.win32.normalize(rawPath);
        const st = await fsp.stat(full);
        if (!st.isDirectory()) {
          sendJson(res, 400, { error: "A forrásnak létező mappának kell lennie" });
          return;
        }
        const saved = { id: body.id, type: type === "local" ? "fs" : "smb", name: body.name || full, path: full };
        registry.addFsSource(saved);
        await saveLocalConfig(__dirname, saved);
        sendJson(res, 200, { ok: true, sources: registry.listPublic() });
        return;
      }
      sendJson(res, 200, { sources: registry.listPublic() });
      return;
    }

    if (pathname === "/api/dlna") {
      const media = url.searchParams.get("url");
      if (media) {
        await proxyTwonkyMedia(req, res, media);
        return;
      }
      const serverId = url.searchParams.get("server") || "";
      let controlUrl = "";
      if (serverId && discoveredDlna.has(serverId)) controlUrl = discoveredDlna.get(serverId).controlUrl;
      else if (TWONKY) controlUrl = `${TWONKY}/ContentDirectory/Control`;
      if (!controlUrl) {
        sendJson(res, 404, { error: "Nincs elérhető DLNA szerver" });
        return;
      }
      const xml = await dlnaBrowse(
        controlUrl,
        url.searchParams.get("objectId") || "0",
        url.searchParams.get("start") || 0,
        url.searchParams.get("count") || 200
      );
      sendJson(res, 200, await parseDlnaXml(xml, url.searchParams.get("objectId") || "0"));
      return;
    }

    if (pathname === "/api/twonky") {
      const media = url.searchParams.get("url");
      if (media) {
        await proxyTwonkyMedia(req, res, media);
        return;
      }
      if (!TWONKY) {
        sendJson(res, 404, { error: "Nincs beállított Twonky cím" });
        return;
      }
      const data = await twonkyBrowse(
        url.searchParams.get("objectId") || "0",
        url.searchParams.get("start") || 0,
        url.searchParams.get("count") || 200
      );
      sendJson(res, 200, data);
      return;
    }

    if (pathname === "/api/transcode") {
      transcode(req, res, url.searchParams.get("path") || "", url.searchParams.get("source") || "");
      return;
    }

    sendJson(res, 404, { error: "Nincs ilyen végpont" });
  } catch (err) {
    const status = err.status || (err.code === "ENOENT" ? 404 : 500);
    sendJson(res, status, { error: err.message || "Szerverhiba" });
  }
});

server.on("connection", (socket) => {
  try { socket.setNoDelay(true); } catch {}
});

server.on("error", async (err) => {
  if (err && err.code === "EADDRINUSE") {
    const ours = await probeExistingBridge();
    if (ours) {
      console.log(`A LeIeL NAS Bridge már fut a ${PORT}-es porton.`);
      console.log(`Lejátszó: ${playerUrl()}`);
      openDashboard();
      process.exit(0);
    }
    console.error(`A ${PORT}-es port foglalt, és nem a LeIeL NAS Bridge figyel rajta.`);
    console.error("Zárd be a másik programot, vagy állíts másik portot a config.json fájlban.");
    await pauseIfInteractive();
    process.exit(1);
  }
  await failAndWait(err);
});

server.listen(PORT, "0.0.0.0", () => {
  console.log(`LeIeL Cinema NAS Bridge listening on http://0.0.0.0:${PORT}`);
  console.log(`Lejátszó: ${playerUrl()}`);
  console.log(`Vezérlőpult: ${dashboardUrl()}`);
  console.log(`SMB root: ${ROOT || "(nincs helyi root, /api/drives)"}`);
  console.log(`Twonky: ${TWONKY || "(felderítés /api/discover)"}`);
  console.log(`ffmpeg: ${FFMPEG || "not found"}`);
  openDashboard();
});
