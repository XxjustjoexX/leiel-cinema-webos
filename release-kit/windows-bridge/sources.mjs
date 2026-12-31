import dgram from "node:dgram";
import fsp from "node:fs/promises";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { URL } from "node:url";

const VIDEO_EXT = new Set([".mp4", ".mkv", ".avi", ".mov", ".ts", ".m2ts", ".webm", ".wmv", ".flv", ".m4v"]);

export function createSourceRegistry(localConfig = {}) {
  const sources = new Map();

  function addFsSource(entry) {
    const root = path.win32.normalize(entry.path).replace(/[\\\/]+$/, "");
    const id = entry.id || `fs-${Buffer.from(root.toLowerCase()).toString("hex").slice(0, 16)}`;
    sources.set(id, {
      id,
      type: entry.type || "fs",
      name: entry.name || root,
      path: root,
      kind: "fs"
    });
    return sources.get(id);
  }

  function addWebdavSource(entry) {
    const base = String(entry.url || "").replace(/\/$/, "");
    const id = entry.id || `dav-${Buffer.from(base.toLowerCase()).toString("hex").slice(0, 16)}`;
    sources.set(id, {
      id,
      type: "webdav",
      name: entry.name || base,
      url: base,
      username: entry.username || "",
      password: entry.password || "",
      kind: "webdav"
    });
    return sources.get(id);
  }

  function addUrlSource(entry) {
    const href = String(entry.url || "");
    const id = entry.id || `url-${Buffer.from(href.toLowerCase()).toString("hex").slice(0, 16)}`;
    sources.set(id, {
      id,
      type: "url",
      name: entry.name || href,
      url: href,
      kind: "url"
    });
    return sources.get(id);
  }

  if (localConfig.root) {
    addFsSource({ id: "nas", type: "smb", name: "NAS", path: localConfig.root });
  }
  for (const item of localConfig.sources || []) {
    if (item && item.path) addFsSource(item);
    if (item && item.url && item.type === "webdav") addWebdavSource(item);
    if (item && item.url && item.type === "url") addUrlSource(item);
  }
  for (const item of localConfig.webdav || []) addWebdavSource(item);
  for (const item of localConfig.urls || []) addUrlSource(item);

  return {
    sources,
    addFsSource,
    addWebdavSource,
    addUrlSource,
    get(id) {
      if (id && sources.has(id)) return sources.get(id);
      if (sources.has("nas")) return sources.get("nas");
      return sources.values().next().value || null;
    },
    listPublic() {
      return [...sources.values()].map((s) => ({
        id: s.id,
        type: s.type,
        name: s.name,
        kind: s.kind,
        path: s.path || "",
        url: s.kind === "webdav" || s.kind === "url" ? s.url : ""
      }));
    }
  };
}

export async function loadLocalConfig(dir) {
  const localPath = path.join(dir, "bridge.local.json");
  const publicPath = path.join(dir, "config.json");
  let local = {};
  let pub = {};
  try { pub = JSON.parse(await fsp.readFile(publicPath, "utf8")); } catch {}
  try { local = JSON.parse(await fsp.readFile(localPath, "utf8")); } catch {}
  return { ...pub, ...local };
}

export async function saveLocalConfig(dir, data) {
  const localPath = path.join(dir, "bridge.local.json");
  const current = await loadLocalConfig(dir);
  const next = {
    port: current.port || 8787,
    root: current.root || "",
    twonky: current.twonky || "",
    sources: current.sources || [],
    webdav: current.webdav || [],
    urls: current.urls || []
  };
  if (data.type === "webdav") next.webdav.push(data);
  else if (data.type === "url") next.urls.push(data);
  else next.sources.push(data);
  await fsp.writeFile(localPath, JSON.stringify(next, null, 2), "utf8");
}

function parseSsdpHeaders(text) {
  const headers = {};
  for (const line of String(text).split(/\r?\n/)) {
    const idx = line.indexOf(":");
    if (idx > 0) headers[line.slice(0, idx).trim().toLowerCase()] = line.slice(idx + 1).trim();
  }
  return headers;
}

