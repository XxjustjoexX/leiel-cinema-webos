/* LeIeL Cinema on-TV JS service. ES5 / Node 8 compatible. */
var Service = require("webos-service");
var dgram = require("dgram");
var http = require("http");
var https = require("https");
var url = require("url");
var os = require("os");

var SERVICE_NAME = "com.levente.leielplayer.service";
var VERSION = "1.6.0";
var SSDP_HOST = "239.255.255.250";
var SSDP_PORT = 1900;
var PROBE_PORTS = [9000, 8200, 32400, 8096];
var lastServers = {};

var service = new Service(SERVICE_NAME);

function decodeXml(value) {
  return String(value || "")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, "&");
}

function xmlTag(xml, name) {
  var re = new RegExp("<" + name + "[^>]*>([\\s\\S]*?)</" + name + ">", "i");
  var m = re.exec(xml || "");
  return m ? decodeXml(m[1]).trim() : "";
}

function attr(attrs, name) {
  var m = new RegExp(name + "=\"([^\"]*)\"", "i").exec(attrs || "");
  return m ? decodeXml(m[1]) : "";
}

function findControlUrl(xml, serviceTypePart) {
  var re = /<service>([\s\S]*?)<\/service>/gi;
  var match;
  while ((match = re.exec(xml))) {
    var block = match[1];
    if (block.toLowerCase().indexOf(String(serviceTypePart || "").toLowerCase()) >= 0) {
      return xmlTag(block, "controlURL") || xmlTag(block, "controlUrl");
    }
  }
  return "";
}

function resolveUrl(base, maybeRelative) {
  try {
    return url.resolve(base, maybeRelative);
  } catch (e) {
    return maybeRelative || "";
  }
}

function requestHttp(options, body, timeoutMs, cb) {
  var parsed = url.parse(options.href);
  var lib = parsed.protocol === "https:" ? https : http;
  var reqOpts = {
    protocol: parsed.protocol,
    hostname: parsed.hostname,
    port: parsed.port,
    path: parsed.path,
    method: options.method || "GET",
    headers: options.headers || {}
  };
  var settled = false;
  function finish(err, status, text, headers) {
    if (settled) return;
    settled = true;
    cb(err, status, text, headers);
  }
  var req = lib.request(reqOpts, function (res) {
    var chunks = [];
    res.on("data", function (chunk) { chunks.push(chunk); });
    res.on("end", function () {
      finish(null, res.statusCode, Buffer.concat(chunks).toString("utf8"), res.headers || {});
    });
  });
  req.on("error", function (err) { finish(err); });
  req.setTimeout(timeoutMs || 5000, function () {
    try { req.abort(); } catch (e) {}
    finish(new Error("timeout"));
  });
  if (body) req.write(body);
  req.end();
}

function httpGet(href, timeoutMs, cb) {
  requestHttp({ href: href, method: "GET" }, null, timeoutMs, cb);
}

function parseSsdpHeaders(text) {
  var headers = {};
  String(text || "").split(/\r?\n/).forEach(function (line) {
    var idx = line.indexOf(":");
    if (idx < 1) return;
    headers[line.slice(0, idx).trim().toLowerCase()] = line.slice(idx + 1).trim();
  });
  return headers;
}

function describeDevice(location, extra, cb) {
  httpGet(location, 4000, function (err, status, xml) {
    if (err || !xml) {
      cb(null, {
        id: extra.id || ("dlna-" + Buffer.from(location).toString("hex")),
        location: location,
        friendlyName: extra.server || location,
        manufacturer: "",
        modelName: "",
        deviceType: extra.st || "",
        serverType: extra.st || "",
        UDN: extra.usn || "",
        controlURL: "",
        controlUrl: ""
      });
      return;
    }
    var urlBase = xmlTag(xml, "URLBase") || location;
    var control = findControlUrl(xml, "ContentDirectory");
    var controlURL = control ? resolveUrl(urlBase, control) : "";
    cb(null, {
      id: extra.id || ("dlna-" + Buffer.from(location).toString("hex")),
      location: location,
      friendlyName: xmlTag(xml, "friendlyName") || extra.server || location,
      manufacturer: xmlTag(xml, "manufacturer"),
      modelName: xmlTag(xml, "modelName"),
      deviceType: xmlTag(xml, "deviceType") || extra.st || "",
      serverType: xmlTag(xml, "deviceType") || extra.st || "",
      UDN: xmlTag(xml, "UDN") || extra.usn || "",
      controlURL: controlURL,
      controlUrl: controlURL
    });
  });
}

