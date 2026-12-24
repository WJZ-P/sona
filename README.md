## A League of Legends client enhancement plugin for Pengu Loader, works on all servers
<!-- PROJECT SHIELDS -->

<div align="center">

  <a href="https://github.com/WJZ-P/sona/graphs/contributors">
    <img src="https://img.shields.io/github/contributors/WJZ-P/sona.svg?style=flat-square" alt="Contributors" style="height: 30px">
  </a>
  &nbsp;
  <a href="https://github.com/WJZ-P/sona/network/members">
    <img src="https://img.shields.io/github/forks/WJZ-P/sona.svg?style=flat-square" alt="Forks" style="height: 30px">
  </a>
  &nbsp;
  <a href="https://github.com/WJZ-P/sona/stargazers">
    <img src="https://img.shields.io/github/stars/WJZ-P/sona.svg?style=flat-square" alt="Stargazers" style="height: 30px">
  </a>
  &nbsp;
  <a href="https://github.com/WJZ-P/sona/issues">
    <img src="https://img.shields.io/github/issues/WJZ-P/sona.svg?style=flat-square" alt="Issues" style="height: 30px">
  </a>
  &nbsp;
  <a href="https://github.com/WJZ-P/sona/blob/main/LICENSE">
    <img src="https://img.shields.io/github/license/WJZ-P/sona.svg?style=flat-square" alt="License" style="height: 30px">
  </a>

</div>

<br>

<!-- PROJECT LOGO -->

<p align="center">
  <a href="https://github.com/WJZ-P/sona/">
    <img src="assets/Champie_Sona_profileicon.png" alt="Logo" width="200" height="200" style="border-radius: 4px;">
  </a>
</p>

<h1 align="center">Sona</h1>

<p align="center">
  English
  ·
  <a href="README.en-US.md">English (en-US)</a>
  <br>
  <a href="#installation">Quick Start</a>
  ·
  <a href="https://github.com/WJZ-P/sona/issues">Report Bug</a>
  ·
  <a href="https://github.com/WJZ-P/sona/issues">Request Feature</a>
</p>

<!-- LYRICS -->


<p align="center">
  <a href="https://www.bilibili.com/video/BV1La4Fz1Een">
    <img src="markdown/直到最后一天.jpg" alt="Logo" width="100%" height="100%">
  </a>
</p>

<h2 align="center">

"When heartstrings intertwine &nbsp; flowers bloom through barren years &nbsp; we are together in the past and in tomorrow"

</h2>