function xmlTag(xml, name) {
  const m = new RegExp(`<${name}[^>]*>([\\s\\S]*?)<\\/${name}>`, "i").exec(xml || "");
  return m ? m[1].trim() : "";
}

function findControlUrl(xml, serviceTypePart) {
  const re = /<service>([\s\S]*?)<\/service>/gi;
  let match;
  while ((match = re.exec(xml))) {
    const block = match[1];
    if (block.toLowerCase().includes(serviceTypePart.toLowerCase())) {
      return xmlTag(block, "controlURL") || xmlTag(block, "controlUrl");
    }
  }
  return "";
}

async function describeDevice(location) {
  const response = await fetch(location, { method: "GET" });
  const xml = await response.text();
  const base = new URL(location);
  const control = findControlUrl(xml, "ContentDirectory");
  let controlUrl = "";
  if (control) {
    controlUrl = new URL(control, xmlTag(xml, "URLBase") || base.origin + "/").href;
  }
  return {
    location,
    friendlyName: xmlTag(xml, "friendlyName") || location,
    manufacturer: xmlTag(xml, "manufacturer"),
    modelName: xmlTag(xml, "modelName"),
    deviceType: xmlTag(xml, "deviceType"),
    controlUrl
  };
}

export function discoverDlna(timeoutMs = 2500) {
  return new Promise((resolve) => {
    const found = new Map();
    const socket = dgram.createSocket({ type: "udp4", reuseAddr: true });
    const payload = Buffer.from(
      "M-SEARCH * HTTP/1.1\r\n" +
      "HOST: 239.255.255.250:1900\r\n" +
      "MAN: \"ssdp:discover\"\r\n" +
      "MX: 2\r\n" +
      "ST: urn:schemas-upnp-org:device:MediaServer:1\r\n" +
      "\r\n"
    );

    const finish = async () => {
      try { socket.close(); } catch {}
      const servers = [];
      for (const item of found.values()) {
        try {
          servers.push({ id: item.id, ...(await describeDevice(item.location)), st: item.st });
        } catch {
          servers.push({
            id: item.id,
            location: item.location,
            friendlyName: item.server || item.location,
            manufacturer: "",
            modelName: "",
            deviceType: item.st,
            controlUrl: "",
            st: item.st
          });
        }
      }
      resolve(servers);
    };

    socket.on("message", (msg) => {
      const headers = parseSsdpHeaders(msg.toString("utf8"));
      const location = headers.location;
      if (!location) return;
      const id = `dlna-${Buffer.from(location).toString("hex").slice(0, 20)}`;
      if (!found.has(id)) found.set(id, { id, location, st: headers.st || "", server: headers.server || "" });
    });

    socket.on("error", () => finish());
    socket.bind(0, () => {
      try { socket.setBroadcast(true); } catch {}
      socket.send(payload, 0, payload.length, 1900, "239.255.255.250");
      setTimeout(() => socket.send(payload, 0, payload.length, 1900, "239.255.255.250"), 400);
    });
    setTimeout(finish, timeoutMs);
  });
}

export function listWindowsDrives() {
  const drives = [];
  const ps = spawnSync("powershell.exe", [
    "-NoProfile",
    "-Command",
    "Get-PSDrive -PSProvider FileSystem | Select-Object Name,Root,DisplayRoot,Used,Free | ConvertTo-Json -Compress"
  ], { encoding: "utf8", windowsHide: true });
  try {
    const parsed = JSON.parse(ps.stdout || "[]");
    const rows = Array.isArray(parsed) ? parsed : [parsed];
    for (const row of rows) {
      if (!row || !row.Root) continue;
      drives.push({
        id: `drive-${String(row.Name || "").toLowerCase()}`,
        type: row.DisplayRoot ? "network" : "drive",
        name: row.DisplayRoot ? `${row.Name}: (${row.DisplayRoot})` : `${row.Name}:`,
        path: row.Root,
        displayRoot: row.DisplayRoot || "",
        free: Number(row.Free || 0),
        used: Number(row.Used || 0)
      });
    }
  } catch {}

  const videos = spawnSync("powershell.exe", [
    "-NoProfile",
    "-Command",
    "[Environment]::GetFolderPath('MyVideos')"
  ], { encoding: "utf8", windowsHide: true });
  const videosPath = String(videos.stdout || "").trim();
  if (videosPath) {
    drives.push({
      id: "videos",
      type: "videos",
      name: "Videos",
      path: videosPath
    });
  }
  return drives;
}