function looksLikeMediaServer(xml) {
  var text = String(xml || "").toLowerCase();
  return text.indexOf("mediaserver") >= 0 ||
    text.indexOf("contentdirectory") >= 0 ||
    (text.indexOf("<device") >= 0 && text.indexOf("friendlyname") >= 0);
}

function probeOne(ip, port, cb) {
  var paths = ["/description.xml", "/rootDesc.xml", "/"];
  var index = 0;
  function next() {
    if (index >= paths.length) {
      cb(null);
      return;
    }
    var href = "http://" + ip + ":" + port + paths[index];
    index += 1;
    httpGet(href, 450, function (err, status, body) {
      if (!err && status >= 200 && status < 400 && looksLikeMediaServer(body)) {
        cb({
          location: href,
          server: ip + ":" + port,
          st: "probe"
        });
        return;
      }
      next();
    });
  }
  next();
}

function localPrefixes() {
  var prefixes = [];
  var ifaces = os.networkInterfaces() || {};
  Object.keys(ifaces).forEach(function (name) {
    (ifaces[name] || []).forEach(function (info) {
      if (!info || info.internal) return;
      if (info.family !== "IPv4" && info.family !== 4) return;
      var parts = String(info.address || "").split(".");
      if (parts.length !== 4) return;
      var prefix = parts[0] + "." + parts[1] + "." + parts[2];
      if (prefixes.indexOf(prefix) < 0) prefixes.push(prefix);
    });
  });
  return prefixes;
}

function probeHosts(ips, cb) {
  var found = [];
  var jobs = [];
  ips.forEach(function (ip) {
    PROBE_PORTS.forEach(function (port) {
      jobs.push({ ip: ip, port: port });
    });
  });
  var index = 0;
  var active = 0;
  function next() {
    if (index >= jobs.length && active === 0) {
      cb(found);
      return;
    }
    while (active < 20 && index < jobs.length) {
      (function (job) {
        active += 1;
        probeOne(job.ip, job.port, function (hit) {
          if (hit) found.push(hit);
          active -= 1;
          next();
        });
      })(jobs[index]);
      index += 1;
    }
  }
  if (!jobs.length) cb(found);
  else next();
}

function uniqueLocations(list) {
  var seen = {};
  var out = [];
  list.forEach(function (item) {
    var key = String(item.location || "").toLowerCase();
    if (!key || seen[key]) return;
    seen[key] = true;
    out.push(item);
  });
  return out;
}

function describeAll(rawList, cb) {
  var servers = [];
  var index = 0;
  function next() {
    if (index >= rawList.length) {
      lastServers = {};
      servers.forEach(function (server) {
        lastServers[server.id] = server;
      });
      cb(servers);
      return;
    }
    var item = rawList[index];
    index += 1;
    describeDevice(item.location, item, function (err, described) {
      if (described) servers.push(described);
      next();
    });
  }
  next();
}

