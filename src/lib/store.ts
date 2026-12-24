/**
 * Sona plugin configuration manager
 *
 * Persistent storage built on Pengu Loader's DataStore API.
 * All configuration options are managed in one place, with type safety and defaults.
 *
 * Usage:
 * ```ts
 * import { store } from '@/lib/store'
 *
 * // Read
 * const value = store.get('autoAcceptMatch')
 *
 * // Write (auto-persisted)
 * store.set('autoAcceptMatch', true)
 *
 * // Listen for changes
 * store.onChange('autoAcceptMatch', (value) => { ... })
 * ```
 */

import { DEFAULT_NAME_EFFECT, type NameEffectConfig } from '@/lib/features/beautify-client/name-effect-config'

// ==================== Config definitions ====================

/** All config options and their types */
export interface SonaConfig {
  /** Auto-accept matches */
  autoAcceptMatch: boolean
  /** Allow declining after accepting (unlocks the ReadyCheck accept/decline buttons so they stay clickable) */
  allowDeclineAfterAccept: boolean
  /** Random delay before auto-accepting: minimum (ms); 0 or invalid means no delay */
  autoAcceptDelayMin: number
  /** Random delay before auto-accepting: maximum (ms), capped at 15000; invalid means accept instantly */
  autoAcceptDelayMax: number
  /** Developer Mode */
  developerMode: boolean
  /** Unlock custom status message */
  unlockStatus: boolean
  /** Unlock availability switching (takes over the client's status button, supports "Invisible/Mobile online", etc.) */
  unlockAvailability: boolean
  /** ARAM bench swap with no cooldown */
  benchNoCooldown: boolean
  /** Sidebar collapsed state */
  sidebarCollapsed: boolean
  /** Availability */
  availability: string
  /** Custom status message (stored per puuid, so switching accounts does not interfere) */
  statusMessage: Record<string, string>
  /** Panel hotkey */
  hotkey: string
  /** Hide the Sona entry icon next to the Play button */
  hideSonaIcon: boolean
  /** UI language: auto=follow the client's html lang */
  locale: 'auto' | 'zh-CN' | 'en-US'
  /** Sona version whose update prompt was skipped */
  skippedUpdateVersion: string | null
  /** Hot update: download the new core in the background, effective on next start (read by the shell, see src/shell) */
  dynamicCoreUpdate: boolean
  /** Last-run core version, used to show update notes after a version upgrade */
  lastSeenVersion: string | null
  /** Window visual effects */
  windowEffect: string
  /** Champion select player avatar interaction (click a teammate's avatar to show historical stats) */
  champSelectAssist: boolean
  /** Champion tier badge (left-side teammate avatars) */
  champSelectTierBadge: boolean
  /** Champion list tier badge (top-left of champ select list, champion cards, and bench) */
  champSelectGridTierBadge: boolean
  /** OP.GG build recommendations (takes over clicks on the ability preview panel after picking a champion) */
  opggBuildRecommendation: boolean
  /**
   * Auto-configure runes & summoner spells: save and restore by "champion + mode"
   *
   * Note: the key name is a legacy holdover (runes and items used to share one switch); auto item sets were
   * split into `smartItemSetBuild`; the old key is kept so existing users' rune feature is not disrupted.
   */
  smartBuildRecommendation: boolean
  /** Auto item sets: after locking in a champion, write an item set from OP.GG recommendations */
  smartItemSetBuild: boolean
  /** Smart runes: user rune pages saved by champion and mode */
  smartRunePages: Record<string, {
    primaryStyleId: number
    subStyleId: number
    selectedPerkIds: number[]
    updatedAt: number
  }>
  /** Smart summoner spells: spell combinations saved by champion and mode */
  smartSummonerSpells: Record<string, {
    spell1Id: number
    spell2Id: number
    updatedAt: number
  }>
  /** Game settings backups: multiple named backups per puuid */
  gameSettingsBackups: Record<string, Record<string, {
    general?: unknown
    input?: unknown
    timestamp: number
  }>>
  /** OP.GG build recommendation rank filter */
  opggBuildRecommendationTier: string
  /** Analyze team rating (automatically fetch match history on entering champ select and send it to chat) */
  analyzeTeamPower: boolean
  /** Team rating analysis message type: chat=visible to teammates, celebration=visible only to self */
  analyzeTeamPowerMsgType: string
  /** Number of matches to fetch (20/50/100), default 50 */
  analyzeTeamPowerFetchCount: number
  /** Champ select enhancement fetch count (20/50/100), default 50 */
  champSelectAssistFetchCount: number
  /** Global rating analysis fetch count (20/50/100), default 50 */
  gameAnalysisFetchCount: number
  /** Blue/red side indicator during champ select (shows current side in chat on entering champion select) */
  sideIndicator: boolean
  /** Blue/red side indicator message type: chat=visible to teammates, celebration=visible only to self */
  sideIndicatorMsgType: string
  /** Global particle visual effects */
  globalParticle: boolean
  /** Wallpaper mode: hide the home activity center and clear the right sidebar background */
  beautifyWallpaperMode: boolean
  /** Wallpaper mode: frosted glass blur strength for the mode select / lobby scene background switcher (px) */
  beautifyWallpaperSceneBlur: number
  /** Wallpaper mode: frosted glass base color opacity for the mode select / lobby scene background switcher (0-100) */
  beautifyWallpaperSceneOpacity: number
  /** Home background image: relative path under the assets directory */
  beautifyHomepageBackgroundAssetPath: string | null
  /** Home wallpaper assets: list of assets relative paths copied/referenced from the beautify asset area */
  beautifyHomepageBackgroundAssetPaths: string[]
  /** Random home wallpaper on startup: apply a random wallpaper each time the client starts */
  beautifyHomepageBackgroundRandom: boolean
  /** Last randomly applied home wallpaper asset path, used to avoid consecutive repeats */
  beautifyHomepageBackgroundLastRandomAssetPath: string | null
  /** Home wallpaper framing parameters: key is the assets relative path */
  beautifyHomepageBackgroundAdjustments: Record<string, {
    scale: number
    offsetX: number
    offsetY: number
  }>
  /** Home wallpaper frosted glass blur strength (px) */
  beautifyHomepageBackgroundBlur: number
  /** Home wallpaper base color opacity (0-100) */
  beautifyHomepageBackgroundOpacity: number
  /** Beautify frosted glass blur strength (px) */
  beautifyGlassBlur: number
  /** Beautify frosted glass background opacity (0-100) */
  beautifyGlassOpacity: number
  /** Top navbar frosted glass blur strength (px) */
  beautifyNavbarBlur: number
  /** Friend list left drag bar: drag right to collapse the friend list */
  socialSidebarCollapsible: boolean
  /** Whether the friend list is currently collapsed (remembers last state) */
  socialSidebarCollapsed: boolean
  /** Hide the top navbar icon divider lines and bottom border */
  beautifyNavbarHideLines: boolean
  /** Summoner name effect */
  beautifySummonerNameEffect: NameEffectConfig
  /** Beautify assets: list of manually entered assets relative paths */
  beautifyAssetPaths: string[]
  /** Custom avatar assets: list of assets relative paths copied/referenced from the beautify asset area */
  customAvatarAssetPaths: string[]
  /** Friend-visible custom avatar cache: key is PUUID, value is the remote image direct URL */
  customAvatarRemoteCache: Record<string, string>
  /** Smart friend grouping (premade friends shown with the same border-right color) */
  friendSmartGroup: boolean
  /** Enhanced in-game friend status (show mode, champion, and live match duration) */
  enhancedFriendGameStatus: boolean
  /** Lobby enhancement (click a member's avatar to view match history and recent performance) */
  lobbyEnhancement: boolean
  /** Lobby enhancement fetch count (20/50/100), default 50 */
  lobbyEnhancementFetchCount: number
  /** Custom Profile background */
  customProfileBg: boolean
  /** Ignore others' Profile privacy (XHR response rewrite, requires restart to take effect) */
  ignoreProfilePrivacy: boolean
  /** Custom challenge banner */
  customBanner: boolean
  /** Custom challenge banner selection (local display only) */
  customBannerSelection: {
    id: string
    name: string
    assetPath: string
    bannerType: string
    bannerRank: string
  } | null
  /** Hide the client's Teamfight Tactics entry */
  hideTFT: boolean
  /** Hide the client's Classic mode entry */
  hideClassicMode: boolean
  /** PvP mode filter check strip (toggle) */
  gameModeFilter: boolean
  /** Hidden PvP game modes (key is the data-game-mode value, true means hidden) */
  hiddenGameModes: Record<string, boolean>
  /** Hide right navbar text on the home page (keep icons only) */
  hideRightNavText: boolean
  /** Close the bottom-right esports live popup (iframe#tv-official-pop, removed when detected) */
  hideEsportsPopup: boolean
  /** Auto-honor after a match */
  autoHonor: boolean
  /** Rank disguise toggle */
  rankDisguise: boolean
  /** Disguised queue */
  rankQueue: string
  /** Disguised tier */
  rankTier: string
  /** Rank disguise division */
  rankDivision: string
  /** Auto-lock champion toggle */
  autoLockChampion: boolean
  /** Auto-lock target champion priority queue */
  autoLockChampionIds: number[]
  /** Whether to lock instantly when auto-locking (false selects without locking) */
  autoLockInstant: boolean
  /** Auto-ban champion toggle */
  autoBanChampion: boolean
  /** Auto-ban target champion priority queue */
  autoBanChampionIds: number[]
  /** Balance buff tooltip (hover avatar in certain modes to show stat adjustments) */
  balanceBuffTooltip: boolean
  /** Unlock the chroma tab on the CN server (shows the "Chromas" tab on the Profile Collection page, requires client restart) */
  unlockChromas: boolean
  /** Champ select quit button (adds a "Leave match" button to champion select in non-custom matches) */
  champSelectQuitButton: boolean
  /** Auto-popup the global rating analysis after entering a game */
  gameAnalysisPopup: boolean
  /** Auto-return to lobby after a match ends */
  autoReturnToLobby: boolean
  /** Auto-return mode: queue=auto queue, lobby=return to lobby only */
  autoReturnMode: string
  /** Quick lobby mode: clicking Play goes straight into the configured target queue lobby */
  quickLobbyMode: boolean
  /** Target queue ID for quick lobby mode */
  quickLobbyQueueId: number
}



