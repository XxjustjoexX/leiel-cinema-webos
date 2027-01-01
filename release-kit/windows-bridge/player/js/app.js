(function () {
  "use strict";

  var DEFAULT_PC_IP = "";
  var DEMO_VIDEO_URLS = [
    "https://test-videos.co.uk/vids/bigbuckbunny/mp4/h264/1080/Big_Buck_Bunny_1080_10s_5MB.mp4",
    "https://archive.org/download/BigBuckBunny_124/Content/big_buck_bunny_720p_surround.mp4",
    "https://test-videos.co.uk/vids/bigbuckbunny/mp4/h264/1080/Big_Buck_Bunny_1080_10s_1MB.mp4"
  ];
  var DEMO_VIDEO_URL = DEMO_VIDEO_URLS[0];
  var VIDEO = document.getElementById("video");
  var I18N = window.LeielI18n;
  function t(key, vars) { return I18N.t(key, vars); }
  var state = {
    source: null,
    sourceId: "",
    dlnaServer: "",
    dlnaControlUrl: "",
    dlnaServers: [],
    standalone: false,
    bridgeOnline: false,
    path: "",
    objectId: "0",
    query: "",
    stack: [],
    items: [],
    page: 0,
    pageSize: 9,
    focusables: [],
    focusIndex: 0,
    playing: null,
    osdTimer: null,
    osdVisible: true,
    aspect: "contain",
    usingCompat: false,
    resumeAsked: false,
    streamOffset: 0,
    remuxMode: false,
    tracks: null,
    selectedAudio: null,
    selectedSub: "off",
    audioMode: "native",
    mediaDuration: 0,
    frameMode: "menu",
    subPollTimer: null,
    subPollToken: 0,
    subBlobUrl: null,
    panel: { width: 0, height: 0, ready: false },
    lastCardKey: ""
  };

  function $(id) { return document.getElementById(id); }
  function pad(n) { return (n < 10 ? "0" : "") + n; }
  function fmtTime(sec) {
    sec = Math.max(0, Math.floor(sec || 0));
    var h = Math.floor(sec / 3600);
    var m = Math.floor((sec % 3600) / 60);
    var s = sec % 60;
    return pad(h) + ":" + pad(m) + ":" + pad(s);
  }
  function parseMaybeJson(value) {
    if (!value) return null;
    if (typeof value === "object") return value;
    try { return JSON.parse(value); } catch (e) { return null; }
  }
  function classForSize(width, height) {
    var w = Number(width) || 0;
    var h = Number(height) || 0;
    var longSide = Math.max(w, h);
    var shortSide = Math.min(w, h);
    if (longSide >= 7680 || shortSide >= 4320) return t("res8k");
    if (longSide >= 3840 || shortSide >= 2160) return t("res4k");
    if (longSide >= 1920 || shortSide >= 1080) return t("resFhd");
    if (longSide >= 1280 || shortSide >= 720) return t("resHd");
    if (w && h) return t("resSd");
    return "";
  }
  function formatResolution(width, height) {
    var w = Number(width) || 0;
    var h = Number(height) || 0;
    if (!w || !h) return t("displayUnknown");
    var klass = classForSize(w, h);
    return w + "×" + h + (klass ? " · " + klass : "");
  }
  function panelLabel() {
    if (!state.panel.ready) return t("settingsDisplayPending");
    if (!state.panel.width || !state.panel.height) {
      return t("settingsDisplay", { label: t("displayUnknown") });
    }
    var klass = classForSize(state.panel.width, state.panel.height);
    var label = (klass ? klass + " " : "") + "(" + state.panel.width + "×" + state.panel.height + ")";
    return t("settingsDisplay", { label: label });
  }
  function applyPanelSize(width, height, uhd, uhd8k) {
    var w = Number(width) || 0;
    var h = Number(height) || 0;
    if (uhd8k) {
      w = Math.max(w, 7680);
      h = Math.max(h, 4320);
    } else if (uhd) {
      w = Math.max(w, 3840);
      h = Math.max(h, 2160);
    }
    if (w && h) {
      state.panel.width = w;
      state.panel.height = h;
    }
    state.panel.ready = true;
    paintPanelInfo();
  }
  function paintPanelInfo() {
    if ($("settingsDisplay")) $("settingsDisplay").textContent = panelLabel();
  }
  function lunaRequest(uri, method, parameters, ok, fail) {
    if (!(window.webOS && webOS.service && webOS.service.request)) {
      fail();
      return;
    }
    webOS.service.request(uri, {
      method: method,
      parameters: parameters || {},
      onSuccess: function (res) { ok(res || {}); },
      onFailure: function (err) { fail(err || {}); }
    });
  }
  function hasTvService() {
    return !!(window.webOS && webOS.service && webOS.service.request && (window.PalmSystem || window.webOSSystem));
  }
  function tvServiceRequest(method, parameters, ok, fail) {
    if (!hasTvService()) {
      fail({ errorText: "no-tv-service" });
      return;
    }
    webOS.service.request("luna://com.levente.leielplayer.service", {
      method: method,
      parameters: parameters || {},
      onSuccess: function (res) {
        if (res && res.returnValue === false) fail(res);
        else ok(res || {});
      },
      onFailure: function (err) { fail(err || {}); }
    });
  }
  function standaloneStatus() {
    return t("standaloneMode");
  }
  function readNativeDeviceInfo() {
    var sys = parseMaybeJson(window.webOSSystem && (webOSSystem.deviceInfo || webOSSystem.deviceInfoJson));
    var palm = parseMaybeJson(window.PalmSystem && PalmSystem.deviceInfo);
    return sys || palm || {};
  }
  function detectPanelResolution() {
    try {
      detectPanelResolutionUnsafe();
    } catch (e) {
      try { applyPanelSize(window.innerWidth || 1920, window.innerHeight || 1080, false, false); } catch (e2) {}
    }
  }
  function detectPanelResolutionUnsafe() {
    var nativeInfo = readNativeDeviceInfo();
    var width = Number(nativeInfo.screenWidth) || 0;
    var height = Number(nativeInfo.screenHeight) || 0;
    var uhd = nativeInfo.uhd === true || nativeInfo.UHD === true || nativeInfo.UHD === "true";
    var uhd8k = nativeInfo.uhd8K === true || nativeInfo.uhd8k === true;
    if (width && height) applyPanelSize(width, height, uhd, uhd8k);

    function finishFromFlags(nextUhd, next8k, panelCode) {
      var code = String(panelCode || "").toUpperCase();
      if (code === "8K") next8k = true;
      if (code === "UD" || code === "UHD" || code === "4K") nextUhd = true;
      applyPanelSize(width || window.screen.width, height || window.screen.height, nextUhd, next8k);
    }

    if (window.webOS && typeof webOS.deviceInfo === "function") {
      webOS.deviceInfo(function (info) {
        info = info || {};
        width = Number(info.screenWidth) || width;
        height = Number(info.screenHeight) || height;
        uhd = uhd || info.uhd === true;
        uhd8k = uhd8k || info.uhd8K === true;
        applyPanelSize(width, height, uhd, uhd8k);
      });
    }

    lunaRequest("luna://com.webos.service.tv.systemproperty", "getSystemInfo", {
      keys: ["UHD", "modelName", "sdkVersion"]
    }, function (res) {
      if (String(res.UHD).toLowerCase() === "true") uhd = true;
      lunaRequest("luna://com.webos.service.config", "getConfigs", {
        configNames: ["tv.hw.panelResolution"]
      }, function (cfg) {
        var configs = (cfg && cfg.configs) || {};
        finishFromFlags(uhd, uhd8k, configs["tv.hw.panelResolution"]);
      }, function () {
        finishFromFlags(uhd, uhd8k, "");
      });
    }, function () {
      lunaRequest("luna://com.webos.service.config", "getConfigs", {
        configNames: ["tv.hw.panelResolution"]
      }, function (cfg) {
        var configs = (cfg && cfg.configs) || {};
        finishFromFlags(uhd, uhd8k, configs["tv.hw.panelResolution"]);
      }, function () {
        if (!state.panel.ready) {
          applyPanelSize(width || window.innerWidth || window.screen.width, height || window.innerHeight || window.screen.height, uhd, uhd8k);
        }
      });
    });

    setTimeout(function () {
      if (!state.panel.ready) {
        applyPanelSize(width || window.innerWidth || 1920, height || window.innerHeight || 1080, uhd, uhd8k);
      }
    }, 1800);
  }
  function paintVideoResolution() {
    var w = VIDEO.videoWidth || 0;
    var h = VIDEO.videoHeight || 0;
    var text = w && h ? formatResolution(w, h) : "";
    ["videoResBadge", "osdResBadge"].forEach(function (id) {
      var el = $(id);
      if (!el) return;
      el.textContent = text;
      el.classList.toggle("hidden", !text);
    });
    if ($("videoResBadge")) {
      $("videoResBadge").classList.toggle("hidden", !text || state.osdVisible);
    }
  }
  function fmtSize(n) {
    n = Number(n || 0);
    if (n > 1e9) return (n / 1e9).toFixed(2) + " GB";
    if (n > 1e6) return (n / 1e6).toFixed(1) + " MB";
    if (n > 1e3) return Math.round(n / 1e3) + " KB";
    return n + " B";
  }
  function normalizeBridgeHost(value) {
    var raw = String(value || "").trim();
    if (!raw) return "";
    raw = raw.replace(/^[a-z][a-z0-9+.-]*:\/\//i, "");
    raw = raw.split("/")[0];
    raw = raw.replace(/:\d+$/, "");
    raw = raw.replace(/^\[|\]$/g, "");
    return raw.trim();
  }
  function savedBridgeIp() {
    return normalizeBridgeHost(localStorage.getItem("leiel.bridgeIp") || DEFAULT_PC_IP || "");
  }
  function bridgeBase() {
    var ip = savedBridgeIp();
    return ip ? "http://" + ip + ":8787" : "";
  }
  function currentIpInput() {
    if ($("setupModal") && !$("setupModal").classList.contains("hidden")) return $("setupIpInput");
    if ($("settingsModal") && !$("settingsModal").classList.contains("hidden")) return $("bridgeIpInput");
    return null;
  }
  function openVirtualKeyboard(input) {
    if (!input) return;
    try { input.focus(); } catch (e) {}
    try { input.click(); } catch (e2) {}
    try {
      if (window.webOS && webOS.keyboard && typeof webOS.keyboard.show === "function") webOS.keyboard.show();
    } catch (e3) {}
  }
  function insertIpChar(ch) {
    var input = currentIpInput();
    if (!input) return;
    var max = Number(input.getAttribute("maxlength") || 64);
    if ((input.value || "").length >= max) return;
    input.value = String(input.value || "") + ch;
  }
  function backspaceIpInput(input) {
    if (!input) return false;
    var value = String(input.value || "");
    if (!value) return false;
    input.value = value.slice(0, -1);
    return true;
  }
  function clearIpInput() {
    var input = currentIpInput();
    if (input) input.value = "";
  }
  function digitFromEvent(ev, code) {
    if (code >= 48 && code <= 57) return String(code - 48);
    if (code >= 96 && code <= 105) return String(code - 96);
    if (ev && ev.key && /^[0-9]$/.test(ev.key)) return ev.key;
    return "";
  }
  function isDotKey(ev, code) {
    return code === 190 || code === 110 || (ev && (ev.key === "." || ev.key === "Decimal"));
  }
  function buildIpPads() {
    var keys = ["1", "2", "3", "4", "5", "6", "7", "8", "9", "0", ".", "back", "clear"];
    Array.prototype.forEach.call(document.querySelectorAll(".ip-pad"), function (pad) {
      pad.innerHTML = "";
      keys.forEach(function (key) {
        var btn = document.createElement("button");
        btn.type = "button";
        btn.className = "osd-btn focusable";
        btn.setAttribute("data-ip-key", key);
        btn.textContent = key === "back" ? t("ipPadBack") : (key === "clear" ? t("ipPadClear") : key);
        btn.addEventListener("click", function () {
          var target = $(pad.getAttribute("data-ip-target"));
          if (key === "back") backspaceIpInput(target);
          else if (key === "clear") { if (target) target.value = ""; }
          else if (target) {
            var max = Number(target.getAttribute("maxlength") || 64);
            if ((target.value || "").length < max) target.value = String(target.value || "") + key;
          }
        });
        pad.appendChild(btn);
      });
    });
  }
  function fillManual() {
    if (!$("manualBody")) return;
    $("manualTitle").textContent = t("manualTitle");
    $("manualHint").textContent = t("manualHint");
    $("btnManualClose").textContent = t("close");
    $("manualBody").innerHTML =
      "<h3>" + t("manualQuickTitle") + "</h3><p>" + t("manualQuickBody") + "</p>" +
      "<h3>" + t("manualOwnTitle") + "</h3><p>" + t("manualOwnIntro") + "</p><ol>" +
      "<li>" + t("manualStep1") + "</li><li>" + t("manualStep2") + "</li><li>" + t("manualStep3") + "</li></ol>" +
      "<h3>" + t("manualRemoteTitle") + "</h3><p>" + t("manualRemoteBody") + "</p>" +
      "<h3>" + t("manualHelpTitle") + "</h3><p>" + t("manualHelpBody") + "</p>";
  }
  function openManual() {
    fillManual();
    $("manualModal").classList.remove("hidden");
    $("manualBody").scrollTop = 0;
    collectFocus("manual");
  }
  function isEditableTarget(el) {
    if (!el) return false;
    var tag = String(el.tagName || "").toLowerCase();
    if (tag === "textarea") return true;
    if (tag === "input") {
      var type = String(el.type || "text").toLowerCase();
      return type === "text" || type === "search" || type === "password" || type === "url" || type === "number" || type === "";
    }
    return !!el.isContentEditable;
  }
  function setScanStatus(text) {
    if ($("setupStatus") && !$("setupModal").classList.contains("hidden")) $("setupStatus").textContent = text;
    if ($("settingsScanStatus") && !$("settingsModal").classList.contains("hidden")) $("settingsScanStatus").textContent = text;
    if ($("scanStatus") && !$("sourcesModal").classList.contains("hidden")) $("scanStatus").textContent = text;
    setStatus(text);
  }
  function setStatus(text) { $("statusLine").textContent = text; }
  function setSourceBadge() {
    var label = t("sourceNone");
    if (state.source === "dlna") label = t("sourceDlna");
    if (state.source === "bridge") label = t("sourceBridge");
    if (state.source === "demo") label = t("sourceDemo");
    $("sourceBadge").textContent = label;
    $("btnDlna").classList.toggle("active", state.source === "dlna");
    $("btnBridge").classList.toggle("active", state.source === "bridge");
  }
  function tickClock() {
    var d = new Date();
    $("clock").textContent = pad(d.getHours()) + ":" + pad(d.getMinutes());
  }
  function mediaKey(item) {
    return (state.source || "") + "|" + (item.path || item.url || item.id || item.title || "");
  }
  function realTime() {
    return (state.streamOffset || 0) + (VIDEO.currentTime || 0);
  }
  function realDuration() {
    if (state.mediaDuration) return state.mediaDuration;
    if (VIDEO.duration && isFinite(VIDEO.duration)) return state.streamOffset + VIDEO.duration;
    return 0;
  }

  function prettyTitle(name) {
    var raw = String(name || "").replace(/\.[^.]+$/, "");
    var year = (raw.match(/(?:^|[.\s_(])((?:19|20)\d{2})(?:$|[.\s_)])/) || [])[1];
    var cut = raw.search(/\b(2160p|1080p|720p|480p|WEB[- ]?DL|BluRay|WEBRip|HDR|DV)\b/i);
    var base = cut > 2 ? raw.slice(0, cut) : raw;
    base = base.replace(/[._]+/g, " ").replace(/\s+/g, " ").trim();
    if (year && base.indexOf(year) < 0) base += " (" + year + ")";
    return base || raw;
  }
  function badgesFor(item) {
    var name = String(item.name || item.title || "");
    var badges = [];
    if (/2160p|4K|UHD/i.test(name)) badges.push("4K");
    else if (/1080p/i.test(name)) badges.push("1080p");
    else if (/720p/i.test(name)) badges.push("720p");
    if (/HUN|HU\b|Magyar/i.test(name)) badges.push("HUN");
    if (/ENG|EN\b|English/i.test(name)) badges.push("ENG");
    if (/DUAL/i.test(name) && badges.indexOf("HUN") < 0) badges.push("DUAL");
    if (item.subtitles && item.subtitles.length) badges.push(t("subBadge"));
    return badges;
  }

  function filteredItems() {
    var q = String(state.query || "").trim().toLowerCase();
    if (!q) return state.items;
    return state.items.filter(function (item) {
      return String(item.title || item.name || "").toLowerCase().indexOf(q) >= 0;
    });
  }
  function visibleCards() {
    var start = state.page * state.pageSize;
    return filteredItems().slice(start, start + state.pageSize);
  }

  function renderGrid() {
    var grid = $("grid");
    grid.innerHTML = "";
    var cards = visibleCards();
    var total = filteredItems().length;
    $("itemCount").textContent = total
      ? (state.page * state.pageSize + 1) + "–" + Math.min(total, (state.page + 1) * state.pageSize) + " / " + total
      : "";
    cards.forEach(function (item) {
      var btn = document.createElement("button");
      var isFolder = item.type === "dir" || item.type === "folder" || item.type === "server";
      btn.className = "card focusable" + (item.type === "video" || item.type === "audio" ? " video" : "");
      var kind = isFolder ? t("folder") : (item.type === "image" ? t("photo") : (item.type === "audio" ? t("audioItem") : t("movie")));
      var title = isFolder ? (item.title || item.name) : prettyTitle(item.title || item.name);
      var meta = isFolder
        ? ((item.childCount ? item.childCount + " " + t("items") : t("openFolder")))
        : (fmtSize(item.size) + resumeLabel(item));
      btn.innerHTML = '<div class="kind"></div><div class="name"></div><div class="file"></div><div class="badges"></div><div class="meta"></div>';
      btn.querySelector(".kind").textContent = kind;
      btn.querySelector(".name").textContent = title;
      btn.querySelector(".file").textContent = item.name || item.title || "";
      btn.querySelector(".meta").textContent = meta;
      if (item.type === "video") {
        badgesFor(item).forEach(function (b) {
          var pill = document.createElement("span");
          pill.className = "pill";
          pill.textContent = b;
          btn.querySelector(".badges").appendChild(pill);
        });
      }
      btn.setAttribute("data-key", mediaKey(item));
      btn.addEventListener("click", function () { activateItem(item); });
      grid.appendChild(btn);
    });
    collectFocus("browse");
    restoreLastCardFocus();
  }

  function restoreLastCardFocus() {
    if (!state.lastCardKey || !$("playerScreen").classList.contains("hidden")) return;
    var cards = Array.prototype.slice.call($("grid").querySelectorAll(".card"));
    for (var i = 0; i < cards.length; i++) {
      if (cards[i].getAttribute("data-key") === state.lastCardKey) {
        var idx = state.focusables.indexOf(cards[i]);
        if (idx >= 0) {
          state.focusIndex = idx;
          paintFocus();
        }
        return;
      }
    }
  }

  function hideBrowseChrome() {
    $("app").classList.add("hidden");
    ["settingsModal", "sourcesModal", "aboutModal", "manualModal", "exitModal", "trackModal", "setupModal"].forEach(function (id) {
      if ($(id)) $(id).classList.add("hidden");
    });
    document.body.classList.add("playing");
  }

  function showBrowseChrome() {
    $("app").classList.remove("hidden");
    document.body.classList.remove("playing");
  }

  function resumeLabel(item) {
    var pos = Number(localStorage.getItem("leiel.pos." + mediaKey(item)) || 0);
    return pos > 20 ? " · " + t("resume") + " " + fmtTime(pos) : "";
  }

  function collectFocus(mode) {
    var nodes;
    if (mode === "player") {
      nodes = Array.prototype.slice.call(document.querySelectorAll("#playerScreen .osd .focusable, #errorBox .focusable"));
      if (!$("errorBox").classList.contains("hidden")) {
        nodes = Array.prototype.slice.call($("errorBox").querySelectorAll(".focusable"));
      } else {
        nodes = Array.prototype.slice.call(document.querySelectorAll("#osd .focusable"));
      }
    } else if (mode === "settings") {
      nodes = Array.prototype.slice.call($("settingsModal").querySelectorAll(".focusable"));
    } else if (mode === "sources") {
      nodes = Array.prototype.slice.call($("sourcesModal").querySelectorAll(".focusable"));
    } else if (mode === "setup") {
      nodes = Array.prototype.slice.call($("setupModal").querySelectorAll(".focusable"));
    } else if (mode === "about") {
      nodes = Array.prototype.slice.call($("aboutModal").querySelectorAll(".focusable"));
    } else if (mode === "manual") {
      nodes = Array.prototype.slice.call($("manualModal").querySelectorAll(".focusable"));
    } else if (mode === "tracks") {
      nodes = Array.prototype.slice.call($("trackList").querySelectorAll(".focusable"));
    } else if (mode === "exit") {
      nodes = Array.prototype.slice.call($("exitModal").querySelectorAll(".focusable"));
    } else {
      nodes = Array.prototype.slice.call(document.querySelectorAll(".topbar .focusable, .sidebar .focusable, #grid .focusable"));
    }
    state.focusables = nodes.filter(function (el) { return !el.classList.contains("hidden"); });
    if (state.focusIndex >= state.focusables.length) state.focusIndex = 0;
    paintFocus();
  }

  function paintFocus() {
    Array.prototype.forEach.call(document.querySelectorAll(".focused"), function (el) { el.classList.remove("focused"); });
    var el = state.focusables[state.focusIndex];
    if (el) {
      el.classList.add("focused");
      if (el.focus) try { el.focus(); } catch (e) {}
      if (el.scrollIntoView) try { el.scrollIntoView({ block: "nearest" }); } catch (e2) {}
    }
  }

  function moveFocus(dx, dy) {
    if (!state.focusables.length) return;
    if (!$("trackModal").classList.contains("hidden")) {
      var tIdx = state.focusIndex + (dy || dx);
      if (tIdx < 0) tIdx = 0;
      if (tIdx >= state.focusables.length) tIdx = state.focusables.length - 1;
      state.focusIndex = tIdx;
      paintFocus();
      return;
    }
    if ($("playerScreen").classList.contains("hidden") === false && $("osd").classList.contains("dim")) {
      showOsd();
      return;
    }
    var cols = 3;
    var current = state.focusables[state.focusIndex];
    var inGrid = current && current.classList.contains("card");
    if (inGrid && (dx || dy)) {
      var cards = Array.prototype.slice.call($("grid").querySelectorAll(".card"));
      var i = cards.indexOf(current);
      var next = i + dx + dy * cols;
      if (dy < 0 && i < cols) {
        state.focusIndex = Math.max(0, state.focusables.indexOf($("btnDlna")));
        paintFocus();
        return;
      }
      if (dx < 0 && i % cols === 0) {
        state.focusIndex = Math.max(0, state.focusables.indexOf(state.source === "bridge" ? $("btnBridge") : $("btnDlna")));
        paintFocus();
        return;
      }
      if (next >= 0 && next < cards.length) {
        state.focusIndex = state.focusables.indexOf(cards[next]);
        paintFocus();
        return;
      }
      if (dy > 0 && (state.page + 1) * state.pageSize < state.items.length) {
        state.page += 1;
        renderGrid();
        return;
      }
      if (dy < 0 && state.page > 0) {
        state.page -= 1;
        renderGrid();
        state.focusIndex = state.focusables.indexOf($("grid").querySelector(".card:last-child")) || 0;
        paintFocus();
        return;
      }
    }
    var idx = state.focusIndex + (dx || dy);
    if (idx < 0) idx = 0;
    if (idx >= state.focusables.length) idx = state.focusables.length - 1;
    state.focusIndex = idx;
    paintFocus();
  }

  function activateFocused() {
    var el = state.focusables[state.focusIndex];
    if (!el) return;
    if (el.id === "bridgeIpInput" || el.id === "setupIpInput") {
      openVirtualKeyboard(el);
      return;
    }
    if (el.id === "searchInput") {
      openVirtualKeyboard(el);
      return;
    }
    el.click();
  }

  function xhrJson(url, ok, fail) {
    var x = new XMLHttpRequest();
    x.open("GET", url, true);
    x.timeout = 20000;
    x.onreadystatechange = function () {
      if (x.readyState !== 4) return;
      if (x.status >= 200 && x.status < 300) {
        try { ok(JSON.parse(x.responseText)); } catch (e) { fail(t("invalidJson")); }
      } else fail(t("http", { status: x.status }));
    };
    x.ontimeout = function () { fail(t("timeout")); };
    x.onerror = function () { fail(t("network")); };
    x.send();
  }

  function soapBrowse(objectId, ok, fail) {
    var body = '<?xml version="1.0" encoding="utf-8"?>' +
      '<s:Envelope xmlns:s="http://schemas.xmlsoap.org/soap/envelope/" s:encodingStyle="http://schemas.xmlsoap.org/soap/encoding/">' +
      "<s:Body><u:Browse xmlns:u=\"urn:schemas-upnp-org:service:ContentDirectory:1\">" +
      "<ObjectID>" + objectId + "</ObjectID><BrowseFlag>BrowseDirectChildren</BrowseFlag>" +
      "<Filter>*</Filter><StartingIndex>0</StartingIndex><RequestedCount>200</RequestedCount><SortCriteria></SortCriteria>" +
      "</u:Browse></s:Body></s:Envelope>";
    var x = new XMLHttpRequest();
    x.open("POST", bridgeBase() + "/api/dlna", true);
    x.setRequestHeader("Content-Type", 'text/xml; charset="utf-8"');
    x.setRequestHeader("SOAPAction", '"urn:schemas-upnp-org:service:ContentDirectory:1#Browse"');
    x.timeout = 12000;
    x.onreadystatechange = function () {
      if (x.readyState !== 4) return;
      if (x.status >= 200 && x.status < 300) ok(parseSoap(x.responseText, objectId));
      else fail("SOAP HTTP " + x.status);
    };
    x.ontimeout = function () { fail("Twonky időtúllépés"); };
    x.onerror = function () { fail("A TV nem éri el közvetlenül a Twonky SOAP-ot (CORS)."); };
    x.send(body);
  }

  function parseSoap(xml, objectId) {
    var result = "";
    var m = /<Result>([\s\S]*?)<\/Result>/i.exec(xml);
    if (m) result = m[1].replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&amp;/g, "&");
    var items = [];
    var cre = /<container\b([^>]*)>([\s\S]*?)<\/container>/gi;
    var ire = /<item\b([^>]*)>([\s\S]*?)<\/item>/gi;
    var match;
    while ((match = cre.exec(result))) {
      items.push({ type: "dir", id: attr(match[1], "id"), title: tag(match[2], "dc:title"), childCount: Number(attr(match[1], "childCount") || 0) });
    }
    while ((match = ire.exec(result))) {
      var res = /<res\b([^>]*)>([\s\S]*?)<\/res>/i.exec(match[2]);
      items.push({
        type: "video",
        id: attr(match[1], "id"),
        title: tag(match[2], "dc:title"),
        name: tag(match[2], "dc:title"),
        url: res ? res[2].trim() : "",
        size: res ? Number(attr(res[1], "size") || 0) : 0
      });
    }
    return { objectId: objectId, items: items };
  }
  function attr(attrs, name) {
    var m = new RegExp(name + '="([^"]*)"', "i").exec(attrs || "");
    return m ? m[1] : "";
  }
  function tag(xml, name) {
    var m = new RegExp("<" + name + "[^>]*>([\\s\\S]*?)</" + name + ">", "i").exec(xml || "");
    return m ? m[1] : "";
  }

  function sourceQuery() {
    return state.sourceId ? "&source=" + encodeURIComponent(state.sourceId) : "";
  }

  function loadBridge(path) {
    setStatus(t("browseBridge"));
    if (!bridgeBase()) { setStatus(t("setupNeedIp")); openSetup(); return; }
    xhrJson(bridgeBase() + "/api/browse?path=" + encodeURIComponent(path || "") + sourceQuery(), function (data) {
      state.path = data.path || "";
      state.items = data.items || [];
      state.page = 0;
      $("crumb").textContent = (state.sourceId || "SMB") + (state.path ? " / " + state.path : "");
      setStatus(state.items.length ? t("pickItem") : t("emptyFolder"));
      renderGrid();
    }, function (err) {
      setStatus(t("bridgeDown", { err: err }));
      state.items = [];
      renderGrid();
    });
  }

  function normalizeDlnaItems(items) {
    return (items || []).map(function (item) {
      var copy = {};
      Object.keys(item).forEach(function (key) { copy[key] = item[key]; });
      if (copy.type === "folder") copy.type = "dir";
      if (!copy.id) copy.id = copy.objectId || "";
      if (!copy.objectId) copy.objectId = copy.id || "";
      if (!copy.name) copy.name = copy.title || "";
      return copy;
    });
  }

  function loadDlna(objectId) {
    setStatus(t("browseDlna"));
    if (hasTvService() && state.dlnaControlUrl) {
      tvServiceRequest("browseDlna", {
        controlURL: state.dlnaControlUrl,
        serverId: state.dlnaServer,
        objectId: objectId || "0"
      }, function (data) {
        applyDlna(data, t("dlnaHowDirect"));
      }, function (err) {
        if (bridgeBase()) {
          loadDlnaViaBridge(objectId);
          return;
        }
        setStatus(t("dlnaFail", { err: (err && (err.errorText || err.errorCode)) || t("network") }));
        state.items = [];
        renderGrid();
      });
      return;
    }
    loadDlnaViaBridge(objectId);
  }

  function loadDlnaViaBridge(objectId) {
    if (!bridgeBase()) {
      setStatus(t("standaloneNeedServer"));
      discoverStandalone(true);
      return;
    }
    var url = bridgeBase() + "/api/dlna?objectId=" + encodeURIComponent(objectId);
    if (state.dlnaServer) url += "&server=" + encodeURIComponent(state.dlnaServer);
    xhrJson(url, function (data) {
      applyDlna(data, t("dlnaHowBridge"));
    }, function (err) {
      setStatus(t("dlnaFail", { err: err }));
      state.items = [];
      renderGrid();
    });
  }

  function applyDlna(data, how) {
    state.objectId = data.objectId || "0";
    state.items = normalizeDlnaItems(data.items || []);
    state.page = 0;
    $("crumb").textContent = "DLNA / " + (state.stack.length ? state.stack[state.stack.length - 1].title : t("root"));
    setStatus(t("dlnaList", { how: how }) + " · " + standaloneStatus());
    renderGrid();
  }

  function showDlnaServers(servers) {
    state.source = "dlna";
    state.dlnaServers = servers || [];
    state.stack = [];
    state.items = (servers || []).map(function (server) {
      return {
        type: "server",
        id: server.id,
        title: server.friendlyName || server.location,
        name: server.friendlyName || server.location,
        controlURL: server.controlURL || server.controlUrl,
        location: server.location
      };
    });
    state.page = 0;
    setSourceBadge();
    $("crumb").textContent = t("scanDlna");
    setStatus((servers && servers.length) ? (t("standaloneFound", { count: servers.length }) + " · " + standaloneStatus()) : t("standaloneNone"));
    renderGrid();
  }

  function openDlnaServer(server) {
    state.source = "dlna";
    state.dlnaServer = server.id || "";
    state.dlnaControlUrl = server.controlURL || server.controlUrl || "";
    state.stack = [];
    state.objectId = "0";
    setSourceBadge();
    loadDlna("0");
  }

  function discoverStandalone(openList) {
    setStatus(t("standaloneScanning"));
    if ($("scanStatus")) $("scanStatus").textContent = t("standaloneScanning");
    if ($("setupStatus")) $("setupStatus").textContent = t("standaloneScanning");
    tvServiceRequest("discover", {}, function (data) {
      var servers = data.servers || [];
      servers = (servers || []).filter(function (server) { return !!(server.controlURL || server.controlUrl); });
      state.dlnaServers = servers;
      state.standalone = true;
      if (openList !== false) showDlnaServers(servers);
      probeOptionalBridge();
    }, function () {
      state.standalone = false;
      if (bridgeBase()) openSourcesViaBridge();
      else if (openList !== false) {
        setStatus(t("standaloneServiceMiss"));
        if (!savedBridgeIp()) openSetup();
      }
    });
  }

  function probeOptionalBridge() {
    var base = bridgeBase();
    if (!base) {
      state.bridgeOnline = false;
      return;
    }
    xhrJson(base + "/api/health", function (data) {
      state.bridgeOnline = !!(data && data.ok);
    }, function () {
      state.bridgeOnline = false;
    });
  }

  function openSource(kind) {
    state.source = kind;
    state.stack = [];
    state.path = "";
    state.objectId = "0";
    setSourceBadge();
    if (kind === "bridge") loadBridge("");
    else if (state.dlnaControlUrl) loadDlna("0");
    else discoverStandalone(true);
  }

  function activateItem(item) {
    if (item.type === "server") {
      openDlnaServer(item);
      return;
    }
    if (item.type === "dir" || item.type === "folder") {
      if (state.source === "bridge") {
        state.stack.push({ path: state.path, title: state.path || "public" });
        loadBridge(item.path);
      } else {
        state.stack.push({ objectId: state.objectId, title: item.title });
        loadDlna(item.id || item.objectId);
      }
      return;
    }
    playItem(item, false, null);
  }

  function savedAudio(item) {
    var v = localStorage.getItem("leiel.audio." + mediaKey(item));
    return v === null || v === "" ? null : Number(v);
  }

  function playItem(item, compat, startAt) {
    state.playing = item;
    state.usingCompat = !!compat;
    state.resumeAsked = startAt !== null && startAt !== undefined;
    state.lastCardKey = mediaKey(item);
    hideBrowseChrome();
    $("playerScreen").classList.remove("hidden");
    $("errorBox").classList.add("hidden");
    applyFrameMode();
    $("nowPlaying").textContent = prettyTitle(item.title || item.name);
    $("playerScreen").classList.toggle("cover", state.aspect === "cover");
    $("videoResBadge").classList.add("hidden");
    $("osdResBadge").classList.add("hidden");

    var resume = startAt;
    if (resume === null || resume === undefined) {
      resume = Number(localStorage.getItem("leiel.pos." + mediaKey(item)) || 0);
    }

    var audio = savedAudio(item);
    state.selectedAudio = audio;
    state.selectedSub = "off";
    state.audioMode = "native";
    hideSubPrep();
    startPlayback(resume || 0, compat, audio);
    setTimeout(function () {
      if (state.playing === item && state.source === "bridge" && item.path) loadTracks(item);
    }, 0);
    showOsd();
    collectFocus("player");
    $("btnPlay").textContent = "Szünet";
  }

  function startPlayback(startAt, compat, audioIndex) {
    var item = state.playing;
    var src = "";
    var defaultAudio = state.tracks && state.tracks.defaultAudioIndex;
    var wantAltAudio = state.source === "bridge" && audioIndex !== null && defaultAudio !== null && Number(audioIndex) !== Number(defaultAudio);
    var useRemux = wantAltAudio && state.audioMode === "remux";
    state.remuxMode = !!compat || useRemux;
    state.streamOffset = state.remuxMode ? (startAt || 0) : 0;

    var rel = item.path == null ? "" : String(item.path);
    if (item.url && (state.source !== "bridge" || !rel)) {
      src = item.url;
    } else if (state.source === "bridge" || rel) {
      if (!rel) {
        showPlayerError(t("playMissingPath"));
        return;
      }
      if (compat) {
        src = bridgeBase() + "/api/transcode?path=" + encodeURIComponent(rel) + sourceQuery();
      } else if (useRemux) {
        src = bridgeBase() + "/api/stream?path=" + encodeURIComponent(rel) + sourceQuery() +
          "&audio=" + encodeURIComponent(audioIndex) +
          "&start=" + encodeURIComponent(Math.floor(startAt || 0));
      } else {
        src = bridgeBase() + "/api/stream?path=" + encodeURIComponent(rel) + sourceQuery();
      }
    } else {
      src = item.url || "";
    }
    if (!src || src.indexOf("path=undefined") >= 0) {
      showPlayerError(t("playMissingPath"));
      return;
    }
    var photo = $("photoView");
    if (item.type === "image") {
      VIDEO.pause();
      VIDEO.removeAttribute("src");
      VIDEO.classList.add("hidden");
      if (photo) {
        photo.classList.remove("hidden");
        photo.src = src;
      }
      showOsd();
      return;
    }
    if (photo) {
      photo.classList.add("hidden");
      photo.removeAttribute("src");
    }
    VIDEO.classList.remove("hidden");
    VIDEO.src = src;
    VIDEO.load();
    var playPromise = VIDEO.play();
    if (playPromise && playPromise.catch) {
      playPromise.catch(function () {
      if (tryNextDemoUrl()) return;
      reportPlaybackError(t("playFail"));
    });
    }
    if (!state.remuxMode && startAt > 20) {
      state.pendingSeek = startAt;
    } else {
      state.pendingSeek = 0;
    }
    applySelectedSubtitle();
    if (!state.remuxMode) applyNativeAudio(audioIndex);
  }

  function nativeAudioList() {
    try {
      return VIDEO.audioTracks && VIDEO.audioTracks.length ? VIDEO.audioTracks : null;
    } catch (e) {
      return null;
    }
  }
  function nativeAudioReady() {
    var native = nativeAudioList();
    var probeCount = state.tracks && state.tracks.audioTracks ? state.tracks.audioTracks.length : 0;
    if (!native || !native.length) return false;
    if (probeCount && native.length < probeCount) return false;
    return native.length > 1 || probeCount <= 1;
  }
  function applyNativeAudio(audioIndex) {
    var native = nativeAudioList();
    if (!native || !state.tracks || audioIndex === null || audioIndex === undefined) return false;
    var probe = state.tracks.audioTracks || [];
    var order = -1;
    for (var i = 0; i < probe.length; i++) {
      if (Number(probe[i].streamIndex) === Number(audioIndex)) order = i;
    }
    if (order < 0 || order >= native.length) return false;
    for (var j = 0; j < native.length; j++) native[j].enabled = j === order;
    return true;
  }

  function loadTracks(item) {
    xhrJson(bridgeBase() + "/api/tracks?path=" + encodeURIComponent(item.path) + sourceQuery(), function (data) {
      state.tracks = data;
      state.mediaDuration = Number(data.duration || 0);
      if (state.selectedAudio === null && data.defaultAudioIndex !== null) {
        state.selectedAudio = data.defaultAudioIndex;
      }
      if (!state.remuxMode) applyNativeAudio(state.selectedAudio);
      updateTrackButtons();
    }, function () {
      state.tracks = null;
    });
  }

  function updateTrackButtons() {
    var audioLabel = t("audioBtn");
    if (state.tracks && state.selectedAudio !== null) {
      var found = (state.tracks.audioTracks || []).filter(function (t) { return Number(t.streamIndex) === Number(state.selectedAudio); })[0];
      if (found) audioLabel = t("audioBtnNamed", { name: found.title });
    }
    $("btnAudio").textContent = audioLabel;
    $("btnSubs").textContent = state.selectedSub === "off" ? t("subsOff") : t("subsBtn");
  }

  function stopSubPoll() {
    state.subPollToken += 1;
    if (state.subPollTimer) {
      clearTimeout(state.subPollTimer);
      state.subPollTimer = null;
    }
  }
  function clearTracks() {
    stopSubPoll();
    Array.prototype.slice.call(VIDEO.querySelectorAll("track")).forEach(function (t) { t.remove(); });
    if (state.subBlobUrl) {
      try { URL.revokeObjectURL(state.subBlobUrl); } catch (e) {}
      state.subBlobUrl = null;
    }
  }
  function addTrack(src, label) {
    Array.prototype.slice.call(VIDEO.querySelectorAll("track")).forEach(function (t) { t.remove(); });
    var track = document.createElement("track");
    track.kind = "subtitles";
    track.label = label || t("subsBtn");
    track.srclang = "hu";
    track.src = src;
    track.default = true;
    VIDEO.appendChild(track);
    setTimeout(function () {
      if (VIDEO.textTracks[0]) VIDEO.textTracks[0].mode = "showing";
    }, 250);
  }
  function showSubPrep() {
    $("subPrep").textContent = t("subPrep");
    $("subPrep").classList.remove("hidden");
  }
  function hideSubPrep() {
    $("subPrep").classList.add("hidden");
  }
  function showSubLoading() { showSubPrep(); }
  function hideSubLoading() { hideSubPrep(); }
  function attachVttText(text, label) {
    if (state.subBlobUrl) {
      try { URL.revokeObjectURL(state.subBlobUrl); } catch (e) {}
    }
    var blob = new Blob([text], { type: "text/vtt" });
    state.subBlobUrl = URL.createObjectURL(blob);
    addTrack(state.subBlobUrl, label);
  }
  function pollEmbeddedSubtitle(url, label, token, wantFull) {
    if (token !== state.subPollToken) return;
    var x = new XMLHttpRequest();
    x.open("GET", url, true);
    x.timeout = 12000;
    x.onreadystatechange = function () {
      if (x.readyState !== 4 || token !== state.subPollToken) return;
      if (x.status === 200) {
        attachVttText(x.responseText, label);
        hideSubPrep();
        return;
      }
      showSubLoading();
      state.subPollTimer = setTimeout(function () {
        pollEmbeddedSubtitle(url, label, token, true);
      }, 3000);
    };
    x.ontimeout = function () {
      if (token !== state.subPollToken) return;
      showSubLoading();
      state.subPollTimer = setTimeout(function () {
        pollEmbeddedSubtitle(url, label, token, true);
      }, 3000);
    };
    x.onerror = function () {
      if (token !== state.subPollToken) return;
      showSubLoading();
      state.subPollTimer = setTimeout(function () {
        pollEmbeddedSubtitle(url, label, token, true);
      }, 3000);
    };
    x.send();
  }

  function applySelectedSubtitle() {
    clearTracks();
    if (state.selectedSub === "off" || !state.playing || state.source !== "bridge") return;
    var sub = state.selectedSub;
    if (!sub) return;
    if (sub.source === "external") {
      addTrack(bridgeBase() + "/api/subtitle?path=" + encodeURIComponent(sub.path) + sourceQuery(), sub.title);
    } else if (sub.isText) {
      showSubLoading();
      var token = state.subPollToken;
      pollEmbeddedSubtitle(
        bridgeBase() + "/api/subtitle?path=" + encodeURIComponent(state.playing.path) + "&stream=" + encodeURIComponent(sub.streamIndex) + sourceQuery(),
        sub.title,
        token,
        false
      );
    }
  }

  function openTrackPanel(kind) {
    if (state.source !== "bridge") {
      showToast(t("tracksBridgeOnly"));
      return;
    }
    if (!state.tracks) {
      showToast(t("tracksLoading"));
      if (state.playing) loadTracks(state.playing);
      return;
    }
    var list = $("trackList");
    list.innerHTML = "";
    if (kind === "audio") {
      $("trackTitle").textContent = t("audioTitle");
      var nativeOk = nativeAudioReady();
      $("trackHint").textContent = nativeOk ? t("audioHintNative") : t("audioHintRemux");
      (state.tracks.audioTracks || []).forEach(function (track, index) {
        var btn = document.createElement("button");
        btn.className = "track-item focusable" + (Number(track.streamIndex) === Number(state.selectedAudio) && state.audioMode !== "remux" ? " active" : "");
        btn.innerHTML = "<div></div><small></small>";
        btn.querySelector("div").textContent = track.title;
        btn.querySelector("small").textContent = nativeOk
          ? ((track.language || "").toUpperCase() + " · " + t("audioNative"))
          : ((track.language || "").toUpperCase() + " · " + (track.codec || "").toUpperCase());
        btn.onclick = function () { chooseAudio(track, nativeOk ? "native" : "remux"); };
        list.appendChild(btn);
      });
      if (!nativeOk && (state.tracks.audioTracks || []).length > 1) {
        var note = document.createElement("button");
        note.className = "track-item focusable";
        note.innerHTML = "<div></div><small></small>";
        note.querySelector("div").textContent = t("audioRemux");
        note.querySelector("small").textContent = t("audioRemuxHint");
        note.onclick = function () {
          var current = (state.tracks.audioTracks || []).filter(function (t) { return Number(t.streamIndex) === Number(state.selectedAudio); })[0] || state.tracks.audioTracks[0];
          chooseAudio(current, "remux");
        };
        list.appendChild(note);
      }
    } else {
      $("trackTitle").textContent = t("subsTitle");
      $("trackHint").textContent = t("subsHint");
      var off = document.createElement("button");
      off.className = "track-item focusable" + (state.selectedSub === "off" ? " active" : "");
      off.textContent = t("subsDisabled");
      off.onclick = function () { chooseSub("off"); };
      list.appendChild(off);
      (state.tracks.subtitleTracks || []).forEach(function (track) {
        var btn = document.createElement("button");
        btn.className = "track-item focusable" + (state.selectedSub && state.selectedSub.streamIndex === track.streamIndex && state.selectedSub.path === track.path ? " active" : "");
        btn.innerHTML = "<div></div><small></small>";
        btn.querySelector("div").textContent = track.title;
        btn.querySelector("small").textContent = track.isText ? ((track.language || "").toUpperCase() + " · " + t("subsText")) : t("subsBitmap");
        btn.onclick = function () { chooseSub(track); };
        list.appendChild(btn);
      });
    }
    $("trackModal").classList.remove("hidden");
    collectFocus("tracks");
    showOsd();
  }

  function closeTrackPanel() {
    $("trackModal").classList.add("hidden");
    collectFocus("player");
  }

  function chooseAudio(track, mode) {
    var t = realTime();
    state.selectedAudio = track.streamIndex;
    localStorage.setItem("leiel.audio." + mediaKey(state.playing), String(track.streamIndex));
    closeTrackPanel();
    if (mode !== "remux" && nativeAudioReady() && applyNativeAudio(track.streamIndex)) {
      state.audioMode = "native";
      state.remuxMode = false;
      updateTrackButtons();
      showToast(t("audioPicked", { name: track.title }));
      return;
    }
    state.audioMode = "remux";
    startPlayback(t, false, track.streamIndex);
    updateTrackButtons();
    showToast(t("audioRemuxPicked", { name: track.title }));
  }

  function chooseSub(track) {
    if (track !== "off" && track && !track.isText) {
      showToast(t("subsBitmapToast"));
      return;
    }
    state.selectedSub = track;
    applySelectedSubtitle();
    updateTrackButtons();
    closeTrackPanel();
  }

  function paintBufferBar() {
    var dur = realDuration();
    var bufEnd = 0;
    try {
      if (VIDEO.buffered && VIDEO.buffered.length) {
        bufEnd = (state.streamOffset || 0) + VIDEO.buffered.end(VIDEO.buffered.length - 1);
      }
    } catch (e) {}
    $("barBuf").style.width = (dur ? Math.min(100, (bufEnd / dur) * 100) : 0) + "%";
  }

  function frameModeLabel(mode) {
    if (mode === "always") return t("frameAlways");
    if (mode === "off") return t("frameOff");
    return t("frameMenu");
  }
  function applyFrameMode() {
    var playing = !$("playerScreen").classList.contains("hidden");
    var on = state.frameMode === "always" || (state.frameMode === "menu" && !playing);
    document.body.classList.toggle("retro-on", on);
    $("btnFrame").textContent = t("frameBtn", { mode: frameModeLabel(state.frameMode) });
    $("btnFrameMenu").classList.toggle("active", state.frameMode === "menu");
    $("btnFrameAlways").classList.toggle("active", state.frameMode === "always");
    $("btnFrameOff").classList.toggle("active", state.frameMode === "off");
  }
  function setFrameMode(mode) {
    state.frameMode = mode === "always" || mode === "off" ? mode : "menu";
    localStorage.setItem("leiel.frameMode", state.frameMode);
    applyFrameMode();
  }
  function cycleFrameMode() {
    if (state.frameMode === "menu") setFrameMode("always");
    else if (state.frameMode === "always") setFrameMode("off");
    else setFrameMode("menu");
  }

  function showToast(text) {
    $("resumeToast").textContent = text;
    $("resumeToast").classList.remove("hidden");
    setTimeout(function () { $("resumeToast").classList.add("hidden"); }, 2800);
  }

  function mediaErrorName(code) {
    if (code === 1) return "MEDIA_ERR_ABORTED";
    if (code === 2) return "MEDIA_ERR_NETWORK";
    if (code === 3) return "MEDIA_ERR_DECODE";
    if (code === 4) return "MEDIA_ERR_SRC_NOT_SUPPORTED";
    return "MEDIA_ERR_" + String(code || 0);
  }
  function probePlayStatus(url, done) {
    if (!url) {
      done("n/a");
      return;
    }
    var x = new XMLHttpRequest();
    x.open("GET", url, true);
    try { x.setRequestHeader("Range", "bytes=0-0"); } catch (e) {}
    x.timeout = 8000;
    x.onreadystatechange = function () {
      if (x.readyState !== 4) return;
      done(x.status || 0);
    };
    x.ontimeout = function () { done("timeout"); };
    x.onerror = function () { done("network"); };
    x.send();
  }
  function showPlayerError(msg) {
    var extra = state.source === "bridge"
      ? t("playHelpBridge")
      : t("playHelpDlna");
    $("errorText").textContent = msg + " " + extra;
    $("errorBox").classList.remove("hidden");
    collectFocus("player");
  }
  function reportPlaybackError(prefix) {
    if (tryNextDemoUrl()) return;
    var err = VIDEO.error;
    var code = mediaErrorName(err && err.code);
    var src = VIDEO.currentSrc || VIDEO.src || "";
    probePlayStatus(src, function (status) {
      showPlayerError((prefix ? prefix + " " : "") + t("playErrorDetail", {
        code: code,
        status: status,
        url: src
      }));
    });
  }
  function clearDemoWatch() {
    if (state.demoTimer) {
      clearTimeout(state.demoTimer);
      state.demoTimer = null;
    }
  }
  function demoPlaybackReady() {
    return VIDEO.readyState >= 2 && VIDEO.videoWidth > 0;
  }
  function armDemoWatch() {
    clearDemoWatch();
    if (state.source !== "demo") return;
    state.demoTimer = setTimeout(function () {
      state.demoTimer = null;
      if (state.source !== "demo") return;
      if (demoPlaybackReady()) return;
      if (!tryNextDemoUrl()) reportPlaybackError(t("playUnsupported"));
    }, 8000);
  }
  function tryNextDemoUrl() {
    if (state.source !== "demo") return false;
    if (state.demoAdvancing) return true;
    var next = Number(state.demoIndex || 0) + 1;
    if (next >= DEMO_VIDEO_URLS.length) return false;
    state.demoAdvancing = true;
    playDemoAt(next);
    setTimeout(function () { state.demoAdvancing = false; }, 250);
    return true;
  }
  function playDemoAt(index) {
    state.source = "demo";
    state.sourceId = "";
    state.demoIndex = index;
    setSourceBadge();
    playItem({
      type: "video",
      title: "Big Buck Bunny",
      name: "BigBuckBunny.mp4",
      path: "",
      url: DEMO_VIDEO_URLS[index]
    }, false, 0);
    armDemoWatch();
  }
  function titleKey(value) {
    return prettyTitle(value || "").toLowerCase().replace(/[^a-z0-9áéíóöőúüű]+/gi, "");
  }
  function findTwonkyMatch(items, want) {
    var list = items || [];
    for (var i = 0; i < list.length; i++) {
      if (list[i].type === "video" && titleKey(list[i].title || list[i].name) === want) return list[i];
    }
    for (var j = 0; j < list.length; j++) {
      var key = titleKey(list[j].title || list[j].name);
      if (list[j].type === "video" && key && want && (key.indexOf(want) >= 0 || want.indexOf(key) >= 0)) return list[j];
    }
    return null;
  }
  function tryTwonkyFallback() {
    if (!state.playing) return;
    var want = titleKey(state.playing.title || state.playing.name);
    showToast(t("twonkyTrying"));
    function playMatch(item) {
      state.source = "dlna";
      setSourceBadge();
      playItem(item, false, realTime());
    }
    function searchContainers(containers, index) {
      if (index >= containers.length) {
        showPlayerError(t("twonkyMiss"));
        return;
      }
      xhrJson(bridgeBase() + "/api/dlna?objectId=" + encodeURIComponent(containers[index].id), function (data) {
        var hit = findTwonkyMatch(data.items, want);
        if (hit) playMatch(hit);
        else searchContainers(containers, index + 1);
      }, function () {
        searchContainers(containers, index + 1);
      });
    }
    xhrJson(bridgeBase() + "/api/dlna?objectId=0", function (data) {
      var hit = findTwonkyMatch(data.items, want);
      if (hit) {
        playMatch(hit);
        return;
      }
      var containers = (data.items || []).filter(function (item) { return item.type === "dir"; }).slice(0, 12);
      searchContainers(containers, 0);
    }, function (err) {
      showPlayerError(t("dlnaFail", { err: err }));
    });
  }

  function saveProgress() {
    if (!state.playing) return;
    var key = mediaKey(state.playing);
    var pos = realTime();
    var dur = realDuration();
    if (pos > 15 && (!dur || pos < dur - 20)) localStorage.setItem("leiel.pos." + key, String(pos));
    else if (dur && pos >= dur - 20) localStorage.removeItem("leiel.pos." + key);
  }

  function maybeResume() {
    if (state.pendingSeek > 20) {
      VIDEO.currentTime = state.pendingSeek;
      showToast(t("resumeFrom", { time: fmtTime(state.pendingSeek) }));
      state.pendingSeek = 0;
      state.resumeAsked = true;
      return;
    }
    if (!state.playing || state.resumeAsked) return;
    state.resumeAsked = true;
  }

  function showOsd() {
    state.osdVisible = true;
    $("osd").classList.remove("dim");
    paintVideoResolution();
    clearTimeout(state.osdTimer);
    state.osdTimer = setTimeout(function () {
      if (!VIDEO.paused && $("trackModal").classList.contains("hidden")) {
        $("osd").classList.add("dim");
        state.osdVisible = false;
        paintVideoResolution();
      }
    }, 5000);
  }

  function closePlayer() {
    clearDemoWatch();
    saveProgress();
    VIDEO.pause();
    VIDEO.removeAttribute("src");
    VIDEO.load();
    VIDEO.classList.remove("hidden");
    if ($("photoView")) {
      $("photoView").classList.add("hidden");
      $("photoView").removeAttribute("src");
    }
    $("playerScreen").classList.add("hidden");
    $("errorBox").classList.add("hidden");
    $("trackModal").classList.add("hidden");
    $("videoResBadge").classList.add("hidden");
    $("osdResBadge").classList.add("hidden");
    hideSubPrep();
    showBrowseChrome();
    applyFrameMode();
    collectFocus("browse");
    restoreLastCardFocus();
  }

  function goBack() {
    if (!$("trackModal").classList.contains("hidden")) { closeTrackPanel(); return; }
    if (!$("exitModal").classList.contains("hidden")) {
      $("exitModal").classList.add("hidden");
      collectFocus("browse");
      return;
    }
    if (!$("aboutModal").classList.contains("hidden")) {
      $("aboutModal").classList.add("hidden");
      collectFocus("browse");
      return;
    }
    if ($("manualModal") && !$("manualModal").classList.contains("hidden")) {
      $("manualModal").classList.add("hidden");
      collectFocus("browse");
      return;
    }
    if (!$("settingsModal").classList.contains("hidden")) {
      $("settingsModal").classList.add("hidden");
      collectFocus("browse");
      return;
    }
    if (!$("sourcesModal").classList.contains("hidden")) {
      $("sourcesModal").classList.add("hidden");
      collectFocus("browse");
      return;
    }
    if (!$("setupModal").classList.contains("hidden")) {
      $("setupModal").classList.add("hidden");
      collectFocus("browse");
      return;
    }
    if (!$("playerScreen").classList.contains("hidden")) {
      closePlayer();
      return;
    }
    if (state.stack.length) {
      var prev = state.stack.pop();
      if (state.source === "bridge") loadBridge(prev.path || "");
      else loadDlna(prev.objectId || "0");
      return;
    }
    if (state.source === "dlna" && state.dlnaControlUrl && state.dlnaServers.length) {
      state.dlnaControlUrl = "";
      showDlnaServers(state.dlnaServers);
      return;
    }
    $("exitModal").classList.remove("hidden");
    collectFocus("exit");
    state.focusIndex = 1;
    paintFocus();
  }

  function seekBy(delta) {
    if ($("playerScreen").classList.contains("hidden")) return;
    var next = Math.max(0, realTime() + delta);
    var dur = realDuration();
    if (dur) next = Math.min(dur - 0.5, next);
    if (state.remuxMode) startPlayback(next, state.usingCompat, state.selectedAudio);
    else VIDEO.currentTime = next;
    showOsd();
  }

  function togglePlay() {
    if ($("playerScreen").classList.contains("hidden")) return;
    if (VIDEO.paused) VIDEO.play();
    else VIDEO.pause();
    showOsd();
  }

  function applyI18n() {
    try {
      applyI18nUnsafe();
    } catch (e) {}
  }
  function applyI18nUnsafe() {
    document.documentElement.lang = I18N.getLang();
    $("btnLang").textContent = t("langToggle");
    $("btnSources").innerHTML = t("navSources") + "<br><span>" + t("navSourcesSub") + "</span>";
    $("btnDlna").innerHTML = t("navDlna") + "<br><span>" + t("navDlnaSub") + "</span>";
    $("btnBridge").innerHTML = t("navBridge") + "<br><span>" + t("navBridgeSub") + "</span>";
    $("btnSettings").innerHTML = t("navSettings") + "<br><span>" + t("navSettingsSub") + "</span>";
    $("btnManual").innerHTML = t("navManual") + "<br><span>" + t("navManualSub") + "</span>";
    $("btnAbout").innerHTML = t("navAbout") + "<br><span>" + t("navAboutSub") + "</span>";
    $("searchInput").placeholder = t("searchPlaceholder");
    $("settingsTitle").textContent = t("settingsTitle");
    paintPanelInfo();
    paintVideoResolution();
    $("settingsIpHelp").textContent = t("settingsIpHelp");
    if ($("btnAutoFindSettings")) $("btnAutoFindSettings").textContent = t("autoFind");
    if ($("btnAutoFindSources")) $("btnAutoFindSources").textContent = t("autoFind");
    $("settingsLangLabel").textContent = t("settingsLang");
    $("settingsFrameLabel").textContent = t("settingsFrame");
    $("btnFrameMenu").textContent = t("frameMenu");
    $("btnFrameAlways").textContent = t("frameAlways");
    $("btnFrameOff").textContent = t("frameOff");
    $("btnScanSettings").textContent = t("settingsScan");
    $("btnScanNow").textContent = t("settingsScan");
    $("scanTitle").textContent = t("scanTitle");
    $("btnDemoVideo").textContent = t("demoVideo");
    $("setupTitle").textContent = t("setupTitle");
    $("setupBody").textContent = t("setupBody");
    $("btnSetupScan").textContent = t("autoFind");
    $("btnSetupSave").textContent = t("setupSave");
    $("btnSetupDemo").textContent = t("demoVideo");
    if ($("sourcesModal").classList.contains("hidden")) $("scanStatus").textContent = t("scanRunning");
    $("trackTitle").textContent = t("audioTitle");
    $("trackHint").textContent = t("audioHintNative");
    $("btnPlay").textContent = VIDEO.paused ? t("play") : t("pause");
    $("btnAspect").textContent = state.aspect === "cover" ? t("aspectCover") : t("aspectContain");
    $("btnCompat").textContent = t("compat");
    $("playerHint").textContent = t("playerHint");
    $("subPrep").textContent = t("subPrep");
    Array.prototype.forEach.call(document.querySelectorAll("[data-action='save-settings']"), function (el) { el.textContent = t("save"); });
    Array.prototype.forEach.call(document.querySelectorAll("[data-action='close-settings']"), function (el) { el.textContent = t("cancel"); });
    Array.prototype.forEach.call(document.querySelectorAll("[data-action='close-about'], [data-action='close-sources'], [data-action='close-manual']"), function (el) { el.textContent = t("close"); });
    if ($("manualModal") && !$("manualModal").classList.contains("hidden")) fillManual();
    Array.prototype.forEach.call(document.querySelectorAll(".ip-pad [data-ip-key='back']"), function (el) { el.textContent = t("ipPadBack"); });
    Array.prototype.forEach.call(document.querySelectorAll(".ip-pad [data-ip-key='clear']"), function (el) { el.textContent = t("ipPadClear"); });
    Array.prototype.forEach.call(document.querySelectorAll("[data-action='confirm-exit']"), function (el) { el.textContent = t("exitYes"); });
    Array.prototype.forEach.call(document.querySelectorAll("[data-action='cancel-exit']"), function (el) { el.textContent = t("exitNo"); });
    Array.prototype.forEach.call(document.querySelectorAll("[data-player='compat']"), function (el) {
      el.textContent = el.closest("#errorBox") ? t("compatBridge") : t("compat");
    });
    if ($("btnTwonkyFallback")) $("btnTwonkyFallback").textContent = t("twonkyFallback");
    Array.prototype.forEach.call(document.querySelectorAll("[data-player='closeError']"), function (el) { el.textContent = t("backList"); });
    $("aboutModal").querySelector("h2").textContent = t("aboutTitle");
    $("aboutQrText").textContent = t("aboutQr");
    $("aboutPrivacy").textContent = t("aboutPrivacy");
    $("aboutModal").querySelector("img").alt = t("aboutQrAlt");
    $("exitModal").querySelector("h2").textContent = t("exitTitle");
    $("exitModal").querySelector("p").textContent = t("exitBody");
    document.querySelector(".brand-sub").textContent = t("brandSub");
    $("btnLangHu").classList.toggle("active", I18N.getLang() === "hu");
    $("btnLangEn").classList.toggle("active", I18N.getLang() === "en");
    setSourceBadge();
    applyFrameMode();
    updateTrackButtons();
    if (!state.source) {
      $("crumb").textContent = t("crumbPick");
      setStatus(t("statusNav"));
    }
  }

  function setLanguage(lang) {
    I18N.setLang(lang);
    applyI18n();
    if (state.items.length) renderGrid();
  }

  function addSourceRow(list, title, subtitle, onClick) {
    var btn = document.createElement("button");
    btn.className = "track-item focusable";
    btn.innerHTML = "<div></div><small></small>";
    btn.querySelector("div").textContent = title;
    btn.querySelector("small").textContent = subtitle || "";
    btn.onclick = onClick;
    list.appendChild(btn);
  }

  function playDemo() {
    $("sourcesModal").classList.add("hidden");
    $("setupModal").classList.add("hidden");
    playDemoAt(0);
  }

  function openSetup() {
    $("setupIpInput").value = savedBridgeIp();
    $("setupStatus").textContent = t("setupScanning");
    $("setupModal").classList.remove("hidden");
    collectFocus("setup");
    discoverStandalone(false);
  }

  function saveBridgeIp(ip) {
    var clean = normalizeBridgeHost(ip);
    if (!clean) return false;
    localStorage.setItem("leiel.bridgeIp", clean);
    if ($("setupIpInput")) $("setupIpInput").value = clean;
    if ($("bridgeIpInput")) $("bridgeIpInput").value = clean;
    return true;
  }

  function prefixFromIp(ip) {
    var parts = String(ip || "").split(".");
    if (parts.length !== 4) return "";
    return parts[0] + "." + parts[1] + "." + parts[2];
  }

  function discoverBridgeOnLan(onFound) {
    var scanId = (state.bridgeScanId || 0) + 1;
    state.bridgeScanId = scanId;
    setScanStatus(t("autoFindRunning"));

    function probeHost(ip, ok, fail) {
      var settled = false;
      function settle(fn) {
        if (settled || state.bridgeScanId !== scanId) return;
        settled = true;
        fn();
      }
      var x = new XMLHttpRequest();
      x.open("GET", "http://" + ip + ":8787/api/health", true);
      x.timeout = 350;
      x.onreadystatechange = function () {
        if (x.readyState !== 4) return;
        if (x.status >= 200 && x.status < 300) {
          try {
            var data = JSON.parse(x.responseText);
            if (data && data.ok) settle(function () { ok(ip); });
            else settle(fail);
          } catch (e) { settle(fail); }
        } else settle(fail);
      };
      x.ontimeout = function () { settle(fail); };
      x.onerror = function () { settle(fail); };
      x.send();
    }

    function unique(list) {
      var out = [];
      list.forEach(function (item) {
        if (item && out.indexOf(item) < 0) out.push(item);
      });
      return out;
    }

    function hostOrder(prefix, preferredLast) {
      var common = [1, 2, 10, 20, 50, 100, 101, 110, 150, 200, 254];
      if (preferredLast) common.unshift(preferredLast);
      var hosts = [];
      unique(common).forEach(function (n) {
        if (n >= 1 && n <= 254) hosts.push(prefix + "." + n);
      });
      for (var i = 1; i <= 254; i += 1) {
        var host = prefix + "." + i;
        if (hosts.indexOf(host) < 0) hosts.push(host);
      }
      return hosts;
    }

    function finishFound(ip) {
      if (state.bridgeScanId !== scanId) return;
      state.bridgeScanId = scanId + 1;
      saveBridgeIp(ip);
      setScanStatus(t("autoFindFound", { ip: ip }));
      $("setupModal").classList.add("hidden");
      $("settingsModal").classList.add("hidden");
      if (typeof onFound === "function") onFound(ip);
      else openSources();
    }

    function scanHosts(hosts, done) {
      var index = 0;
      var active = 0;
      var found = "";
      function next() {
        if (found || state.bridgeScanId !== scanId) return;
        while (active < 16 && index < hosts.length) {
          (function (host) {
            active += 1;
            probeHost(host, function (ip) {
              if (found || state.bridgeScanId !== scanId) return;
              found = ip;
              finishFound(ip);
            }, function () {
              active -= 1;
              if (!found && index >= hosts.length && active === 0) done();
              else next();
            });
          })(hosts[index]);
          index += 1;
        }
      }
      if (!hosts.length) done();
      else next();
    }

    function scanPrefixes(prefixes, preferredLast) {
      var queue = prefixes.slice();
      function nextPrefix() {
        if (state.bridgeScanId !== scanId) return;
        if (!queue.length) {
          if (state.dlnaServers && state.dlnaServers.length) setScanStatus(t("standaloneFound", { count: state.dlnaServers.length }));
          else setScanStatus(t("autoFindMiss"));
          return;
        }
        var prefix = queue.shift();
        scanHosts(hostOrder(prefix, preferredLast), nextPrefix);
      }
      nextPrefix();
    }

    function startScan(tvIp) {
      var saved = savedBridgeIp();
      var prefixes = unique([
        prefixFromIp(saved),
        prefixFromIp(tvIp),
        "192.168.0",
        "192.168.1"
      ]);
      var preferredLast = 0;
      var savedParts = String(saved || "").split(".");
      if (savedParts.length === 4) preferredLast = Number(savedParts[3]) || 0;
      if (saved) {
        probeHost(saved, finishFound, function () {
          scanPrefixes(prefixes, preferredLast);
        });
        return;
      }
      scanPrefixes(prefixes, preferredLast);
    }

    if (window.webOS && webOS.service && webOS.service.request) {
      webOS.service.request("luna://com.palm.connectionmanager", {
        method: "getStatus",
        onSuccess: function (res) {
          var ip = (res.wired && res.wired.ipAddress) || (res.wifi && res.wifi.ipAddress) || "";
          startScan(ip);
        },
        onFailure: function () { startScan(""); }
      });
    } else {
      startScan("");
    }
  }

  function openSources() {
    $("sourcesModal").classList.remove("hidden");
    $("scanStatus").textContent = t("scanRunning");
    $("sourceList").innerHTML = "";
    collectFocus("sources");
    if (hasTvService()) {
      tvServiceRequest("discover", {}, function (data) {
        state.dlnaServers = (data.servers || []).filter(function (server) { return !!(server.controlURL || server.controlUrl); });
        state.standalone = true;
        renderStandaloneSources(state.dlnaServers);
        probeOptionalBridge();
        if (bridgeBase()) fillBridgeSources(state.dlnaServers);
      }, function () {
        if (bridgeBase()) openSourcesViaBridge();
        else {
          $("scanStatus").textContent = t("standaloneServiceMiss");
          collectFocus("sources");
        }
      });
      return;
    }
    openSourcesViaBridge();
  }

  function renderStandaloneSources(dlna) {
    var list = $("sourceList");
    list.innerHTML = "";
    addSourceRow(list, t("standaloneMode"), t("standaloneHint"), function () {});
    addSourceRow(list, t("scanDlna"), dlna.length ? String(dlna.length) : t("scanEmpty"), function () {});
    dlna.forEach(function (server) {
      addSourceRow(list, server.friendlyName || server.location, (server.manufacturer || "") + " " + (server.modelName || ""), function () {
        $("sourcesModal").classList.add("hidden");
        openDlnaServer(server);
      });
    });
    $("scanStatus").textContent = dlna.length ? t("scanDone") : t("standaloneNone");
    collectFocus("sources");
  }

  function fillBridgeSources(existingDlna) {
    if (!bridgeBase()) return;
    xhrJson(bridgeBase() + "/api/drives", function (data) {
      var drives = data.drives || [];
      var sources = data.sources || [];
      var list = $("sourceList");
      addSourceRow(list, t("scanDrives"), drives.length ? String(drives.length) : t("scanEmpty"), function () {});
      drives.forEach(function (drive) {
        addSourceRow(list, drive.name, drive.path, function () {
          $("sourcesModal").classList.add("hidden");
          state.sourceId = drive.id;
          openSource("bridge");
        });
      });
      addSourceRow(list, t("scanSmb"), sources.length ? String(sources.length) : t("scanEmpty"), function () {});
      sources.forEach(function (src) {
        addSourceRow(list, src.name, src.path || src.url || src.type, function () {
          $("sourcesModal").classList.add("hidden");
          if (src.kind === "url") {
            playItem({ type: "video", title: src.name, name: src.name, path: "", url: bridgeBase() + "/api/stream?source=" + encodeURIComponent(src.id) }, false, null);
            return;
          }
          state.sourceId = src.id;
          openSource("bridge");
        });
      });
      collectFocus("sources");
    }, function () {});
  }

  function openSourcesViaBridge() {
    if (!bridgeBase()) {
      $("scanStatus").textContent = t("setupNeedIp");
      collectFocus("sources");
      return;
    }
    var pending = 3;
    var dlna = [];
    var drives = [];
    var sources = [];
    function doneOne() {
      pending -= 1;
      if (pending > 0) return;
      var list = $("sourceList");
      list.innerHTML = "";
      addSourceRow(list, t("scanDlna"), dlna.length ? String(dlna.length) : t("scanEmpty"), function () {});
      dlna.forEach(function (server) {
        addSourceRow(list, server.friendlyName || server.location, (server.manufacturer || "") + " " + (server.modelName || ""), function () {
          $("sourcesModal").classList.add("hidden");
          state.dlnaServer = server.id;
          openSource("dlna");
        });
      });
      addSourceRow(list, t("scanDrives"), drives.length ? String(drives.length) : t("scanEmpty"), function () {});
      drives.forEach(function (drive) {
        addSourceRow(list, drive.name, drive.path, function () {
          $("sourcesModal").classList.add("hidden");
          state.sourceId = drive.id;
          openSource("bridge");
        });
      });
      addSourceRow(list, t("scanSmb"), sources.length ? String(sources.length) : t("scanEmpty"), function () {});
      sources.forEach(function (src) {
        addSourceRow(list, src.name, src.path || src.url || src.type, function () {
          $("sourcesModal").classList.add("hidden");
          if (src.kind === "url") {
            playItem({ type: "video", title: src.name, name: src.name, path: "", url: bridgeBase() + "/api/stream?source=" + encodeURIComponent(src.id) }, false, null);
            return;
          }
          state.sourceId = src.id;
          openSource("bridge");
        });
      });
      $("scanStatus").textContent = t("scanDone");
      collectFocus("sources");
    }
    xhrJson(bridgeBase() + "/api/discover", function (data) { dlna = data.servers || []; doneOne(); }, function () { doneOne(); });
    xhrJson(bridgeBase() + "/api/drives", function (data) { drives = data.drives || []; sources = data.sources || sources; doneOne(); }, function () { doneOne(); });
    xhrJson(bridgeBase() + "/api/sources", function (data) { sources = data.sources || []; doneOne(); }, function (err) {
      $("scanStatus").textContent = t("scanFail", { err: err });
      doneOne();
    });
  }

  function bindUi() {
    $("btnSources").onclick = function () { openSources(); };
    $("btnDlna").onclick = function () { state.dlnaServer = ""; openSource("dlna"); };
    $("btnBridge").onclick = function () {
      if (!savedBridgeIp()) { openSetup(); return; }
      if (!state.sourceId) state.sourceId = "nas";
      openSource("bridge");
    };
    $("btnSettings").onclick = function () {
      $("bridgeIpInput").value = savedBridgeIp();
      paintPanelInfo();
      $("settingsModal").classList.remove("hidden");
      collectFocus("settings");
    };
    $("searchInput").addEventListener("input", function () {
      state.query = $("searchInput").value || "";
      state.page = 0;
      renderGrid();
    });
    $("btnAbout").onclick = function () {
      $("aboutModal").classList.remove("hidden");
      collectFocus("about");
    };
    $("btnManual").onclick = function () { openManual(); };
    buildIpPads();
    Array.prototype.forEach.call(document.querySelectorAll("[data-action]"), function (el) {
      el.addEventListener("click", function () {
        var act = el.getAttribute("data-action");
        if (act === "save-settings") {
          saveBridgeIp($("bridgeIpInput").value.trim());
          $("settingsModal").classList.add("hidden");
          collectFocus("browse");
        }
        if (act === "cycle-frame") cycleFrameMode();
        if (act === "toggle-lang") setLanguage(I18N.getLang() === "hu" ? "en" : "hu");
        if (act === "lang-hu") setLanguage("hu");
        if (act === "lang-en") setLanguage("en");
        if (act === "sources") openSources();
        if (act === "demo") playDemo();
        if (act === "setup-scan" || act === "auto-find") {
          discoverStandalone(true);
          if (!hasTvService()) discoverBridgeOnLan();
          else setTimeout(function () { discoverBridgeOnLan(); }, 50);
        }
        if (act === "setup-save") {
          if (saveBridgeIp($("setupIpInput").value)) {
            $("setupModal").classList.add("hidden");
            collectFocus("browse");
          } else {
            $("setupStatus").textContent = t("setupNeedIp");
          }
        }
        if (act === "close-sources") {
          $("sourcesModal").classList.add("hidden");
          collectFocus("browse");
        }
        if (act === "frame-menu") setFrameMode("menu");
        if (act === "frame-always") setFrameMode("always");
        if (act === "frame-off") setFrameMode("off");
        if (act === "close-settings") {
          $("settingsModal").classList.add("hidden");
          collectFocus("browse");
        }
        if (act === "close-about") {
          $("aboutModal").classList.add("hidden");
          collectFocus("browse");
        }
        if (act === "close-manual") {
          $("manualModal").classList.add("hidden");
          collectFocus("browse");
        }
        if (act === "manual") openManual();
        if (act === "confirm-exit") {
          if (window.webOS && webOS.platformBack) webOS.platformBack();
          else window.close();
        }
        if (act === "cancel-exit") {
          $("exitModal").classList.add("hidden");
          collectFocus("browse");
        }
      });
    });
    Array.prototype.forEach.call(document.querySelectorAll("[data-player]"), function (el) {
      el.addEventListener("click", function () {
        var act = el.getAttribute("data-player");
        if (act === "rew") seekBy(-15);
        if (act === "ff") seekBy(15);
        if (act === "play") togglePlay();
        if (act === "audio") openTrackPanel("audio");
        if (act === "subs") openTrackPanel("subs");
        if (act === "aspect") {
          state.aspect = state.aspect === "contain" ? "cover" : "contain";
          $("playerScreen").classList.toggle("cover", state.aspect === "cover");
          $("btnAspect").textContent = state.aspect === "cover" ? t("aspectCover") : t("aspectContain");
        }
        if (act === "compat") {
          if (state.source !== "bridge") {
            showPlayerError(t("transcodeNeedBridge"));
            return;
          }
          playItem(state.playing, true, realTime());
        }
        if (act === "twonky") tryTwonkyFallback();
        if (act === "closeError") closePlayer();
      });
    });
  }

  VIDEO.addEventListener("timeupdate", function () {
    var now = realTime();
    var dur = realDuration();
    $("timeNow").textContent = fmtTime(now);
    $("timeDur").textContent = fmtTime(dur);
    $("barFill").style.width = (dur ? (now / dur) * 100 : 0) + "%";
    paintBufferBar();
    if (Math.floor(now) % 5 === 0) saveProgress();
  });
  VIDEO.addEventListener("progress", paintBufferBar);
  VIDEO.addEventListener("loadeddata", function () {
    if (state.source === "demo" && demoPlaybackReady()) clearDemoWatch();
  });
  VIDEO.addEventListener("playing", function () {
    if (state.source === "demo" && demoPlaybackReady()) clearDemoWatch();
  });
  VIDEO.addEventListener("loadedmetadata", function () {
    maybeResume();
    paintVideoResolution();
    if (!state.remuxMode) applyNativeAudio(state.selectedAudio);
  });
  VIDEO.addEventListener("resize", paintVideoResolution);
  VIDEO.addEventListener("play", function () { $("btnPlay").textContent = t("pause"); });
  VIDEO.addEventListener("pause", function () { $("btnPlay").textContent = t("play"); showOsd(); });
  VIDEO.addEventListener("ended", function () { saveProgress(); closePlayer(); });
  ["loadstart", "loadedmetadata", "loadeddata", "canplay", "playing", "waiting", "stalled", "error"].forEach(function (name) {
    VIDEO.addEventListener(name, function () {
      try {
        console.log("[video]", name, VIDEO.currentSrc || VIDEO.src || "", VIDEO.error ? VIDEO.error.code : 0, VIDEO.readyState, VIDEO.networkState);
      } catch (e) {}
    });
  });
  VIDEO.addEventListener("error", function () {
    reportPlaybackError(t("playUnsupported"));
  });

  document.addEventListener("keydown", function (ev) {
    var code = ev.keyCode || ev.which;
    var playerOpen = !$("playerScreen").classList.contains("hidden");
    var editing = isEditableTarget(document.activeElement) || isEditableTarget(ev.target);
    var ipField = currentIpInput();
    var digit = digitFromEvent(ev, code);
    if (ipField && (digit || isDotKey(ev, code))) {
      ev.preventDefault();
      insertIpChar(digit || ".");
      return;
    }
    if (editing) {
      if (code === 8 || code === 46 || code === 37 || code === 39 || code === 32) return;
      if (code === 13) { return; }
      if (code === 461 || code === 27) {
        var active = document.activeElement;
        if (isEditableTarget(active) && backspaceIpInput(active)) return;
        goBack();
        return;
      }
      return;
    }
    if (ipField && (code === 8 || code === 46)) {
      ev.preventDefault();
      backspaceIpInput(ipField);
      return;
    }
    if ([37, 38, 39, 40, 13, 461, 8, 27, 415, 19, 403, 32, 413, 412, 417].indexOf(code) >= 0) ev.preventDefault();
    if (code === 461 || code === 8 || code === 27) { goBack(); return; }
    if (code === 415) { if (playerOpen) { VIDEO.play(); showOsd(); } return; }
    if (code === 19) { if (playerOpen) { VIDEO.pause(); showOsd(); } return; }
    if (code === 403 || code === 32) { togglePlay(); return; }
    if (code === 413) { if (playerOpen) closePlayer(); return; }
    if (code === 412) { if (playerOpen) seekBy(-15); else moveFocus(-1, 0); return; }
    if (code === 417) { if (playerOpen) seekBy(15); else moveFocus(1, 0); return; }
    if (playerOpen && $("trackModal").classList.contains("hidden") && $("osd").classList.contains("dim") && (code === 37 || code === 39 || code === 13)) {
      if (code === 37) seekBy(-15);
      else if (code === 39) seekBy(15);
      else showOsd();
      return;
    }
    if ($("manualModal") && !$("manualModal").classList.contains("hidden") && (code === 38 || code === 40)) {
      $("manualBody").scrollTop += (code === 40 ? 90 : -90);
    }
    if (code === 37) moveFocus(-1, 0);
    if (code === 39) moveFocus(1, 0);
    if (code === 38) moveFocus(0, -1);
    if (code === 40) moveFocus(0, 1);
    if (code === 13) activateFocused();
  });

  document.addEventListener("mousemove", function () {
    if (!$("playerScreen").classList.contains("hidden")) showOsd();
  });

  bindUi();
  tickClock();
  setInterval(tickClock, 15000);
  I18N.setLang(I18N.getLang());
  state.frameMode = localStorage.getItem("leiel.frameMode") || "menu";
  detectPanelResolution();
  applyI18n();
  collectFocus("browse");
  if (hasTvService()) {
    discoverStandalone(true);
  } else if (!savedBridgeIp()) {
    openSetup();
  }
})();