function ssdpSearch(timeoutMs, cb) {
  var found = [];
  var socket;
  var finished = false;
  var targets = [
    "ssdp:all",
    "urn:schemas-upnp-org:device:MediaServer:1",
    "urn:schemas-upnp-org:service:ContentDirectory:1"
  ];

  function finish() {
    if (finished) return;
    finished = true;
    try { socket.close(); } catch (e) {}
    cb(uniqueLocations(found));
  }

  try {
    socket = dgram.createSocket("udp4");
  } catch (e) {
    cb([]);
    return;
  }

  socket.on("error", function () { finish(); });
  socket.on("message", function (msg) {
    var headers = parseSsdpHeaders(msg.toString("utf8"));
    var location = headers.location;
    if (!location) return;
    found.push({
      id: "dlna-" + Buffer.from(location).toString("hex"),
      location: location,
      st: headers.st || "",
      usn: headers.usn || "",
      server: headers.server || ""
    });
  });

  socket.bind(0, function () {
    try { socket.setBroadcast(true); } catch (e1) {}
    try { socket.setMulticastTTL(2); } catch (e2) {}
    targets.forEach(function (st, idx) {
      var payload = Buffer.from(
        "M-SEARCH * HTTP/1.1\r\n" +
        "HOST: 239.255.255.250:1900\r\n" +
        "MAN: \"ssdp:discover\"\r\n" +
        "MX: 2\r\n" +
        "ST: " + st + "\r\n" +
        "\r\n"
      );
      setTimeout(function () {
        try { socket.send(payload, 0, payload.length, SSDP_PORT, SSDP_HOST); } catch (e3) {}
      }, idx * 180);
    });
  });

  setTimeout(finish, timeoutMs || 3200);
}

function discoverServers(params, cb) {
  ssdpSearch(3200, function (raw) {
    function afterProbe(extra) {
      describeAll(uniqueLocations(raw.concat(extra || [])), function (servers) {
        var media = [];
        servers.forEach(function (server) {
          var type = String(server.deviceType || server.serverType || "").toLowerCase();
          if (server.controlURL || type.indexOf("mediaserver") >= 0) media.push(server);
        });
        cb(null, media.length ? media : servers);
      });
    }
    var probeIp = params && params.probeIp ? String(params.probeIp).replace(/[^\d.]/g, "") : "";
    if (raw.length && !probeIp) {
      afterProbe([]);
      return;
    }
    var ips = [];
    if (probeIp) ips.push(probeIp);
    if (!raw.length) {
      localPrefixes().forEach(function (prefix) {
        var i;
        for (i = 1; i <= 254; i += 1) ips.push(prefix + "." + i);
      });
    }
    probeHosts(ips, afterProbe);
  });
}

function mediaTypeFromItem(className, mime, protocolInfo) {
  var cls = String(className || "").toLowerCase();
  var type = String(mime || "").toLowerCase();
  var proto = String(protocolInfo || "").toLowerCase();
  if (cls.indexOf("imageitem") >= 0 || type.indexOf("image/") === 0) return "image";
  if (cls.indexOf("audioitem") >= 0 || type.indexOf("audio/") === 0) return "audio";
  if (cls.indexOf("videoitem") >= 0 || type.indexOf("video/") === 0) return "video";
  if (proto.indexOf("image/") >= 0) return "image";
  if (proto.indexOf("audio/") >= 0) return "audio";
  return "video";
}

function mimeFromProtocol(protocolInfo, fallback) {
  var parts = String(protocolInfo || "").split(":");
  if (parts.length >= 3 && parts[2]) return parts[2];
  return fallback || "";
}