## Table of Contents
- [Introduction](#introduction)
- [Features](#features)
- [Screenshots](#screenshots)
- [Installation](#installation)
- [Usage](#usage)
- [Notes](#notes)
- [Architecture](#architecture)
- [Project Structure](#project-structure)
- [Community](#community)
- [To Do List](#to-do-list)
- [License](#license)
- [Acknowledgements](#acknowledgements)
- [Important Notice](#important-notice)

<br>

<h2 id="introduction">Introduction</h2>

<p align="center">
  <img src="markdown/示例.png" alt="Sona plugin panel preview" width="100%">
</p>

<p align="center"><em>▲ Sona plugin panel — press F1 to open it anytime, with match history lookup, instant champion pick, teammate analysis, and much more</em></p>

<br>

<h2 id="features">✨ Features</h2>

58 features in total, grouped by category. Click a category to expand 👇

<details>
<summary><b>🎮 Match Enhancement</b> (14)</summary>

|  | Feature | Description |
|:----:|------|------|
| ⚡ | **Auto Accept Match** | Automatically accepts when a match is found, with a configurable random delay, and still lets you click Decline after accepting |
| 🎯 | **Auto Pick / Auto Ban Queue** | Configure multiple candidate champions, with unavailable ones skipped by priority; auto pick can either "pick and lock" or "hover only", and is skipped when you are autofilled in Ranked |
| 🔄 | **ARAM No-Cooldown Champion Swaps** | Removes the swap cooldown for shared-pool champions, so you can swap to a champion you want at any time |
| 🔵 | **Blue/Red Side Indicator** | Announces which side your team is on in team chat when you enter champion select |
| 📊 | **Deadweight Detector** | Looks up teammates' recent matches for the current mode, calculating win rate, KDA, and a `3.0-16.0` overall rating (Hextech ARAM uses a `1000-4000` Hextech ARAM rating instead, shown above teammate names), then assigns a team-relative tier — Thoroughbred / Top Horse / Mid Horse / Low Horse / Pure Deadweight — and posts it to chat, visible either to you only or to the whole team |
| 🌟 | **Champion Select Enhancement** | Adds 5 tiers of particle effects to teammate portraits based on win rate, shows win rate and KDA at the bottom; click a teammate's portrait to view detailed match history |
| 🔒 | **Privacy / Anonymous Mode Support** | Teammate analysis still works when names are hidden; fills in real names in champion select while keeping the client's anonymous aliases and lock markers, and syncs automatically after player swaps |
| 🏷️ | **Champion Tier Badges** | Shows OP.GG champion tier badges on the champion select grid, bench, and teammate portraits on the left (Hextech ARAM uses ARAM.GG data); the champion grid and teammate portraits are two separate toggles, both off by default |
| 📈 | **Global Match Analysis Popup** | Automatically pops up after entering a game, showing both teams' win rates, KDA, ranks and LP, and premade groups; the "Game in Progress" panel has a built-in "Match Analysis" button so you can reopen it at any time |
| 🚪 | **Champion Select Quit Button** | A quick exit button in the bottom-right corner of non-custom champion select lets you return directly to the lobby |
| 🔁 | **Auto Return to Lobby After Match** | Automatically returns to the lobby after a match while keeping your premade party; supports "Auto Queue" and "Return Only" modes, with built-in retry logic |
| 🛡️ | **Balance Buff Tooltips** | In ARAM (including Hextech ARAM), URF, One for All, Nexus Blitz, Arena, and Ultimate Spellbook, hovering a champion portrait shows that mode's balance value adjustments; data syncs automatically every week |
| 👍 | **Auto Honor** | Randomly honors teammates after a match |
| 🧩 | **Lobby Enhancement** | Click a member's portrait area in the lobby to view their match history, and see their recent win rate, KDA, and overall rating for the current mode above their banner |

</details>

<details>
<summary><b>🧠 Smart Builds</b> (6)</summary>

|  | Feature | Description |
|:---:|------|------|
| 🧰 | **OP.GG Build Recommendation Panel** | Opens from the button below skin selection after locking in; shows core items, runes, summoner spells, build trends, and favorable / unfavorable matchups for the current champion and mode; Arena and Hextech ARAM also show Hextech augment recommendations |
| 🎮 | **In-game Build View** | After entering a game, the "Game in Progress" panel has a built-in "Build Recommendations" button; switch back to the client to view this match's build |
| 🧭 | **Smart Role Recommendations** | Ranked uses your assigned role for the match, Normal automatically picks the champion's most common role, and you can also manually switch between Top / Jungle / Mid / Bot / Support in the panel |
| 🧠 | **Auto Runes & Summoner Spells** | Automatically remembers and restores runes and summoner spells you saved manually, per champion and mode; on your first game, records the final loadout before entering the game (off by default) |
| 📦 | **Auto Item Sets** | After locking in, writes Sona-managed client item sets by mode and role, sorting starter items, boots, core items, and follow-up items by win rate, while preserving your own item sets (off by default; not recommended for now, may scramble your item sets) |
| 🛟 | **Multi-mode Data Fallbacks** | Supports Ranked, Normal, ARAM, Arena, and special modes; fills in missing recommendation sections automatically using available data |

</details>

<details>
<summary><b>🔍 Match History</b> (4)</summary>

|  | Feature | Description |
|:---:|------|------|
| 🔍 | **Look Up Any Player's Match History** | Enter a Summoner Name#Tag to look up recent matches; loads 20 matches on the first page, with "Load More" to continue paging; cross-region lookup is not supported |
| 🏷️ | **Mode Filter** | Filter by game mode from a dropdown (Ranked / Normal / ARAM / Arena, etc.), using the SGP API to filter by queue |
| 📋 | **Detailed Match Reports** | Each match shows champion, KDA, items, runes, summoner spells, CS, gold, and damage; click to expand the full 10-player breakdown |
| 📎 | **Game ID Copy** | Copy the Game ID with one click for use with the replay feature |

</details>

<details>
<summary><b>👥 Social</b> (10)</summary>

|  | Feature | Description |
|:---:|------|------|
| ✏️ | **Unlock Custom Status Message** | Removes the client's restriction on editing your status message |
| 📱 | **Enhanced Availability** | Supports extra statuses such as Mobile and Invisible, and restores your last choice when the client starts |
| 🖼️ | **Custom Profile Background** | Choose from all skins as your profile background (not limited to owned skins, visible to friends), with search and paginated lazy loading |
| 🎏 | **Custom Challenge Banner** | Pick any banner on the Challenges identity page to display locally (visible only to you), including ranked banners and banners you don't own |
| 👥 | **Premade Friend Markers** | Friends in the same match are marked in the same color, so you can see at a glance who is queued together |
| ⏱️ | **Enhanced In-game Friend Status** | The friends list on the right shows in-game friends' mode and live match duration |
| 🎭 | **Rank Disguise** | Disguise the rank shown on your friends-list card (visible to friends), choose anything from Iron to Challenger, and restore your real rank in one click |
| 🚫 | **Remove Avatar Border** | Removes avatar frame decorations in one click for a clean avatar |
| 🏅 | **Remove Identity Badges** | Clears all three challenge badge display slots below your avatar in one click |
| 🧹 | **Remove Avatar** | Restores the client's default Summoner icon in one click |

</details>

<details>
<summary><b>🎨 Beautify</b> (9)</summary>

|  | Feature | Description |
|:---:|------|------|
| 🎨 | **Beautify Page** | A "Beautify" sidebar tab that brings all client visual beautification features together |
| 🖼️ | **Custom Home Wallpaper** | Supports setting images / videos from `assets` as the home background, drag and zoom to adjust the framing, and adjust blur and tint |
| 🪄 | **Wallpaper Mode and Scene Frosted Glass** | Hides the home activity center, clears the right sidebar background, and separately adjusts frosted glass strength for scenes such as mode select and the lobby |
| 🎲 | **Random Wallpaper** | Applies a random wallpaper from the home wallpaper list on client start, avoiding repeats of the last one when possible |
| 🧊 | **Friends List Frosted Glass** | Independently adjusts blur and tint strength for the right friends list and the wallpaper-mode sidebar |
| 🧭 | **Top Navbar Beautify** | Adjust navbar blur strength, and optionally hide icon separators and the bottom border |
| ↔️ | **Collapsible Friends List** | Click or drag the handle on the left side of the friends list to the right to collapse it and reveal more wallpaper; once collapsed, the handle stays at the right edge of the window, and clicking it expands the list |
| 🧑‍🎤 | **Custom Avatars** | Supports a multi-avatar list with click-to-switch; synced and displayed when both sides have Sona installed, with a local cache kept for offline friends |
| 🌈 | **Flowing Summoner Names** | Customize gradient start/end colors and angle with a smooth looping flow, synced to the friends list, lobby, and champion select |
| 📦 | **Asset Manager** | Opens the `assets` folder in one click; enter a filename to register it, extensions like `.png` / `.mp4` are optional and subfolders are supported; drag from the asset list onto the wallpaper or avatar area to use it |

</details>

<details>
<summary><b>🧰 Tools</b> (7)</summary>

|  | Feature | Description |
|:---:|------|------|
| 🎬 | **Replay Viewing** | Enter a Game ID to download or watch a match replay directly |
| 💾 | **Settings Backup / Restore** | Back up client settings (general config + hotkeys), saving multiple named snapshots per account |
| 🎁 | **Pass Reward Claiming** | Lists all pending reward choices; tick rewards to claim according to reward rules, or "Claim All" in one click |
| 🪟 | **Window Effects** | Frosted glass, acrylic, unified, mica (Win11), transparent, and other window visual effects |
| ✨ | **Global Particle Beautification** | Adds a starry particle background effect to the client |
| 🏆 | **2026 Year in Review** | Generate a yearly report in one click from the panel sidebar, switchable between three views — "All Year / Rift / Hextech ARAM": yearly persona, yearly totals, monthly footprint, signature champion, highlight moments, late-night games and your grindiest day, premade partners; the All Year summary includes mode distribution, the Rift summary includes role distribution with CS and vision, and the Hextech ARAM summary includes Hextech ARAM rating and Hextech augments |
| 🔔 | **Automatic Hot Updates** | Checks for new versions in the background after startup and downloads them automatically; press Ctrl+Enter to restart the client and take effect. Broken versions roll back automatically, and it can be disabled in Settings |
| 🔧 | **Developer Debug Panel** | A full set of LCU API debugging tools, including match history, chat, replays, builds, status message parsing, and match analysis simulation |

</details>

<details>
<summary><b>🖥️ Interface</b> (8)</summary>

|  | Feature | Description |
|:---:|------|------|
| 🏠 | **Sona Entry** | A quick entry next to the client's Play button, can be hidden in Settings (the hotkey still opens the panel when hidden) |
| ⌨️ | **Hotkey** | Press F1 (configurable F1-F5) to open / close the panel at any time |
| 🚀 | **Quick Lobby Mode** | Clicking Play skips mode selection and goes straight into the lobby for your preset queue |
| 🗂️ | **Game Mode Filter** | Hide queue entries you rarely play on the PvP page as needed |
| 🧹 | **Client UI Cleanup** | Optionally hide the home page's Teamfight Tactics and Classic mode entries, the top-right navbar labels, and the esports broadcast popup |
| 🎨 | **Restore Chromas Tab** | Restores the hidden "Chromas" sub-tab on the CN server Collection page |
| 🌐 | **Multi-language Interface** | Supports Simplified Chinese, English, and automatically following the client language |
| 🔄 | **DOM Self-healing** | Automatically restores all injected features after the client's Ember.js refreshes the DOM |

</details>

<br>

<h2 id="screenshots">🖼️ Screenshots</h2>

<details>
<summary><b>Champion Select Enhancement</b></summary>

<p align="center">
  <img src="markdown/examples/英雄选择界面增强.png" alt="Champion Select Enhancement" width="100%">
</p>

<p align="center"><em>▲ Champion select shows teammates' recent win rates, KDA, and portrait particle effects, and supports clicking a portrait to view match history.</em></p>

</details>

<details>
<summary><b>Champion Tier Display</b></summary>

<p align="center">
  <img src="markdown/examples/英雄选择T级展示.png" alt="Champion Select Tier Display" width="100%">
</p>

<p align="center"><em>▲ OP.GG tier badges shown in the champion select grid, on allied portraits, and on the bench.</em></p>

</details>

<details>
<summary><b>Build Recommendations</b></summary>

<p align="center">
  <img src="markdown/examples/配装推荐.png" alt="Build Recommendations" width="100%">
</p>

<p align="center"><em>▲ After locking in a champion, view OP.GG build, rune, and summoner spell recommendations for the current mode, with automatic role detection or manual role switching.</em></p>

</details>

<details>
<summary><b>Augment Recommendations</b></summary>

<p align="center">
  <img src="markdown/examples/海克斯推荐.png" alt="Augment Recommendations" width="100%">
</p>

<p align="center"><em>▲ Arena and Hextech ARAM show Hextech augment recommendations.</em></p>

</details>

<details>
<summary><b>Enhanced Lobby</b></summary>

<p align="center">
  <img src="markdown/examples/增强组队界面.png" alt="Enhanced Lobby" width="100%">
</p>

<p align="center"><em>▲ Recent performance is shown above the lobby banner; click a member's portrait area to open the match history panel.</em></p>

</details>

<details>
<summary><b>In-game Friend Status</b></summary>

<p align="center">
  <img src="markdown/examples/游戏中好友显示模式和时长.png" alt="In-game Friend Mode and Duration Display" width="100%">
</p>

<p align="center"><em>▲ The friends list shows in-game friends' mode and match duration in real time.</em></p>

</details>

<details>
<summary><b>Custom Profile Background</b></summary>

<p align="center">
  <img src="markdown/examples/自定义生涯背景.png" alt="Custom Profile Background" width="100%">
</p>

<p align="center"><em>▲ The profile background picker supports searching all skins, including special skins and multi-form skins.</em></p>

</details>

<details>
<summary><b>Custom Banner</b></summary>

<p align="center">
  <img src="markdown/examples/自定义旗帜.png" alt="Custom Banner" width="100%">
</p>

<p align="center"><em>▲ Locally change any banner on the Challenges identity page for a more personalized client display.</em></p>

</details>

<br>

<h2 id="installation">📦 Installation</h2>

### Prerequisites

- [Pengu Loader](https://pengu.lol/) v1.1.0 or later installed (latest recommended)

### Installation Steps

1. Go to the [Pengu Loader repository](https://github.com/PenguLoader/PenguLoader), download the latest `setup.exe` from Releases, and install it. When it opens and shows ready as in the image below, installation succeeded; you no longer need to open the program, just start LoL normally. If it asks you to choose the LoL path, select the "League of Legends" folder.

<p align="center">
<img src="markdown/pengu1.png" alt="Pengu Loader" width="70%">
</p>

2. Download the latest `sona-vX.Y.Z.zip` from this project's [Releases](https://github.com/WJZ-P/sona/releases) (**do not download the source code to use**), and extract it to get the `sona` folder. The folder should contain `index.js` and an `assets` folder. Hot updates have been supported since v1.12.0; newer versions download automatically, so you don't need to reinstall.

3. In Pengu Loader, click Plugins at the top, then click "Open plugins folder" in the bottom-right corner, and drag the whole `sona` folder in (the Loader does not support dragging files directly).

<p align="center">
<img src="markdown/path.png" alt="Plugins folder" width="70%">
</p>

4. Go back to the Loader and click "Refresh"; if you see sona checked like in the image below, installation succeeded. Then restart the client.

<p align="center">
<img src="markdown/pengu2.png" alt="Pengu Loader plugin list" width="70%">
</p>

> 💡 **Upgrading to a new version**: download the new archive and extract it directly over the old one; **do not delete the whole `sona` folder first**, otherwise the custom wallpapers, avatars, and other assets you put in `assets` will be lost too. Plugin settings are stored in Pengu Loader's DataStore and are unaffected by upgrades. Sona also checks for new versions automatically on startup and notifies you.

<br>

<h2 id="usage">🚀 Usage</h2>

1. Start the League of Legends client
2. Click the **Sona avatar icon** next to the Play button, or press **F1** (configurable to F1-F5 on the Settings page) to open the panel
3. Switch pages from the sidebar:
   - **Tools** — toggles and settings for match, build, match history, social, and interface features
   - **Beautify** — home wallpaper, frosted glass, navbar, custom avatars, flowing names, and asset management
   - **Rewards** — claim pending pass rewards
   - **Settings** — interface language, panel hotkey, hiding the entry icon, global particles, and Developer Mode
4. All settings are persisted automatically and restored on the next launch

<br>

<h2 id="notes">⚠️ Notes</h2>

1. **Pengu Loader required** — This plugin runs on top of Pengu Loader and cannot be used standalone. Please install [Pengu Loader](https://pengu.lol/) v1.1.0+ first.

2. **Client environment limitations** — The plugin runs in the League of Legends client's built-in browser and calls the LCU API directly via fetch, with no need to configure a port or token.

3. **How it works** — Client control is done through the LCU API and DOM injection, without injecting into the game process; build data uses external data sources such as OP.GG and ARAM.GG. Rank disguise only affects the friends-list card and does not affect actual ranked data.

4. **Settings backup** — Backups are stored in Sona's DataStore, isolated per account by PUUID, so they aren't lost when the client restarts.

5. **Match history** — Match history prefers the SGP API and supports filtering by queue mode; in some regions, or when the network or client state is abnormal, it falls back to the client's native API, which may still fail.

6. **Friend sync** — Custom avatars and flowing names are synced through hidden config in status messages, and are only visible to each other when both sides have Sona installed and enabled.

<br>

<h2 id="architecture">🏗️ Architecture</h2>

<details>
<summary>Click to expand</summary>

```mermaid
flowchart TD
  Client["League Client<br/>Ember.js + built-in Chromium"] --> Pengu["Pengu Loader v1.1.0+<br/>init(context) → load()"]

  subgraph Sona["Sona Plugin"]
    direction TB
    UI["React App<br/>panel UI"]
    Features["Features<br/>feature modules"]
    Injections["Injections<br/>DOM injections"]
    Hooks["Ember Hook / XHR rules<br/>mounted during init"]
    LCU["LCUManager<br/>REST + WebSocket"]
    Store["SonaStore<br/>persistent config"]
    Injector["InjectorManager<br/>self-healing DOM guardian"]
    UI --> LCU
    Features --> LCU
    Injections --> Injector
    UI & Features & Injections --> Store
  end

  Pengu --> Sona
  LCU --> LCUAPI["LCU API"]
  Features --> Ext["External data sources<br/>OP.GG · ARAM.GG · SGP match history"]
```

**Core design principles:**

- **LCUManager** — unified dual-channel REST + WebSocket management, with all LCU interactions centralized in one singleton; match history prefers SGP and falls back to the client's native API on failure
- **InjectorManager** — a single MutationObserver throttled with requestAnimationFrame re-adds injection points automatically when the client wipes them (self-healing mechanism)
- **Ember Hook** — intercepts `getEmber()` via Pengu's RCP API during `init` to modify client behavior at the component level
- **XHR rules** — request rewrite rules mounted during `init`, e.g. blocking the client's ad popup requests
- **SonaStore** — in-memory cache + DataStore persistence + change listeners, for type-safe config management
- **Feature-driven** — every feature is controlled by a store config toggle that turns it on / off automatically when the value changes
- **Lightweight i18n** — dictionary-based Chinese / English translations; `auto` mode follows the client's `html lang`

</details>

<br>

<h2 id="project-structure">📁 Project Structure</h2>

<details>
<summary>Click to expand</summary>

```
sona/
├── src/
│   ├── shell/                         # Hot-update shell: selects / runs the core, downloads new versions in the background, rolls back on crash
│   ├── index.tsx                      # Core entry (init / load lifecycle)
│   ├── App.tsx                        # Main app (sidebar + page routing)
│   ├── i18n/                          # Lightweight i18n (Chinese / English / follow client)
│   ├── data/
│   │   └── champion-balance.json      # Per-mode champion balance data (auto-synced by CI)
│   ├── lib/
│   │   ├── lcu.ts                     # LCU REST + WebSocket wrapper, SGP match history
│   │   ├── store.ts                   # Config management (DataStore persistence + change listeners)
│   │   ├── features.ts                # Feature toggle lifecycle registration
│   │   ├── features/                  # Standalone feature modules (auto accept, instant pick / ban, build recommendations, match analysis...)
│   │   │   └── beautify-client/       # Client beautification (wallpaper, frosted glass, navbar, custom avatars, flowing names)
│   │   ├── injections.ts              # DOM injection point registry
│   │   ├── InjectorManager.ts         # Global MutationObserver guardian (DOM self-healing)
│   │   ├── ember-hook.ts              # Ember component hook based on the RCP API
│   │   ├── xhr/                       # XHR request rewrite rules
│   │   ├── opgg-api.ts                # OP.GG builds / runes / tier data
│   │   ├── aramgg-api.ts              # ARAM.GG Hextech ARAM data
│   │   ├── player-strength-score.ts   # Rating algorithm for Deadweight Detector / match analysis
│   │   ├── hex-mayhem-score.ts        # Hextech ARAM "Hextech ARAM rating" scoring algorithm
│   │   ├── annual-report.ts           # Data fetching and stats for Year in Review (All Year / Rift / Hextech ARAM)
│   │   ├── champ-select-puuid.ts      # PUUID recovery in anonymous champion select
│   │   ├── image-hosting-service.ts   # Image hosting upload for custom avatars
│   │   ├── update-checker.ts          # Version update checker
│   │   ├── shell-env.ts / core-style.ts # Runtime env and style injection for the hot-updated core
│   │   ├── plugin-resolver.ts         # Plugin asset path resolution
│   │   ├── assets.ts                  # Game asset mapping (items / spells / champions / runes / queues / maps)
│   │   ├── modal.ts                   # Panel visibility + hotkey
│   │   ├── hooks.ts                   # React custom hooks
│   │   ├── logger.ts                  # Logging system
│   │   └── utils.ts                   # Utility functions
│   ├── types/
│   │   ├── lcu.ts                     # LCU API type definitions
│   │   └── sgp.ts                     # SGP match history API type definitions
│   ├── components/
│   │   ├── pages/                     # Home / Tools / Beautify / Rewards / Update / Settings / About / Debug
│   │   └── ui/                        # Shared components and modals (match history, full match details, match analysis, build recommendations, profile background, banner...)
│   └── styles/                        # Page and component styles
├── scripts/
│   └── update-champion-balance.ts     # Scrapes per-mode balance data from the Fandom LoL Wiki
├── .github/
│   └── workflows/
│       ├── release.yml                # Auto-build and publish a Release when a v* tag is pushed
│       └── update-balance.yml         # Weekly scheduled balance data sync with automatic patch releases
├── assets/                            # Static assets (Sona avatar)
├── markdown/                          # README images
├── CHANGELOG.md                       # Version changelog
├── pengu.yml                          # Pengu plugin metadata
├── pengu.d.ts                         # Pengu Loader API type declarations
├── package.json
├── tsconfig.json
├── vite.config.ts
└── LICENSE                            # AGPL-3.0
```

</details>

<br>

<h2 id="community">💬 Community</h2>

Welcome to join the community to discuss tips, report issues, or share suggestions!

<p align="center">
  <img src="markdown/group.jpg" alt="Sona community group" width="280">
</p>

<br>

<h2 id="to-do-list">📝 To Do List</h2>

- [ ] **Match data dashboard** (real-time statistics)

<details>
<summary>Completed (32)</summary>

- [x] **Auto Accept Matches**
- [x] **ARAM No-Cooldown Champion Swaps**
- [x] **Auto Pick / Auto Ban Champion Queue** (skips unavailable champions by priority)
- [x] **Deadweight Detector** (automatic match lookup + overall rating + team ranking + chat post)
- [x] **Champion Select Portrait Particle Effects** (5-tier win rate visual feedback)
- [x] **Match History System** (paginated loading + mode filter + full match details)
- [x] **Auto Runes & Summoner Spells** (auto remember and restore per champion and mode)
- [x] **Auto Item Sets** (writes recommended item sets by mode and role; not recommended for now)
- [x] **OP.GG Build Recommendation Panel** (items / runes / summoner spells / Hextech augments / matchups, viewable in-game too)
- [x] **Custom Profile Background** (all-skin picker)
- [x] **Custom Challenge Banner**
- [x] **Premade Friend Markers** (color grouping for friends in the same match)
- [x] **Enhanced In-game Friend Status** (mode + live match duration)
- [x] **Lobby Enhancement** (click avatar for match history + recent performance)
- [x] **Rank Disguise**
- [x] **Replay Download & Viewing**
- [x] **Settings Backup / Restore** (general config + hotkeys, persisted in DataStore)
- [x] **Enhanced Availability** (mobile / invisible + persisted restore)
- [x] **Global Particle Beautification**
- [x] **Global Match Analysis Popup** (both teams' win rate / KDA / rank and LP / premade groups + in-client button)
- [x] **Auto Return to Lobby After Match** (auto queue / return only + keep premade party + retry logic)
- [x] **Balance Buff Tooltips** (hover display of balance value adjustments in six special modes + weekly auto-sync)
- [x] **Teammate Analysis in Privacy / Anonymous Mode** (anonymous identity matching + real nickname backfill + sync on swaps)
- [x] **Smart Role Builds** (assigned role in Ranked / champion's common role / manual switching)
- [x] **Quick Exit in Champion Select and Blue/Red Side Indicator**
- [x] **Quick Lobby and Game Mode Filter**
- [x] **Pass Reward Claiming** (tick as needed + claim all in one click)
- [x] **Client UI Cleanup** (hide Teamfight Tactics / Classic mode / right navbar labels / esports broadcast popup)
- [x] **Client Beautification** (home wallpaper / random wallpaper / frosted glass / navbar / custom avatars / flowing names)
- [x] **Friends-visible Custom Avatars** (image hosting upload + zero-width character status sync + offline cache)
- [x] **Multi-language Support** (Simplified Chinese / English / automatically follow client language)
- [x] **Self-healing DOM Injection**

</details>

<br>

<h2 id="license">📄 License</h2>

This project is licensed under AGPL-3.0. See [LICENSE](https://github.com/WJZ-P/sona/blob/main/LICENSE) for details.

<br>

<div align="center">

Made by **WJZ_P** with love ❤

</div>

<br>

## 🐧 LINUX DO

This project supports the [LINUX DO](https://linux.do) community.

<br>

<br>

<h2 id="acknowledgements">💝 Acknowledgements</h2>

Sona wouldn't be where it is today without the selfless open-source work of these predecessors. Only by standing on the shoulders of those who came before can I see further. My sincere thanks to these projects — I've learned so much from their code, and I'm truly grateful to everyone ~ ₍ᐢ..ᐢ₎♡

- [**BakaFT / BetterTencentLCU**](https://github.com/BakaFT/BetterTencentLCU)
- [**imunproductive / upl**](https://github.com/imunproductive/upl)
- [**BakaFT / CustomHookLoader**](https://github.com/BakaFT/CustomHookLoader) 
- [**nomi-san / balance-buff-viewer**](https://github.com/nomi-san/balance-buff-viewer) 
- [**LeagueAkari / LeagueAkari**](https://github.com/LeagueAkari/LeagueAkari) 

Every commit, every comment, every clever design is a precious gift our predecessors left to the community. Sona is just a humble learner, and will keep giving back by open-sourcing what it learns in the future. Thanks to every contributor ✨

<br>

<h2 id="important-notice">📢 Important Notice</h2>

> Due to the special nature of this project, it **does not accept sponsorship of any kind** ᕙ(⇀‸↼‶)ᕗ
>
> Nor does it **accept Pull Requests** (｡•́︿•̀｡)
>
> Suggestions and feedback are very welcome, though! Feel free to speak your mind in [Issues](https://github.com/WJZ-P/sona/issues) ~ ₍ᐢ..ᐢ₎♡

<br>

## If you find it useful, please give it a ⭐ to show your support! ٩(◕‿◕｡)۶

## ⭐ Star History

[![Stargazers over time](https://starchart.cc/WJZ-P/sona.svg?variant=adaptive)](https://starchart.cc/WJZ-P/sona)
