<p align="center">
  <img src="docs/icon-512.png" width="128" alt="STORMFALL icon" />
</p>

<h1 align="center">STORMFALL — Battle Island</h1>

<p align="center">An original 3D battle-royale game for the browser and Android. Drop in, loot up, build cover, and outlast 23 rivals before the storm closes.</p>

STORMFALL is a complete, self-contained battle-royale match built with Three.js and TypeScript. It uses original names, heroes, art direction and synthesized audio. It is not affiliated with Epic Games or Fortnite.

## Features

- **24 combatants** — you and 23 AI rivals drop from the Drop Liner, skydive, glide and land on the island.
- **Six landmarks** — Harbor Heights, Maple Meadows, Rustworks, Coral Cove, Cedar Ridge and Sunset Stop.
- **Loot** — chests and floor loot with five weapons in five rarity tiers, ammo, shield cells and medkits.
- **Building** — wall, floor, ramp and roof pieces in wood, brick or metal, placed on a grid.
- **Harvesting** — chop trees and break rocks with the Harvest Blade for building materials.
- **The storm** — six phases that shrink the safe zone and damage anyone left outside.
- **Bots that play the game** — they drop, loot, fight, heal, build walls and run from the storm.
- **Full match flow** — title screen, hero select, drop, victory and elimination screens, stats, pause, play again.
- **Touch controls** — on-screen joystick, look drag and action buttons for phones and tablets.

## Play in the browser

```bash
npm install
npm run dev      # http://localhost:3000
npm run build    # production build in dist/
```

## Controls

### Keyboard and mouse

| Action | Control |
| --- | --- |
| Move / sprint / jump | `WASD` / `Shift` / `Space` |
| Look | Mouse (click the game to capture the mouse) |
| Fire / place piece / swing | Left mouse button |
| Aim down sights / sniper scope | Right mouse button |
| Reload | `R` |
| Weapons 1–3, pickaxe | `1` `2` `3` / `F` |
| Heal (shield cell or medkit) | `H` or `4` |
| Interact (open chest, pick up weapon) | `E` |
| Build mode | `Q` (then `1`–`4` for wall, ramp, floor, roof) |
| Cycle build material | `T` |
| Map | `M` or `Tab` |
| Pause | `Escape` |
| Drop from the bus / open glider | `Space` |

### Touch (Android app and mobile browsers)

- **Left joystick** — move. Push to the edge to sprint.
- **Drag on the right side** — look around.
- **FIRE** — shoot, place a build piece or swing the pickaxe.
- **AIM** — aim down sights or use the sniper scope.
- **JUMP** — jump; also drops from the bus and opens the glider.
- **USE** — open chests and pick up weapons.
- **BUILD** — toggle build mode; piece and material buttons appear.
- **HEAL**, **RELOAD**, **SWAP**, **MAP**, **PAUSE** — as labelled.

## Android APK

The APK is built in the cloud by GitHub Actions (`.github/workflows/android.yml`) on every push to `main`, or manually from the **Actions** tab → **Build Android APK** → **Run workflow**.

- **Download:** open the repository's **Releases** page and download `STORMFALL.apk` (also attached to each workflow run as the `stormfall-apk` artifact).
- **Install:** copy the APK to an Android 7.0+ phone or tablet, tap it, and allow installs from unknown sources when Android asks. The game runs in landscape and needs WebGL 2.
- **Package:** `com.stormfall.game` · version 1.1.0 · Capacitor 8 · minSdk 24 · targetSdk 36.
- **Updates:** every build is signed with the same stable STORMFALL release key, kept in the repository's Actions secrets (`ANDROID_KEYSTORE_BASE64` and `ANDROID_KEYSTORE_PASSWORD`). Each build gets a higher version code and installs over the old app without uninstalling. The very first build (v1.0.0) used a temporary debug key, so uninstall that copy once if Android reports a signature conflict.
- **Signing certificate SHA-256:** `746683c585e2675f5e3204b7202028ee6f1c2510e8fe734f0fe63cf4b43eddfe`

The workflow uses Node 22, JDK 21, Android SDK platform 36 and build-tools 36.0.0, runs `npm ci`, `npm run build`, `npx cap sync android` and `./gradlew assembleRelease`, then aligns and signs the APK with `zipalign` and `apksigner`, checks the certificate fingerprint, and publishes the APK to the GitHub release.

### Build locally

You need Node 20+, JDK 21 and the Android SDK (platform 36, build-tools 36.0.0):

```bash
npm install
npm run android:debug     # builds dist/, syncs Capacitor and runs ./gradlew assembleDebug
# APK: android/app/build/outputs/apk/debug/app-debug.apk
```

## Tech stack

- [Vite](https://vite.dev/) + TypeScript
- [Three.js](https://threejs.org/) (WebGL 2)
- [Capacitor](https://capacitorjs.com/) 8 for the Android shell
- Web Audio API for all sound effects and music (synthesized at runtime)

## Project layout

```
src/            game source (world, game loop, bots, building, loot, storm, HUD, menu, touch controls)
public/models/  CC0 3D models (Kenney)
android/        Capacitor Android project (icons, splash, manifest, Gradle files)
.github/        GitHub Actions workflow that builds the APK
docs/           icon used in this README
```

## Credits and licences

- 3D models: [Kenney](https://kenney.nl/) — Blocky Characters, Blaster Kit and Nature Kit (CC0 1.0).
- Fonts: Bangers and Rubik via [Fontsource](https://fontsource.org/) (SIL Open Font License 1.1).
- Everything else (code, level design, heroes, names, audio) was made for this project.
