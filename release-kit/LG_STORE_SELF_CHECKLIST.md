# LG Store Self Checklist — LeIeL Cinema 1.6.0

| Check | Result | Notes |
| --- | --- | --- |
| App ID is unique | Pass | `com.levente.leielplayer` |
| Version matches IPK | Pass | `1.6.0` |
| 400×400 store icon included | Pass | `LeIeL_Cinema_Icon_400x400.png` |
| 1920×1080 screenshots included | Pass | library, sources, about |
| Remote-only navigation | Pass | Arrows, OK, Back; no mouse required |
| Back button defined | Pass | Closes dialogs/player; library Back asks before exit |
| No hardcoded password | Pass | No password, token or account is stored in the package |
| No hardcoded private home IP | Pass | Bridge IP is entered on the TV or found by automatic LAN search |
| Demo video available | Pass | Sources → **Nyilvános Demo videó (4K/HD teszt)** |
| Demo content is rights-clean | Pass | Big Buck Bunny, Blender Foundation, public MP4 |
| Player OSD reachable | Pass | OK shows OSD during demo playback |
| Audio / subtitle / aspect controls | Pass | OSD buttons: Hangsáv, Felirat, Képarány |
| Retro frame control | Pass | Top bar **Retró keret** |
| HU/EN language switch | Pass | **Nyelv** button |
| Network use explained | Pass | Standalone DLNA/UPnP on the TV; optional LAN bridge on port 8787; demo uses public HTTPS MP4 |
| App does not delete other apps | Pass | Installer and app leave Kodi and other titles untouched |
| Privacy | Pass | No analytics SDK; settings stay in TV localStorage. Policy: [PRIVACY.md](../PRIVACY.md) · https://github.com/XxjustjoexX/leiel-cinema-webos/blob/main/PRIVACY.md |
| About / vendor | Pass | LeIeL Studio, © 2026 |
| Crash on missing NAS | Pass | First-run guide and demo remain available if the bridge is offline |

## QA notes for Seller Lounge

- Internet is required only for the public demo MP4.
- A NAS is optional.
- If Windows SmartScreen warns about the unsigned NAS Bridge `.exe`, that helper is a PC tool, not part of the TV IPK.
- Screenshots show the public UI only: first-run/library, Sources with the demo card, and About.
- Privacy policy: https://github.com/XxjustjoexX/leiel-cinema-webos/blob/main/PRIVACY.md
