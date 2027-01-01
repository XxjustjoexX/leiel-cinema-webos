# LG Store UX Scenario — LeIeL Cinema 1.5.2

App ID: `com.levente.leielplayer`  
Title: LeIeL Cinema  
Version: 1.5.2  
Vendor: LeIeL Studio  
Resolution: 1920×1080

## Purpose

LeIeL Cinema is a remote-controlled media player for personal video libraries on LG webOS TVs. QA can complete a full playback pass with the public demo video and does not need a private NAS, password, or sample account.

## First launch

1. Install and launch LeIeL Cinema.
2. If no bridge IP is stored, the **Első beállítás / Demo lejátszás** dialog appears.
3. The tester may:
   - press **Hálózat automatikus keresése / Auto-Find PC Bridge**,
   - enter a PC NAS Bridge IP or full `http://` URL, or
   - press **Nyilvános Demo videó (4K/HD teszt)**.
4. The demo stream is the rights-clean Blender film Big Buck Bunny:
   `https://test-videos.co.uk/vids/bigbuckbunny/mp4/h264/1080/Big_Buck_Bunny_1080_10s_5MB.mp4`

## Remote control map

| Button | Library / menus | Player |
| --- | --- | --- |
| Arrow keys | Move focus | Seek ±15 s when OSD is dim; otherwise move OSD focus |
| OK / Enter | Activate focused control | Show OSD, or activate focused OSD button |
| Back (461) | Close dialog, then ask before exit | Close player and return to the library |
| Play | — | Resume |
| Pause | — | Pause |
| Stop | — | Close player |
| Rewind / Fast-forward | Page focus | Seek −15 s / +15 s |

## Back button

- Player open: Back closes the player and restores the library.
- Track, Sources, Settings, About, Setup or Exit dialog open: Back closes that dialog.
- Library with no dialog: Back opens **Kilépsz a LeIeL Cinema-ból?**  
  **Maradok** keeps the app open. **Kilépés** exits the app.
- Back never leaves a blank screen and never requires a mouse.

## Demo playback path for Seller Lounge QA

1. Launch the app.
2. Open **Források**.
3. Select **Nyilvános Demo videó (4K/HD teszt)**.
4. Confirm the picture fills the 1920×1080 player layer.
5. Press OK to show the OSD.
6. Test **Hangsáv**, **Felirat**, **Képarány**, Play/Pause and ±15 s.
7. Toggle **Retró keret**.
8. Press Back and confirm the library returns.

## NAS / DLNA path (optional)

1. Start the PC NAS Bridge.
2. Open `http://localhost:8787/` and read the LAN URL.
3. Enter only the PC IP on the TV.
4. Use **Források** → Auto-Scan, then open a folder and play a file the tester owns.

No username or password is built into the app.

## Language

The **Nyelv** button switches Hungarian and English. The choice is stored on the TV.

## Exit

From the library, Back → **Kilépés** closes LeIeL Cinema and returns to the webOS home screen.