/** Default values for config options */
const DEFAULT_CONFIG: SonaConfig = {
  autoAcceptMatch: false,
  allowDeclineAfterAccept: true,
  autoAcceptDelayMin: 0,
  autoAcceptDelayMax: 0,
  developerMode: false,
  unlockStatus: true,
  unlockAvailability: false,
  benchNoCooldown: false,
  sidebarCollapsed: false,
  availability: 'chat',
  statusMessage: {},
  hotkey: 'F1',
  hideSonaIcon: false,
  locale: 'en-US',
  skippedUpdateVersion: null,
  dynamicCoreUpdate: true,
  lastSeenVersion: null,
  windowEffect: 'none',
  champSelectAssist: false,
  champSelectTierBadge: false,
  champSelectGridTierBadge: false,
  opggBuildRecommendation: false,
  smartBuildRecommendation: false,
  smartItemSetBuild: false,
  smartRunePages: {},
  smartSummonerSpells: {},
  gameSettingsBackups: {},
  opggBuildRecommendationTier: 'emerald_plus',
  analyzeTeamPower: false,
  analyzeTeamPowerMsgType: 'celebration',
  analyzeTeamPowerFetchCount: 50,
  champSelectAssistFetchCount: 50,
  gameAnalysisFetchCount: 50,
  sideIndicator: false,
  sideIndicatorMsgType: 'celebration',
  globalParticle: false,
  beautifyWallpaperMode: false,
  beautifyWallpaperSceneBlur: 4,
  beautifyWallpaperSceneOpacity: 15,
  beautifyHomepageBackgroundAssetPath: null,
  beautifyHomepageBackgroundAssetPaths: [],
  beautifyHomepageBackgroundRandom: false,
  beautifyHomepageBackgroundLastRandomAssetPath: null,
  beautifyHomepageBackgroundAdjustments: {},
  beautifyHomepageBackgroundBlur: 0,
  beautifyHomepageBackgroundOpacity: 0,
  beautifyGlassBlur: 14,
  beautifyGlassOpacity: 28,
  beautifyNavbarBlur: 10,
  socialSidebarCollapsible: false,
  socialSidebarCollapsed: false,
  beautifyNavbarHideLines: false,
  beautifySummonerNameEffect: {
    enabled: false,
    ...DEFAULT_NAME_EFFECT,
  },
  beautifyAssetPaths: [],
  customAvatarAssetPaths: [],
  customAvatarRemoteCache: {},
  friendSmartGroup: false,
  enhancedFriendGameStatus: true,
  lobbyEnhancement: true,
  lobbyEnhancementFetchCount: 50,
  hideTFT: false,
  hideClassicMode: false,
  gameModeFilter: true,
  hiddenGameModes: {},
  hideRightNavText: false,
  hideEsportsPopup: true,
  customProfileBg: false,
  ignoreProfilePrivacy: true,
  customBanner: false,
  customBannerSelection: null,
  autoHonor: false,
  rankDisguise: false,
  rankQueue: 'RANKED_SOLO_5x5',
  rankTier: 'CHALLENGER',
  rankDivision: 'I',
  autoLockChampion: false,
  autoLockChampionIds: [],
  autoLockInstant: true,
  autoBanChampion: false,
  autoBanChampionIds: [],
  balanceBuffTooltip: false,
  unlockChromas: true,
  champSelectQuitButton: false,
  gameAnalysisPopup: false,
  autoReturnToLobby: false,
  autoReturnMode: 'queue',
  quickLobbyMode: false,
  quickLobbyQueueId: 430,
}



