# Changelog

All notable changes to this project are documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/zh-CN/1.0.0/), and this project adheres to [Semantic Versioning](https://semver.org/lang/zh-CN/).

---

## [1.16.1] - 2026-12-18

### 🐛 Bug Fixes

- **Nickname effects** — Fixed an issue where effects could fail to appear on the top-right of the home page and on lobby nameplates. Effects now follow player identity when slots are swapped, and stale effects are cleared.
- **Year in Review** — Missing match data no longer aborts the entire report. When the start time is missing, the match creation time is used as a fallback; matches whose year cannot be determined or that lack key data are skipped while the rest are still tallied.

---

## [1.16.0] - 2026-12-17

### ✨ Added

- **16 nickname effects** — Under "Beautify → Summoner Name Effect", in addition to Flow, you can now choose effects such as Grain, Glitch, Spectrum, and Code rain.
- **Live preview and color schemes** — Hover to preview with your own nickname, click to apply. Added 6 preset color schemes; you can adjust gradient angle, speed, and the intensity of each effect, and reset everything with one click.

### ✨ Improved

- **Backward-compatible nickname config** — Existing gradient colors and angles are preserved. Effect parameters keep using status message sync: when friends can read the status message, the new version shows the full effect and older versions show the basic gradient.

---

## [1.15.2] - 2026-12-14

### 🐛 Bug Fixes

- **Popups stuck loading and close button unresponsive** — When the client is opened while a game is in progress, the client rebuilds the whole page during startup, which could replace a match analysis popup that had just appeared with a "fake" copy: it stayed on "Analyzing match data…" and clicking X did nothing. Popups now detect this automatically, swap back to the real popup, and remove the fake one. The unresponsive "Got it" button on the update notes popup had the same cause and is fixed as well.

---

## [1.15.1] - 2026-12-13

### ✨ Improved

- **Match analysis shows LP** — The match analysis panel that pops up in game now shows exact LP after the tier, e.g. "Master 356 LP Solo/Duo", so Master, Grandmaster, and Challenger players no longer need to check their score on the home page. To fit the LP, queue names are shortened (Solo/Duo / Flex) and the tier column is slightly wider.
- **Faster Year in Review** — With many matches, multiple pages are now fetched at the same time, noticeably reducing the wait for the first full-year report.
- **Lighter and smoother** — The Sona icon in the panel now uses a smaller image format, reducing the plugin size by about 230 KB; rapid settings adjustments are now coalesced into a single local config write to reduce stutter.

### 🐛 Bug Fixes

- **Match analysis tier display** — When Solo/Duo and Flex were in the same tier, the lower division was shown (e.g. Diamond IV instead of Diamond I); for red-side players, overly long tier text was cut off at the beginning, and is now truncated with an ellipsis at the end.

---

## [1.15.0] - 2026-12-09

### ✨ Added

- **2026 Year in Review** — "2026 Hextech ARAM Recap" has been upgraded to "2026 Year in Review", with three scopes you can switch between at the top of the page:
  - **Full Year**: all Normal matches this year, with a "Mode Breakdown" showing how many games you played and your win rate in each mode;
  - **Rift Recap**: Summoner's Rift Ranked, Normal, and Swiftplay (excluding Co-op vs. AI), with "Role Breakdown", CS/min, average vision score, plus two highlights: "Most CS" and "Highest Vision";
  - **Hextech ARAM Recap**: the same as before, with Hextech ARAM rating and Hextech augments.
  - The yearly persona wording now varies by scope, and the Rift scope adds "Vision Master"; each match is judged by the standard of its own mode, so a Full Year report mixing several modes is judged accurately.
  - Full Year and Rift share a single match fetch, so switching from one to the other after viewing is almost instant; switching scopes while loading automatically cancels the previous request. With many matches, the first Full Year generation may take a few dozen seconds.

### ✨ Improved

- **Year in Review experience** — The scope switcher is sticky, so you can switch even when scrolled to the middle of the report; if "Regenerate" fails midway, reports already generated for other scopes are no longer lost; layout is more even when highlight cards don't fill complete rows.

---

## [1.14.1] - 2026-12-08

> 💡 We recommend **updating manually once** (download the installer and replace the `sona` folder). You can keep using it without updating and will still receive hot updates, but new versions may take up to half a day longer to reach you.

### 🐛 Bug Fixes

- **Hot updates occasionally took half a day to arrive** — Previously, new versions were detected from the main-branch manifest on jsDelivr, and jsDelivr caches "which commit main points to" for up to about 12 hours, so when two releases came close together you kept getting the old version. Now the latest released version number is queried from GitHub first, then the manifest for that version is read, so the next client launch after a release picks it up; if GitHub is unreachable, it falls back to the previous method automatically. This logic lives in the plugin "shell", so it only takes effect after a manual update.

---

## [1.14.0] - 2026-12-07

### ✨ Added

- **2026 Hextech ARAM Recap** — The panel sidebar now has "2026 Hextech ARAM Recap": one click browses all your Hextech ARAM matches this year and generates an annual report:
  - **Yearly persona**: picks the most standout trait from your data, such as "Walking Artillery", "Abyss Squatter", "Chief Abyss Medic", "Mayhem Employee of the Year", "Night Watch of the Abyss";
  - **Annual bill**: total games, total time, win rate, average Hextech ARAM rating, plus total kills, damage, damage taken, healing, and gold;
  - **Monthly footprint**: games played and won each month, plus monthly average Hextech ARAM rating;
  - **Signature champion and favorite Hextech augment**: your most-played champion and augment, plus the win-rate king and lucky augment;
  - **Highlight moments**: highest damage, most kills, highest healing, most damage taken, longest match, highest Hextech ARAM rating;
  - **Fun stats**: latest late-night game, most hardcore day, longest win / loss streak, pentakills, and your premade partner.
  - Data is aggregated locally only; with many matches it may need to page through dozens of pages and take a dozen or so seconds.

### ✨ Improved

- **Redesigned update notes popup** — Height now adapts to content, so it's a compact dialog when there's little to show; margins are added on all sides, "Got it" sits centered directly below the content, and the scrollbar now matches the overall dark-gold style.

---

## [1.13.3] - 2026-12-07

### ✨ Improved

- **"Streamer Mode" renamed to "Anonymous Mode"** — For players whose identity is hidden in match analysis, the label now reads the more accurate "Anonymous Mode" instead of "Streamer Mode".

---

## [1.13.2] - 2026-12-03

### 🐛 Bug Fixes

- **Popups visible but unclickable** — When the client is starting up, switching views, or in game, a transparent layer can sit on top of Sona popups and swallow all clicks, making "Got it" and the top-right X on update notes unresponsive (match analysis and other popups could be affected too). Popups now check at the very first point a click passes through: if the click lands on a popup button but is intercepted by another layer, they trigger the button on the user's behalf and swallow the subsequent stray click to the client; the popup z-index is also raised to the top.
- **Update notes could pop up repeatedly** — Added a global guard so they appear at most once per launch.

---

## [1.13.1] - 2026-12-03

### ✨ Added

- **Update complete notice** — On the first launch after a hot update (or manual install of a new version), a popup automatically tells you which version you've updated to and lists the changes from each version in between, so you no longer have to dig through the Release page.

---

## [1.13.0] - 2026-12-03

### ✨ Added

- **Collapsible friends list** — A handle is added to the left of the friends list: click it or drag right to slide the whole friends list out of the window and reveal more wallpaper; once collapsed, the handle sits at the right edge of the window, and clicking or dragging left expands it again. The list follows the pointer while dragging; releasing past 25% of its width commits the toggle, otherwise it snaps back. It only translates without resizing, so the client's internal layout isn't disrupted; the collapsed state is remembered across restarts.
  - ⚠️ This feature is **off by default**; open the Sona panel (default hotkey F1) and enable it manually under **Beautify → Client Beautify → Collapsible Friends List**.

---

## [1.12.1] - 2026-11-27

### 🐛 Bug Fixes

- **Auto ban still required manually clicking a champion to trigger** — Sona already recognized its turn when the ban phase began, but also consulted the client's `disabled-champion-ids` when picking a target. That list is what the client uses to gray out champion tiles and changes with local selection state, so at the start of the ban phase it included champions that were actually bannable until the player clicked a champion to refresh it. It now matches League Akari's rules, considering only the server's bannable list plus "already banned / pre-picked by a teammate".
- **Auto ban logs didn't show concrete values** — The client log file records only format strings, not arguments; key logs now write champion IDs and phases directly, and when there is temporarily no bannable target, the reason each candidate was excluded is also logged.

---

## [1.12.0] - 2026-11-22

> ⚠️ This is the first version with hot update support and requires a one-time manual install; later versions will download automatically in the background.

### ✨ Added

- **Plugin hot update** — Checks for a new version in the background 3 seconds after the client starts: if the version is unchanged, nothing is done and only a ~100-byte version manifest is fetched; if there is a new version, it is downloaded (~480 KB), verified with SHA-256, and saved. Press Ctrl+Enter to restart the client and apply it — no more manually downloading installers.
  - The plugin is split into a "shell" (`index.js`) and "core" (`core.js`): the shell synchronously runs the downloaded new core at startup, or otherwise the bundled core shipped with the plugin; startup doesn't depend on the network, so it works offline as usual.
  - If the new version errors on startup, or fails to finish starting twice in a row, it is automatically blocklisted and falls back to the bundled version.
  - The settings page adds an "Auto hot update" toggle (on by default) and shows the currently running version and its source; when enabled, the "Download new version" prompt no longer appears.
  - Styles are now bundled into the core, and `index.css` is no longer included in the installer.
- **Online champion balance data updates** — Fetches the latest mode balance data from jsDelivr on every client start, falling back to bundled data if unavailable; once the Wiki is updated, the latest values appear without waiting for a release.

### 🐛 Bug Fixes

- **Ranked auto ban required manually clicking a champion to trigger** — Ranked has a ~12-second "pre-selection intent" phase before bans, during which the server's current action group is already the ban group but ban submissions are rejected; a failed submission left the hover on the target champion, and the client counted its own hovered champion as unbannable, so once the actual ban phase began it waited until the player clicked another champion. Bans are no longer submitted during pre-selection, and your own hovered champion is no longer treated as unbannable. Custom drafts have no pre-selection phase, which is why they always worked before.
- **Auto ban detection re-ran repeatedly in no-ban modes** — In modes like ARAM and blind pick, every champion-select event re-ran the detection and printed logs; now it isn't repeated once handled for the same match.

---

## [1.11.2] - 2026-11-21

### 🐛 Bug Fixes

- **Hide TFT on home page stopped working** — Starting with client 16.23, the class of the TFT entry in the top navbar changed from `menu_item_navbar_tft` to the localized name `menu_item_云顶之弈`, so the toggle stopped working. Both classes are now matched, so it can be hidden on old and new clients alike.

---

## [1.11.1] - 2026-11-18

### 🔄 Auto Update

- **Champion balance data update** — Synced the latest mode balance values from the Fandom LoL Wiki (175 champions total, covering ARAM / URF / One for All / Nexus Blitz / Arena / Ultimate Spellbook)

---

## [1.11.0] - 2026-11-16

### ✨ Added

- **Hextech ARAM rating** — A player skill rating exclusive to Hextech ARAM, ranging from 1000 to 4000 with an average of 2500. Hextech augments inflate absolute numbers like damage and healing differently each game, so every metric is only compared against the other players in the same match: contribution (the strongest of damage / damage taken / utility channels, independent of champion role), participation, survivability, KDA, and pushing are combined into a single-match performance, normalized across all 10 players, adjusted for win/loss, time-decay weighted across matches, and shrunk toward the average based on games played so a few matches can't skew the score. Early surrenders, matches with AFK teammates, and overly short matches are excluded.
  - In Hextech ARAM, the Deadweight Detector now ranks and displays by Hextech ARAM rating, e.g. `F1: 🏇 High|WR55.0%|KDA3.25|Hex2333`; other modes still use the overall rating.
  - During champion select, Hextech ARAM rating is shown above teammates' names on the left, colored by rating tier.

### ✨ Improved

- **Independent toggles for champion tier badges** — Tier badges are split out of "Champion Select Enhancements" into two independent toggles by location, both off by default: "Champion Grid Tier Badges" controls badges on the champion list, champion cards, and the top-left of bench avatars, while "Teammate Tier Badges" controls badges on teammate avatars on the left. Users who previously relied on "Champion Select Enhancements" to show badges will need to enable them manually after upgrading.

### 🐛 Bug Fixes

- **Auto ban only triggered after clicking a champion** — It previously relied solely on the ban action's `isInProgress` to tell whether it was its turn, but the client itself doesn't read that field. It now follows the same rule as the client: in the `BAN_PICK` phase, the first action set with an unfinished action is the current action group, and banning starts directly when it's Sona's turn.
- **Build recommendation close button pushed out of the panel** — When the title bar had too much content, the top-right close button overflowed and was clipped by the panel. The close button now always stays at the far right; when space is tight, the champion name yields width and shrinks its font size, only truncating when still too long at the minimum size.
- **"Claim Selected" stayed grayed out** — The rewards page shows all reward groups flattened, so you couldn't tell which rewards belonged together or how many each group required; when a group required multiple picks and only one was checked, the button stayed disabled with no explanation. It is now clickable whenever anything is checked: groups meeting their required count are claimed normally, and groups that don't are shown how many are required and how many are selected. Also fixed stale selections lingering after the list refreshed live, which inflated the "Selected (N)" count.

---

## [1.10.0] - 2026-10-17

### ✨ Added

- **Hide Classic mode on home page** — A new toggle on the Tools page hides the Classic mode entry in the top navbar, using the same implementation as "Hide TFT on Home Page"; turning it off restores it immediately.
- **Claim all rewards in one click** — A "Claim All" button is added to the left of the refresh button on the pass rewards page, claiming every pending reward at once without checking each one.

### ✨ Improved

- **Runes/spells and build items split** — The former "Smart Build & Runes & Summoner Spells" is split into two independent toggles: "Auto Runes & Summoner Spells" and "Auto Item Sets". You can use rune memory alone without touching item sets. Auto Item Sets is a brand-new toggle, off by default for everyone (not recommended yet, as it may scramble builds); the runes toggle keeps the existing setting, so users who had it on are unaffected and new users have it off by default.
- **Deadweight Detector** — "Analyze Team Strength" has been renamed to "Deadweight Detector"; functionality is unchanged.

### 🐛 Bug Fixes

- **Match analysis popup couldn't be closed** — The user's intent to close it manually wasn't recorded before: disconnecting and reconnecting mid-game goes through `InProgress → Reconnect → InProgress`, and on returning to InProgress both duplicate-popup guards had been cleared, so the popup immediately popped back up. The close intent is now remembered per gameId, so it won't auto-open again for that match (the embedded "Game Analysis" button can still open it manually). The close path is also hardened: the close button attaches a native capture listener in addition to React events so the client's click handling can't swallow it; popup unmount no longer relies entirely on the exit animation's `animationend`, with a forced unmount fallback if the animation never plays.
- **Match analysis spinning forever** — The query chain previously had no timeouts: when the client first enters a game, LCU may be bogged down by the main process launching the game, and SGP match history is an external request; any request hanging would keep the whole analysis from ever finishing, leaving the UI at "Analyzing match data..." with no error. A single player's query now falls back to placeholder data on timeout (without holding up the other nine), and the overall analysis has a global timeout that shows a message and a "Retry" button.
- **Hide right navbar text stopped working after restart** — At client startup, each plugin's nav items register asynchronously one by one, and each registration makes Ember destroy and rebuild the entire right navbar; the old implementation only marked the container once and did nothing afterward, so the text became visible again after rebuilds (requiring toggling off and on to restore). Now text nodes are rechecked on every DOM mutation, and global CSS hides newly created nodes directly.

---

## [1.9.2] - 2026-10-07

### 🔄 Auto Update

- **Champion balance data update** — Synced the latest mode balance values from the Fandom LoL Wiki (175 champions total, covering ARAM / URF / One for All / Nexus Blitz / Arena / Ultimate Spellbook)

---

## [1.9.1] - 2026-09-10

### 🔄 Auto Update

- **Champion balance data update** — Synced the latest mode balance values from the Fandom LoL Wiki (175 champions total, covering ARAM / URF / One for All / Nexus Blitz / Arena / Ultimate Spellbook)

---

## [1.9.0] - 2026-08-27

### ✨ Added

- **Remove identity badges in one click** — A new shortcut button on the Tools page clears all three challenge badge slots below the avatar at once, restoring a clean look to the identity card.
- **Hide Sona icon** — A new entry icon toggle on the Settings page hides the Sona avatar next to the Play button; when hidden, the panel can still be opened with the configured hotkey.

### ✨ Improved

- **Ranked autofill protection** — Auto Pick now detects autofill by combining the champion select autofill flag, assigned role reason, and queue role preferences; once autofill is confirmed, auto pick and lock are skipped to avoid picking a champion for the wrong role.
- **Game mode layout optimization** — 
- **Smart asset name import** — Custom assets can now omit the file extension; if loading the full path fails, common image and video extensions are tried automatically, and stale historical assets show a clear warning.

### 🐛 Bug Fixes

- **Auto ban not working**
- **Hextech ARAM data source adaptation** — Adapted to ARAM.GG's new JSON data API, restoring per-champion Hextech recommendations, overall win rate, and tier
- **First save of smart config** — Records the final runes and summoner spells for a new "champion + mode" before entering a game, fixing the issue where they weren't saved unless manually modified

---

## [1.8.0] - 2026-8-3 

### ✨ Added

- **Role selector for build recommendations** — The build recommendation panel adds a dropdown for Top, Jungle, Mid, Bot, and Support, so you can manually switch the recommended build for the current champion at any time.
- **Enhanced anonymous teammate names** — During champion select, teammates are shown as "real name (client anonymous codename)" with a lock icon, and this stays in sync after slot swaps.

### ✨ Improved

- **Automatic role for build recommendations** — Ranked uses the role assigned to the player in the current match first; other Summoner's Rift modes automatically pick the champion's most common role instead of always showing Mid builds.
- **Player rating system upgrade** — Now analyzes only match history for the current game mode, with a secondary local queue check; the rating range is adjusted to `3.0～16.0`, widening the gap between strong and weak players.
- **Flowing gradient nicknames in friends list** — The friends list now parses Sona nickname config from friends' status messages and syncs each friend's gradient effect by friend ID, PUUID, summoner ID, or display name.
- **Anonymous mode match analysis** — Restores anonymous PUUIDs from champion select and uses obfuscated identifiers to match teammates reliably, supporting match history lookup, rating, and slot-swap sync.
- **Anonymous player identity backfill** — Completes Riot IDs via the real PUUID; even if the match history request fails, the match history popup title keeps the correct name.
- **Match analysis readability** — Brightened the win/loss background colors for the last five games, and changed the premade marker from `A/B` to `Team A/Team B`.

### 🐛 Bug Fixes

- **Match analysis popup couldn't be closed** — Fixed the both-teams analysis panel being blocked by high-level client UI, the close button not working, and the popup reopening after async requests finished.
- **Nickname color bleed in champion select** — Fixed non-friends wrongly inheriting other Sona users' gradient nicknames after Ember reused player name nodes; identity is now bound to the current champion-select session and slot order, and old styles on reused nodes are cleaned up promptly.
- **Auto ban intermittently failing** — Now listens to both game phase and champion-select session, with ban result read-back, two-step submission fallback, reconnect retry, and live config reload.
- **Missing items in special mode builds** — Fixed local builds showing only boots or empty item icons after ARAM.GG's page structure changed.

---

## [1.7.0] - 2026-07-22

### ✨ Added

- **Top navbar beautification** — Adjustable navbar background blur strength, plus options to hide icon separators and the bottom border.
- **Flowing gradient summoner names** — Customizable gradient start/end colors and angle; config syncs through a compact zero-width status message backward-compatible with old avatar data, and works in friends list, lobby, and champion select slot swaps.


### 🐛 Bug Fixes

- **Remove avatar frame** — Switched to the currently available LCU endpoint to restore the default avatar frame.
- **Auto item sets generated repeatedly** — Fixed champion select rewriting the full LCU item set on every run even when recommendations hadn't changed, which caused the game directory `Game/Config/Champions` to accumulate large numbers of `RIOT_ItemSet_N.json` files for the same champion; identical content is now skipped, and duplicate Sona-managed item sets are cleaned up when there are real changes.
- **Background lingering after disabling wallpaper mode** — Disabling wallpaper mode now immediately unmounts the custom image or video background under the viewport, removes background styles, and unregisters the DOM self-heal task, while restoring the native background that wallpaper mode had cleared; re-enabling still uses the previously selected wallpaper.
- Fixed custom avatars failing to sync.

## [1.6.1] - 2026-06-30

### 🐛 Bug Fixes

- Fixed removing the avatar frame not working.

---

## [1.6.0] - 2026-06-19

### ✨ Added

- **Claim pass rewards selectively** — You can now check and claim rewards on demand on the pass rewards page instead of only claiming everything at once, making it easy to skip unwanted rewards.

---

## [1.5.1] - 2026-06-10

### 🔄 Auto Update

- **Champion balance data update** — Synced the latest mode balance values from the Fandom LoL Wiki

### 🐛 Bug Fixes

- **Accept-then-decline broken** — Fixed the accept-match-then-decline feature not working on a cold client start.
- **Offline status now persists** — Fixed the client forcing players back to online when entering a game after they manually switched to "Invisible"; Invisible now stays until the player manually switches back.

---

## [1.5.0] - 2026-06-07

### ✨ Added

- **Close esports live popups** — On by default; automatically removes the official esports live overlay in the bottom-right of the client.
- **Frosted glass for mode select / lobby scenes** — Wallpaper mode adds adjustable frosted-glass blur and tint for scenes, making custom wallpapers show through more softly in mode select, lobby, and similar screens.
- **Quick lobby** — Clicking the Play button automatically enters the preselected mode.

### ✨ Updated

- **Accept-then-decline upgrade** — Declining after accepting a match is now supported
- **EU SGP match history compatibility** — Added EUN1 / EUNE / EUN and regional issuer fallback mappings, improving SGP match history lookup failures for EU players.
- **Custom asset path compatibility** — Importing assets now accepts pasted absolute paths containing `sona/assets`, converting them automatically to relative paths the plugin recognizes.
- **Bilingual README** — Updated the Chinese README and added an English README, documenting recent features such as beautification, custom avatars, accent colors, and localization.
- **API key pool** — Added multiple API keys for custom avatar uploads so a single key doesn't get rate-limited.

### 🐛 Bug Fixes

- **Background conflicts in wallpaper mode** — Wallpaper mode now clears images inside the mode select / lobby and Profile background switchers and removes other backgrounds that could cover the custom wallpaper.
- **Online status icon position** — Fixed the status icon showing a black background or being offset on some light backgrounds after unlocking the status switcher.
- **Arena custom avatars** — Fixed custom avatars not showing on Arena cards
- **Custom avatar restore** — Fixed some patched avatar elements not reverting to the default display after deleting all custom avatars, and fixed sync failures.
- **Custom avatar offline cache** — Fixed custom avatar cache being wrongly cleared when a friend is offline with an empty status message, causing avatars to revert.

---

## [1.4.0] - 2026-05-19

### ✨ Added

- **Client beautification page** — A new "Beautify" tab in the sidebar centralizes client visual customization features.
- **Custom asset management** — The Beautify page adds an assets directory entry supporting manual input of relative `assets` paths and image previews.
- **Custom avatar replacement** — After configuring an image in the avatar section of the Beautify page, it replaces avatars in the right-hand friends list, lobby, and personal Profile page.
- **Release package asset directory** — Release archives now include an `assets` folder and bilingual Chinese/English instructions, making it easier to add custom avatars, backgrounds, icons, and other assets.
- **In-game build recommendation entry** — After entering a game, a "Build Recommendations" button is provided on the client's in-progress page to reopen the current champion's recommendations in a popup.
- **Custom avatars** — Custom avatars are supported and visible to friends.
- **Home page wallpaper** — Added custom wallpapers.
- **Localization** — Added Simplified Chinese and English UI text, switchable manually on the Settings page.

### 🐛 Bug Fixes

- **Abnormal match filtering** — The rating system and recent performance stats now skip early-surrender matches and matches with AFK teammates, preventing outliers from skewing win rate, KDA, and overall rating.
- **Outside-click detection for popups** — Fixed the popup closing when pressing outside it, dragging inside, and releasing.
- **ARAM champion swap config restore** — Fixed smart runes and summoner spells not restoring for the new champion after swapping champions post-lock in ARAM / Hextech ARAM.
- **Custom avatars in friends list** — Fixed custom avatars applying only in the hovercard while friends list cards weren't replaced correctly.
- **Custom banner wrongly applied** — Fixed your own custom banner sometimes appearing when viewing another player's Profile.

---

## [1.3.2] - 2026-05-18

### ✨ Added

- **Profile background position memory** — Reopening the background picker now scrolls automatically to the currently applied background skin, so you can continue browsing from where you left off.

### 🐛 Bug Fixes

- **Smart summoner spell save/restore** — Fixed summoner spells not being saved and restored independently in rune-less modes such as Hextech ARAM.

---

## [1.3.1] - 2026-05-17

### ✨ Improved

- **More build recommendations shown** — Core items, rune setups, and summoner spell recommendations are expanded from the top 3 to the top 5.

### 🐛 Bug Fixes

- **Duplicate smart rune pages** — Fixed auto rune restore not reusing an existing `- Sona` rune page, causing duplicate Sona rune pages of the same type.
- **Duplicate Sona item sets** — Fixed auto-writing item sets creating multiple `[Sona]` item sets for the same champion; now only one Sona item set is kept and overwritten per champion.

---

## [1.3.0] - 2026-05-17

### ✨ Added

- **OP.GG build recommendation enhancements** — Added champion select recommendations for items, runes, summoner spells, and augments.
- **Champion select enhancements** — Added champion tier badges, T-tier indicators on avatar pre-pick/lock, and unified these displays under the "Champion Select Enhancements" toggle.
- **Custom challenge banner** — A local banner picker on the Challenges identity page lets you change all banners, visible only to yourself.
- **Remove avatar** — Added one-click restore to the client's default summoner avatar.
- **Update reminder** — Checks for new versions on startup, shows update notes in the panel, and notifies via the entry button and client notifications.
- **Smart builds, runes, and summoner spells** — After locking a champion, automatically syncs item sets by champion and mode, and remembers and restores rune and summoner spell configs the player manually saved.
- **OP.GG item set writing** — Automatically generates Sona-managed client item sets, recommending starter items, boots, core items, and follow-up items sorted by win rate.
- **Insta-lock / auto ban champion queue** — Insta-lock and auto ban support multiple candidate champions, automatically skipping unavailable ones and trying the next by priority.
- **Enhanced in-game friend status** — The right-hand friends list can show the mode and live match duration of friends in game.
- **Lobby page improvements** — In the lobby, clicking the lower half of a member's identity area opens that player's match history panel; banners show recent performance.

### 🐛 Bug Fixes

- **Champion select data misalignment** — Fixed win rate/KDA and avatar-click match history staying bound to the old slot after players swapped.
- **Premade friend markers not showing the first time** — Fixed this bug.
- **Settings backups disappearing after restart** — Fixed backed-up settings not showing after a client restart.
- **Custom Profile background** — Fixed custom Profile backgrounds missing Mythic-tier skins.

## [1.2.0] - 2026-04-28

### ✨ Improved

- **Per-account custom status messages** — Status message data is now stored keyed by puuid, so switching accounts keeps each account's own status message independently. puuid is fetched once as an asset when the plugin loads and doesn't change for the lifetime of the session

### 🐛 Bug Fixes

- **Teammate balance tooltips not showing on the left side of champion select** — Fixed `extractChampionIdFromWrapper` failing to extract championId in the allied team area: in the client DOM, `.champion-icon-container` itself has no `background-image`; the icon is actually on the child `.portrait-icon`. It now looks for the `background-image` containing `champion-icons` in child elements

---

## [1.1.2] - 2026-04-26

### 🐛 Bug Fixes

- **SGP server ID parsing failure made match history unavailable** — Fixed the following three issues:
  - CN server Regions I–V (NJ100/GZ100/CQ100/TJ100/TJ101, etc.) have issuers without `k8s`, so the old regex's hardcoded `-k8s-` never matched and SGP queries always failed
  - On non-CN servers, the issuer subdomain doesn't match the SGP server key (e.g. `EUW1` → `EUW`, `RU1` → `RU`), so missing mappings caused lookup failures
  - There was no fallback when issuer parsing failed; added a fallback that gets the server ID from the `platformId` field of `/lol-chat/v1/me`
- **Streamer mode player names shown as "Unknown"** — In streamer mode, the real puuid is available to look up summonerInfo; names now display correctly
- **No response when hovering some champions in balance adjustment tooltips** — The old implementation mapped DOM positions using `myTeam` array indices, but the orders didn't always match; it now extracts championId directly from the DOM element on hover and looks up data in real time, completely eliminating index misalignment

---

## [1.1.1] - 2026-04-26

### 🐛 Bug Fixes

- **Champion balance adjustment tooltips broken on first launch** — Fixed this issue.

---

## [1.1.0] - 2026-04-26

### ✨ Added

- **Restore chroma tab on CN server** — Restores the "Chroma" sub-tab hidden on the CN server in the Profile Collection page, on by default
- **Champion balance adjustment tooltips** — When playing modes with balance adjustments (ARAM, URF, One for All, Nexus Blitz, Arena), hovering over a champion portrait shows that champion's numeric adjustments in the current mode (damage dealt, damage taken, healing, shielding, attack speed, ability haste, etc.)
- **Random delay for auto accept** — When "Auto Accept" is enabled, you can configure an extra random delay range (in milliseconds, up to 15000 ms) to wait a short random time before accepting
- **Blue/red side notice** — On entering champion select, posts a separate chat message telling whether this match is blue or red side (split out from "Analyze Team Strength")
- **Team strength analysis & blue/red side notice visibility** — "Analyze Team Strength" and "Side Indicator" gain a visibility option: "Only me" or "Visible to team", defaulting to "Only me"
- **Hide TFT entry** — Hides the Teamfight Tactics entry on the client home page, including the top navbar and game mode card
- **Hide right navbar text** — Hides text labels in the home page's right navbar, keeping only icons for a cleaner look
- **Faster match history** — Optimized the match history query API for faster lookups
- **Global team strength analysis popup** — After entering a game, a popup automatically shows both teams' strength analysis, including win rate, KDA, tier, and premade groups;
- **Auto return to lobby after match** — Automatically returns to the lobby after a match, preserving premade party structure; supports two modes: "Auto queue" (recreate lobby + auto start matchmaking) and "Return to lobby only"; queue mode has 15 built-in retries to handle teammates not being ready


### 🐛 Bug Fixes

- **Stale KD data under teammate avatars in champion select** — After leaving champion select, the previous match's win rate/KDA overlay wasn't properly removed; it now holds references to the injected DOM nodes and cleans them up directly when leaving champion select, no longer relying on querySelector
- **Microphone occasionally muting itself while playing** — Related to Sona rewriting "online status" during matches; these settings are no longer touched while in game, in champion select, or on the end-of-game screen
- **Match data misaligned in streamer mode** — With streamer mode enabled, teammates' puuid/summonerId were obfuscated to empty values, and the old logic filtered those teammates out, misaligning array indices with slots so KD data appeared in the wrong places; placeholder elements are now kept to preserve index alignment, and slots without data are skipped


## [1.0.1] - 2026-04-18

### 🐛 Bug Fixes

- **Items / summoner spells occasionally missing in match history** — Fixed `initAssets` failing everything at once via `Promise.all` when LCU microservices weren't ready yet (e.g. right after client startup)
  - Each asset request now has its own `catch`, so a single failure no longer affects loading other assets
  - Added automatic retry for missing assets: if any key asset (items / spells / queues / champions) is empty it's treated as not ready, retrying after 3 seconds, up to 3 times
  - Clearer logs showing exactly which asset failed and retry progress
- **`getItemIcon` / `getSpellIcon` path fallback** — When the mapping table isn't ready, returns the LCU default route (`/lol-game-data/assets/v1/item-icons/{id}.png`), completely avoiding empty `<img src="">` attributes

## [1.0.0] - 2026-04-16

### 🎉 First Public Release

#### Match Enhancements
- **Auto accept match** — Automatically clicks accept when a match is found
- **Insta-lock champion** — Automatically locks the chosen champion on your turn, with fuzzy search selection and a choice between "pick and lock" or "pre-pick only" modes
- **No-cooldown ARAM champion swaps** — Removes the swap cooldown limit on shared-pool champions
- **Analyze Team Strength** — On entering champion select, automatically queries teammates' recent match history and posts it to chat with humorous commentary
- **Champion select enhancements** — 5-tier win rate particle effects (blazing/strong/normal/shaky/dizzy), win rate and KDA shown at the bottom, click an avatar to view detailed match history
- **Auto honor after match** — Automatically honors a random teammate

#### Match History
- **Any player's match history** — Enter SummonerName#Tag to fetch the last 100 matches at once
- **Mode filter** — Filter by game mode via dropdown
- **Detailed match report** — Champion, KDA, items, runes, summoner spells, CS, gold, damage, map, time
- **Game ID copy** — One-click copy to use with the replay feature

#### Social
- **Unlock custom status messages** — Removes the client's restriction on editing status messages
- **Custom Profile background** — All-skin picker with search and lazy-loaded pagination
- **Premade friend markers** — Friends in the same match are marked with the same color
- **Rank disguise** — Disguise the tier shown in the friends list, from Iron to Challenger
- **Remove avatar border** — One-click removal of the avatar frame decoration

#### Tools
- **Replay viewer** — Enter a Game ID to automatically download and watch the match replay
- **Settings backup/restore** — Backs up regular client settings + hotkeys, supports multiple named saves, isolated per account
- **Window effects** — Frosted glass, Acrylic, Mica (Win11), and other visual effects
- **Global particle beautification** — Starlight particle background effect for the client

#### UI & Architecture
- **Sona panel** — Opened with the F1 hotkey, with sidebar navigation (Home / Tools / Settings / About / Debug)
- **Enhanced online status** — Mobile online, Invisible, auto-restored on startup
- **Self-healing DOM injection** — Guarded by MutationObserver, automatically re-applied if injection points get wiped
- **LCUManager** — Unified management over dual REST + WebSocket channels
- **SonaStore** — In-memory cache + DataStore persistence + change listeners
- **Developer debug panel** — Complete LCU API debugging tools