function parseDidl(didl) {
  var items = [];
  var cre = /<container\b([^>]*)>([\s\S]*?)<\/container>/gi;
  var ire = /<item\b([^>]*)>([\s\S]*?)<\/item>/gi;
  var match;
  while ((match = cre.exec(didl))) {
    items.push({
      type: "folder",
      title: xmlTag(match[2], "dc:title") || xmlTag(match[2], "title"),
      objectId: attr(match[1], "id"),
      id: attr(match[1], "id"),
      url: "",
      mime: "",
      childCount: Number(attr(match[1], "childCount") || 0)
    });
  }
  while ((match = ire.exec(didl))) {
    var resMatch = /<res\b([^>]*)>([\s\S]*?)<\/res>/i.exec(match[2]);
    var protocolInfo = resMatch ? attr(resMatch[1], "protocolInfo") : "";
    var mime = mimeFromProtocol(protocolInfo, "");
    var className = xmlTag(match[2], "upnp:class");
    items.push({
      type: mediaTypeFromItem(className, mime, protocolInfo),
      title: xmlTag(match[2], "dc:title") || xmlTag(match[2], "title"),
      objectId: attr(match[1], "id"),
      id: attr(match[1], "id"),
      url: resMatch ? decodeXml(resMatch[2]).trim() : "",
      mime: mime,
      protocolInfo: protocolInfo,
      duration: resMatch ? attr(resMatch[1], "duration") : "",
      size: resMatch ? Number(attr(resMatch[1], "size") || 0) : 0
    });
  }
  return items;
}

function browseDlna(params, cb) {
  var objectId = String((params && params.objectId) || "0").replace(/[<>&]/g, "");
  var controlURL = (params && (params.controlURL || params.controlUrl)) || "";
  var serverId = params && params.serverId;
  if (!controlURL && serverId && lastServers[serverId]) {
    controlURL = lastServers[serverId].controlURL || lastServers[serverId].controlUrl;
  }
  if (!controlURL) {
    cb(new Error("Missing DLNA controlURL"));
    return;
  }
  var start = Number((params && params.start) || 0) || 0;
  var count = Number((params && params.count) || 200) || 200;
  var envelope =
    "<?xml version=\"1.0\" encoding=\"utf-8\"?>" +
    "<s:Envelope xmlns:s=\"http://schemas.xmlsoap.org/soap/envelope/\" s:encodingStyle=\"http://schemas.xmlsoap.org/soap/encoding/\">" +
    "<s:Body><u:Browse xmlns:u=\"urn:schemas-upnp-org:service:ContentDirectory:1\">" +
    "<ObjectID>" + objectId + "</ObjectID>" +
    "<BrowseFlag>BrowseDirectChildren</BrowseFlag>" +
    "<Filter>*</Filter>" +
    "<StartingIndex>" + start + "</StartingIndex>" +
    "<RequestedCount>" + count + "</RequestedCount>" +
    "<SortCriteria></SortCriteria>" +
    "</u:Browse></s:Body></s:Envelope>";
  requestHttp({
    href: controlURL,
    method: "POST",
    headers: {
      "Content-Type": "text/xml; charset=\"utf-8\"",
      "SOAPAction": "\"urn:schemas-upnp-org:service:ContentDirectory:1#Browse\"",
      "Content-Length": Buffer.byteLength(envelope)
    }
  }, envelope, 12000, function (err, status, xml) {
    if (err) {
      cb(err);
      return;
    }
    if (status < 200 || status >= 300) {
      cb(new Error("SOAP HTTP " + status));
      return;
    }
    var resultMatch = /<Result>([\s\S]*?)<\/Result>/i.exec(xml || "");
    var didl = resultMatch ? decodeXml(resultMatch[1]) : "";
    cb(null, {
      objectId: objectId,
      controlURL: controlURL,
      total: Number(xmlTag(xml, "TotalMatches") || 0),
      returned: Number(xmlTag(xml, "NumberReturned") || 0),
      items: parseDidl(didl)
    });
  });
}

function decodeHref(href) {
  try { return decodeURIComponent(href); } catch (e) { return href; }
}

