# LeIeL Cinema 1.6.0

LeIeL Cinema is a 4K-capable media player for LG webOS TVs. It plays files from a home NAS, DLNA/UPnP servers, Windows drives through the optional PC NAS Bridge, and a public demo video that needs no NAS.

LeIeL Cinema egy 4K-képes médialejátszó LG webOS TV-kre. Otthoni NAS-ról, DLNA/UPnP szerverről, a PC NAS Bridge-en át Windows meghajtókról, valamint NAS nélkül is kipróbálható nyilvános demóvideóról játszik le.

© 2026 József Levente Gerlei — LeIeL Studio  
https://leielpalm.wixsite.com/leielcare

## Features / Funkciók

- TV remote navigation: arrows, OK, Back, Play/Pause, ±15 s
- Hungarian and English UI
- Retro cinema frame, contain/cover aspect, buffer bar
- Audio track and subtitle selector
- Auto-Scan for DLNA servers, Windows drives, SMB and WebDAV sources
- First-run setup: subnet search for the NAS Bridge, or demo playback
- Public demo: Big Buck Bunny (Blender Foundation) with fallback MP4 mirrors  
  `https://test-videos.co.uk/vids/bigbuckbunny/mp4/h264/1080/Big_Buck_Bunny_1080_10s_5MB.mp4`
- Windows desktop player at `http://localhost:8787/app` and NAS Bridge settings at `http://localhost:8787/dashboard`
- No home IP address is hardcoded in the app; the bridge IP is stored on the TV

- Távirányítós navigáció: nyilak, OK, Back, Play/Pause, ±15 mp
- Magyar és angol felület
- Retró mozikeret, contain/cover képarány, puffercsík
- Hangsáv- és feliratválasztó
- Auto-Scan: DLNA, Windows meghajtók, SMB és WebDAV
- Első indítás: hídkeresés az alhálózaton, vagy demólejátszás
- Nyilvános demó: Big Buck Bunny (Blender Foundation)
- Windows asztali lejátszó: `http://localhost:8787/app`, NAS Bridge beállítások: `http://localhost:8787/dashboard`
- Az appban nincs beégetett otthoni IP; a híd címe a TV-n tárolódik

## Install / Telepítés

### 1. LG Content Store

When the listing is approved, install **LeIeL Cinema** from the LG Content Store on the TV.

Ha a listázás elkészült, a TV LG Content Store-jából telepítsd a **LeIeL Cinema** alkalmazást.

### 2. Homebrew Channel

1. Install Homebrew Channel on a developer-mode or rooted webOS TV.
2. Add this app from the Homebrew repository after the `webosbrew/apps-repo` pull request is merged, or sideload the IPK from https://github.com/XxjustjoexX/leiel-cinema-webos/releases/tag/v1.6.0.
3. Launch LeIeL Cinema. On first start, use automatic network search, enter the PC bridge IP, or play the public demo.

1. Telepítsd a Homebrew Channel-t developer mode-os vagy rootolt webOS TV-re.
2. A `webosbrew/apps-repo` PR merge után a tárolóból, vagy sideloadold a `com.levente.leielplayer_1.6.0_all.ipk` fájlt.
3. Indítsd el. Első alkalommal használd az automatikus hálózatkeresést, add meg a PC híd IP-címét, vagy indítsd a nyilvános demót.

Manifest template: `com.levente.leielplayer.manifest.json`  
Repository YAML: `webosbrew-com.levente.leielplayer.yml`  
GitHub: https://github.com/XxjustjoexX/leiel-cinema-webos

### 3. webOS Dev Manager drag-and-drop

1. On the TV, open **Developer Mode**, turn it on, and note the IP address plus the 6-digit passphrase.
2. On the PC, open webOS Dev Manager and connect to the TV.
3. Drag `com.levente.leielplayer_1.6.0_all.ipk` onto the Dev Manager window.
4. Launch LeIeL Cinema from the TV.

1. A TV-n nyisd meg a **Developer Mode** alkalmazást, kapcsold be, és jegyezd fel az IP-címet meg a 6 jegyű kódot.
2. A PC-n nyisd meg a webOS Dev Managert, és csatlakozz a TV-hez.
3. Húzd rá a `com.levente.leielplayer_1.6.0_all.ipk` fájlt a Dev Manager ablakára.
4. Indítsd el a LeIeL Cinema-t a TV-n.

Windows helper: `Install-LeIeL-Cinema-to-TV.bat` asks for the TV IP and 6-digit code, then installs the IPK with the webOS CLI.

## NAS Bridge

The TV app talks to the PC bridge on port **8787**. Private NAS paths stay in `bridge.local.json` next to the bridge, not in the TV package.

A TV a PC híddal a **8787**-es porton beszél. A privát NAS útvonalak a híd melletti `bridge.local.json`-ban maradnak, nem a TV csomagban.

### Standalone Windows executable

`windows-bridge\LeIeL-NAS-Bridge.exe` is a Node.js Single Executable Application built with `node --experimental-sea-config` and postject. Node.js does not need to be installed. Double-click the `.exe` itself: it starts on port 8787 and opens the LeIeL Cinema player at `http://localhost:8787/app` in an Edge or Chrome app window. The NAS Bridge settings stay at `http://localhost:8787/dashboard`. If the bridge is already running, a second double-click opens the same player window. Use `--no-browser` or `--service` to skip the window. Unexpected errors stay on screen until a key is pressed.

The unsigned Windows binary may trigger a SmartScreen prompt. Choose **More info → Run anyway** if you trust this build.

### Portable fallback

`windows-bridge\LeIeL-NAS-Bridge-portable.zip` contains `server.mjs`, `sources.mjs`, `dashboard.html`, `player-desktop.js`, the `player/` UI files, `config.json` and `start-nas-bridge.bat`. It needs Node.js on the PATH.

## First playback / Első lejátszás

1. Start the bridge on the PC, or skip it for the demo.
2. Open LeIeL Cinema.
3. If no bridge IP is saved, use **Első beállítás / Demo lejátszás**.
4. Open **Források** and choose **Nyilvános Demo videó (4K/HD teszt)** to test the player, OSD, audio, subtitles, aspect and retro frame without a NAS.

## Privacy / Adatvédelem

Releasable source files do not contain a private home IP. Configure the NAS only in the gitignored `nas-bridge/bridge.local.json` and in the TV `localStorage`.

## License

MIT. See `LICENSE`.