// ==================== Store implementation ====================

/** DataStore key prefix, to avoid conflicts with other plugins */
const KEY_PREFIX = 'sona:'

type ConfigKey = keyof SonaConfig

/** Coalescing interval for persisting config to disk */
const WRITE_DELAY_MS = 200
type ChangeListener<K extends ConfigKey = ConfigKey> = (value: SonaConfig[K], key: K) => void

class SonaStore {
  private listeners = new Map<ConfigKey, Set<ChangeListener>>()
  private cache: SonaConfig
  /** Config waiting to be written: only the latest value per key is kept within a write cycle */
  private pendingWrites = new Map<ConfigKey, unknown>()
  private flushTimer: number | null = null

  constructor() {
    // Load all config into the in-memory cache on startup
    const loaded = { ...DEFAULT_CONFIG }
    for (const key of Object.keys(DEFAULT_CONFIG) as ConfigKey[]) {
      (loaded as Record<string, unknown>)[key] = this.readFromDisk(key)
    }
    this.cache = loaded

    // Write any pending config before page unload (reload / closing the client)
    window.addEventListener('pagehide', () => this.flush())
    window.addEventListener('beforeunload', () => this.flush())
  }

  /**
   * Get a config value
   */
  get<K extends ConfigKey>(key: K): SonaConfig[K] {
    return this.cache[key]
  }