export function registerDriveSources(registry, drives) {
  for (const drive of drives) {
    if (!drive.path) continue;
    registry.addFsSource({
      id: drive.id,
      type: drive.type,
      name: drive.name,
      path: drive.path
    });
  }
}

function davAuthHeaders(source) {
  const headers = { Depth: "1" };
  if (source.username) {
    headers.Authorization = "Basic " + Buffer.from(`${source.username}:${source.password || ""}`).toString("base64");
  }
  return headers;
}

function decodeHref(href) {
  try { return decodeURIComponent(href); } catch { return href; }
}

export async function browseWebdav(source, rel) {
  const clean = String(rel || "").replace(/^\/+/, "").replace(/\.\./g, "");
  const target = clean ? `${source.url}/${clean}` : `${source.url}/`;
  const response = await fetch(target, {
    method: "PROPFIND",
    headers: {
      ...davAuthHeaders(source),
      "Content-Type": "application/xml"
    },
    body: `<?xml version="1.0"?><d:propfind xmlns:d="DAV:"><d:prop><d:displayname/><d:resourcetype/><d:getcontentlength/><d:getcontenttype/></d:prop></d:propfind>`
  });
  if (!response.ok && response.status !== 207) {
    const err = new Error(`WebDAV PROPFIND hiba: HTTP ${response.status}`);
    err.status = 502;
    throw err;
  }
  const xml = await response.text();
  const blocks = xml.split(/<d:response[\s>]/i).slice(1);
  const items = [];
  const basePath = new URL(source.url).pathname.replace(/\/$/, "");
  for (const block of blocks) {
    const href = decodeHref(xmlTag(block, "d:href") || xmlTag(block, "href"));
    if (!href) continue;
    let hrefPath = href;
    try { hrefPath = new URL(href, source.url).pathname; } catch {}
    const relPath = hrefPath.replace(basePath, "").replace(/^\/+/, "").replace(/\/$/, "");
    if (!relPath || relPath === clean.replace(/\/$/, "")) continue;
    const isDir = /<d:collection[\s/>]/i.test(block) || /collection/i.test(xmlTag(block, "d:resourcetype"));
    const name = xmlTag(block, "d:displayname") || relPath.split("/").pop();
    if (isDir) {
      items.push({ type: "dir", name, title: name, path: relPath });
    } else {
      const ext = path.extname(name).toLowerCase();
      if (!VIDEO_EXT.has(ext)) continue;
      items.push({
        type: "video",
        name,
        title: name,
        path: relPath,
        size: Number(xmlTag(block, "d:getcontentlength") || 0),
        mime: xmlTag(block, "d:getcontenttype") || "application/octet-stream"
      });
    }
  }
  const parent = clean.includes("/") ? clean.replace(/\/[^/]+$/, "") : (clean ? "" : null);
  return {
    root: source.url,
    path: clean,
    parent,
    items
  };
}

export function webdavFileUrl(source, rel) {
  const clean = String(rel || "").replace(/^\/+/, "").replace(/\.\./g, "");
  return `${source.url}/${clean}`;
}

export function webdavHeaders(source, extra = {}) {
  const headers = { ...extra };
  if (source.username) {
    headers.Authorization = "Basic " + Buffer.from(`${source.username}:${source.password || ""}`).toString("base64");
  }
  return headers;
}

export async function dlnaBrowse(controlUrl, objectId, start = 0, count = 200) {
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
  const response = await fetch(controlUrl, {
    method: "POST",
    headers: {
      "Content-Type": 'text/xml; charset="utf-8"',
      SOAPAction: '"urn:schemas-upnp-org:service:ContentDirectory:1#Browse"'
    },
    body: envelope
  });
  const xml = await response.text();
  if (!response.ok) {
    const err = new Error(`DLNA SOAP hiba: HTTP ${response.status}`);
    err.status = 502;
    throw err;
  }
  return xml;
}