function browseWebdav(params, cb) {
  var base = String((params && params.url) || "").replace(/\/$/, "");
  if (!base) {
    cb(new Error("Missing WebDAV url"));
    return;
  }
  var rel = String((params && params.path) || "").replace(/^\/+/, "").replace(/\.\./g, "");
  var href = rel ? (base + "/" + rel) : (base + "/");
  var headers = {
    Depth: "1",
    "Content-Type": "application/xml"
  };
  if (params && params.username) {
    headers.Authorization = "Basic " + Buffer.from(String(params.username) + ":" + String(params.password || "")).toString("base64");
  }
  var body = "<?xml version=\"1.0\"?><d:propfind xmlns:d=\"DAV:\"><d:prop><d:displayname/><d:resourcetype/><d:getcontentlength/><d:getcontenttype/></d:prop></d:propfind>";
  headers["Content-Length"] = Buffer.byteLength(body);
  requestHttp({ href: href, method: "PROPFIND", headers: headers }, body, 10000, function (err, status, xml) {
    if (err) {
      cb(err);
      return;
    }
    if (status !== 207 && (status < 200 || status >= 300)) {
      cb(new Error("WebDAV HTTP " + status));
      return;
    }
    var blocks = String(xml || "").split(/<d:response[\s>]/i).slice(1);
    if (blocks.length < 2) blocks = String(xml || "").split(/<response[\s>]/i).slice(1);
    var items = [];
    var basePath = "";
    try { basePath = url.parse(base).pathname.replace(/\/$/, ""); } catch (e) { basePath = ""; }
    blocks.forEach(function (block) {
      var itemHref = decodeHref(xmlTag(block, "d:href") || xmlTag(block, "href"));
      if (!itemHref) return;
      var hrefPath = itemHref;
      try { hrefPath = url.parse(resolveUrl(base + "/", itemHref)).pathname; } catch (e2) {}
      var relPath = hrefPath.replace(basePath, "").replace(/^\/+/, "").replace(/\/$/, "");
      if (!relPath || relPath === rel.replace(/\/$/, "")) return;
      var isDir = /<d:collection[\s\/>]/i.test(block) || /collection/i.test(xmlTag(block, "d:resourcetype") || xmlTag(block, "resourcetype"));
      var name = xmlTag(block, "d:displayname") || xmlTag(block, "displayname") || relPath.split("/").pop();
      var mime = xmlTag(block, "d:getcontenttype") || xmlTag(block, "getcontenttype") || "";
      var fileUrl = base + "/" + relPath;
      if (isDir) {
        items.push({ type: "folder", title: name, objectId: relPath, path: relPath, url: fileUrl, mime: "" });
      } else {
        var kind = "video";
        if (mime.indexOf("audio/") === 0) kind = "audio";
        else if (mime.indexOf("image/") === 0) kind = "image";
        items.push({
          type: kind,
          title: name,
          objectId: relPath,
          path: relPath,
          url: fileUrl,
          mime: mime,
          size: Number(xmlTag(block, "d:getcontentlength") || xmlTag(block, "getcontentlength") || 0)
        });
      }
    });
    cb(null, { url: base, path: rel, items: items });
  });
}

service.register("ping", function (message) {
  message.respond({
    returnValue: true,
    ok: true,
    mode: "tv-service",
    version: VERSION,
    nodeVersion: process.version
  });
});

service.register("discover", function (message) {
  discoverServers(message.payload || {}, function (err, servers) {
    if (err) {
      message.respond({ returnValue: false, ok: false, errorText: String(err.message || err), servers: [] });
      return;
    }
    message.respond({
      returnValue: true,
      ok: true,
      mode: "tv-service",
      count: servers.length,
      servers: servers
    });
  });
});

service.register("browseDlna", function (message) {
  browseDlna(message.payload || {}, function (err, data) {
    if (err) {
      message.respond({ returnValue: false, ok: false, errorText: String(err.message || err), items: [] });
      return;
    }
    data.returnValue = true;
    data.ok = true;
    message.respond(data);
  });
});

service.register("browseWebdav", function (message) {
  browseWebdav(message.payload || {}, function (err, data) {
    if (err) {
      message.respond({ returnValue: false, ok: false, errorText: String(err.message || err), items: [] });
      return;
    }
    data.returnValue = true;
    data.ok = true;
    message.respond(data);
  });
});