  /**
   * Set a config value (auto-persist + notify listeners)
   */
  set<K extends ConfigKey>(key: K, value: SonaConfig[K]) {
    const old = this.cache[key]
    if (old === value) return

    this.cache[key] = value
    this.scheduleWrite(key, value)

    // Notify change listeners
    const keyListeners = this.listeners.get(key)
    if (keyListeners) {
      keyListeners.forEach((fn) => {
        try {
          (fn as ChangeListener<K>)(value, key)
        } catch {
          // ignore listener errors
        }
      })
    }
  }

  /**
   * Toggle a boolean config value
   */
  toggle<K extends ConfigKey>(key: K): SonaConfig[K] {
    const current = this.get(key)
    if (typeof current !== 'boolean') return current
    const next = !current as SonaConfig[K]
    this.set(key, next)
    return next
  }

  /**
   * Listen for config changes
   * @returns A function that unsubscribes the listener
   */
  onChange<K extends ConfigKey>(key: K, fn: ChangeListener<K>): () => void {
    let keyListeners = this.listeners.get(key)
    if (!keyListeners) {
      keyListeners = new Set()
      this.listeners.set(key, keyListeners)
    }
    keyListeners.add(fn as ChangeListener)

    return () => {
      keyListeners!.delete(fn as ChangeListener)
    }
  }

  /**
   * Reset all config to defaults
   */
  resetAll() {
    for (const key of Object.keys(DEFAULT_CONFIG) as ConfigKey[]) {
      this.set(key, DEFAULT_CONFIG[key])
    }
  }

  /**
   * Reset a single config option to its default
   */
  reset<K extends ConfigKey>(key: K) {
    this.set(key, DEFAULT_CONFIG[key])
  }

  /**
   * Get a snapshot of all config values
   */
  getAll(): SonaConfig {
    const result = { ...DEFAULT_CONFIG }
    for (const key of Object.keys(DEFAULT_CONFIG) as ConfigKey[]) {
      result[key] = this.get(key) as never
    }
    return result
  }

  /** Immediately write pending config to disk */
  flush() {
    if (this.flushTimer != null) {
      window.clearTimeout(this.flushTimer)
      this.flushTimer = null
    }
    for (const [key, value] of this.pendingWrites) {
      DataStore.set(`${KEY_PREFIX}${key}`, value)
    }
    this.pendingWrites.clear()
  }

  // ---- Internal methods ----

  /**
   * Coalesce disk writes.
   *
   * Each DataStore.set synchronously rewrites the whole file; once hot update stores the core code (~1MB)
   * there too, a single write takes about 10ms on the main thread. Dragging a slider triggers dozens of sets
   * per second, so writing directly would cause noticeable lag. The in-memory cache and change listeners still
   * take effect immediately; only disk writes are coalesced to once per cycle.
   */
  private scheduleWrite(key: ConfigKey, value: unknown) {
    this.pendingWrites.set(key, value)
    if (this.flushTimer != null) return
    this.flushTimer = window.setTimeout(() => {
      this.flushTimer = null
      this.flush()
    }, WRITE_DELAY_MS)
  }


  private readFromDisk<K extends ConfigKey>(key: K): SonaConfig[K] {
    const stored = DataStore.get<SonaConfig[K]>(`${KEY_PREFIX}${key}`)
    return stored !== undefined ? stored : DEFAULT_CONFIG[key]
  }
}

// ==================== Singleton export ====================

/** Sona config manager singleton */
export const store = new SonaStore()
