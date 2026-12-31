(function () {
  var host = location.hostname;
  var local = host === "localhost" || host === "127.0.0.1";
  if (local) {
    try { localStorage.setItem("leiel.bridgeIp", host); } catch (e) {}
  }

  function isTypingTarget(node) {
    if (!node) return false;
    var tag = String(node.tagName || "").toLowerCase();
    return tag === "input" || tag === "textarea" || node.isContentEditable;
  }

  function fitStage() {
    var scale = Math.min(window.innerWidth / 1920, window.innerHeight / 1080);
    var left = Math.max(0, (window.innerWidth - 1920 * scale) / 2);
    var top = Math.max(0, (window.innerHeight - 1080 * scale) / 2);
    document.documentElement.style.width = "100%";
    document.documentElement.style.height = "100%";
    document.documentElement.style.overflow = "hidden";
    document.documentElement.style.background = "#14110f";
    document.body.style.width = "100%";
    document.body.style.height = "100%";
    document.body.style.overflow = "hidden";
    document.body.style.transform = "none";
    ["tvFrame", "app"].forEach(function (id) {
      var el = document.getElementById(id);
      if (!el) return;
      el.style.transformOrigin = "top left";
      el.style.transform = "translate(" + left + "px," + top + "px) scale(" + scale + ")";
    });
  }

  function toggleFullscreen() {
    var root = document.documentElement;
    if (!document.fullscreenElement) {
      var req = root.requestFullscreen || root.webkitRequestFullscreen;
      if (req) req.call(root);
    } else {
      var exit = document.exitFullscreen || document.webkitExitFullscreen;
      if (exit) exit.call(document);
    }
  }

  function playerOpen() {
    var screen = document.getElementById("playerScreen");
    return screen && !screen.classList.contains("hidden");
  }

  function addSwitch() {
    if (document.getElementById("btnDesktopBridge")) return;
    var btn = document.createElement("button");
    btn.id = "btnDesktopBridge";
    btn.type = "button";
    btn.textContent = "⚙ NAS Híd & TV Csatlakozás";
    btn.setAttribute("style", [
      "position:fixed",
      "right:22px",
      "bottom:22px",
      "z-index:10050",
      "border:0",
      "border-radius:12px",
      "padding:14px 18px",
      "font:700 18px Segoe UI, Trebuchet MS, sans-serif",
      "color:#1a1408",
      "background:linear-gradient(180deg,#e0b85a,#b8882e)",
      "cursor:pointer",
      "box-shadow:0 10px 24px rgba(0,0,0,0.35)"
    ].join(";"));
    btn.addEventListener("click", function () {
      location.href = "/dashboard";
    });
    document.body.appendChild(btn);
    syncSwitch();
  }

  function syncSwitch() {
    var btn = document.getElementById("btnDesktopBridge");
    if (!btn) return;
    btn.style.display = playerOpen() ? "none" : "block";
  }

  function onReady() {
    fitStage();
    addSwitch();
    var screen = document.getElementById("playerScreen");
    if (screen && window.MutationObserver) {
      new MutationObserver(syncSwitch).observe(screen, { attributes: true, attributeFilter: ["class"] });
    }
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", onReady);
  else onReady();
  window.addEventListener("resize", fitStage);

  document.addEventListener("keydown", function (ev) {
    if (isTypingTarget(ev.target)) {
      if ((ev.keyCode || ev.which) === 27) return;
      ev.stopPropagation();
      return;
    }
    var code = ev.keyCode || ev.which;
    if (code === 70) {
      ev.preventDefault();
      toggleFullscreen();
      return;
    }
    if (code === 27 && document.fullscreenElement) {
      ev.preventDefault();
      ev.stopPropagation();
      var exit = document.exitFullscreen || document.webkitExitFullscreen;
      if (exit) exit.call(document);
    }
  }, true);

  document.addEventListener("click", function (ev) {
    var node = ev.target;
    if (!node || node.id !== "video") return;
    var video = document.getElementById("video");
    if (!video) return;
    if (video.paused) video.play();
    else video.pause();
  });

  document.addEventListener("dblclick", function (ev) {
    var node = ev.target;
    if (!node) return;
    if (node.id === "video" || node.id === "playerScreen" || (node.closest && node.closest("#playerScreen"))) {
      toggleFullscreen();
    }
  });
})();
