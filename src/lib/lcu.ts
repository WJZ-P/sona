/**
 * LCUManager - Sona's LCU interface manager
 *
 * In the Pengu Loader environment, plugins run inside the League Client's embedded browser,
 * so LCU API requests can be sent directly via fetch (no port/token/https needed).
 * WebSocket events are listened to via PenguContext.socket.observe.
 *
 * @see https://pengu.lol/guide/lcu-request
 * @see https://pengu.lol/runtime-api
 */

import type {
  SummonerInfo,
  LobbyConfig,
  Lobby,
  MatchSearchState,
  MatchSearchResult,
  ReadyCheck,
  GameflowPhase,
  GameflowSession,
  ChampSelectSession,
  ChampSelectPlayerDetail,
  ChatConversation,
  ChatMessage,
  ChatMe,
  Availability,
  SendChatMessageBody,
  QueueId,
  LCUEventMessage,
  MatchHistoryResponse,
  MatchDetail,
  MatchGame,
  Participant,
  ParticipantIdentity,
  MatchTeam,
  ChatFriend,
  SpectatorLaunchPayload,
  SummonerSpellData,
  ChampionSummaryData,
  GameQueue,
  ChampSelectSummoner,
  RewardsGrant,
} from '@/types/lcu'
import { SGP_SERVERS, TENCENT_MATCH_HISTORY_INTEROP } from '@/types/sgp'
import type { SgpEntitlementsToken, SgpGameSummaryLol, SgpMatchHistoryLol, SgpParticipantLol, SgpPerks, SgpTeam } from '@/types/sgp'
import { deobfuscateChampSelectPuuid } from '@/lib/champ-select-puuid'
import { store } from '@/lib/store'

// Re-export types for convenience
export type { SummonerInfo, LobbyConfig, Lobby, GameflowPhase, GameflowSession, LCUEventMessage, ChatConversation, ChatMessage, ChatMe, Availability, SendChatMessageBody, ReadyCheck, ChampSelectSession, ChampSelectPlayerDetail, MatchHistoryResponse, MatchDetail, ChatFriend, SpectatorLaunchPayload, ChampSelectSummoner, RewardsGrant }
export type { RewardItem, RewardGroup, RewardGrantInfo, RewardSelectionStrategyConfig } from '@/types/lcu'
export type { SgpEntitlementsToken, SgpMatchHistoryLol } from '@/types/sgp'
export { SGP_SERVERS, TENCENT_MATCH_HISTORY_INTEROP, TENCENT_SERVER_NAMES, queueIdToTag } from '@/types/sgp'

export { LcuEventUri, QueueId } from '@/types/lcu'

/** Key fields returned by SGP summoner-ledge name lookup (only what parsing needs, with tolerant handling) */
interface SgpSummonerLite {
  puuid?: string
  gameName?: string
  tagLine?: string
  name?: string
}

type GameSettingsBackup = {
  general?: unknown
  input?: unknown
  timestamp: number
}

// ==================== Low-level request methods ====================

/**
 * Send an LCU REST API request
 * @param endpoint API endpoint (e.g. '/lol-summoner/v1/current-summoner')
 * @param options fetch options
 */
async function request<T = unknown>(endpoint: string, options: RequestInit = {}): Promise<T> {
  const url = endpoint.startsWith('/') ? endpoint : `/${endpoint}`

  const response = await fetch(url, {
    ...options,
    headers: {
      'Content-Type': 'application/json',
      Accept: 'application/json',
      ...options.headers,
    },
  })

  if (!response.ok) {
    throw new Error(`[LCU] Request failed: ${options.method ?? 'GET'} ${url} → ${response.status} ${response.statusText}`)
  }

  // 204 No Content and similar responses have no body to parse
  const text = await response.text()
  return text ? (JSON.parse(text) as T) : (undefined as unknown as T)
}

function get<T = unknown>(endpoint: string): Promise<T> {
  return request<T>(endpoint, { method: 'GET' })
}

function post<T = unknown>(endpoint: string, body?: unknown): Promise<T> {
  return request<T>(endpoint, {
    method: 'POST',
    body: body != null ? JSON.stringify(body) : undefined,
  })
}

function put<T = unknown>(endpoint: string, body?: unknown): Promise<T> {
  return request<T>(endpoint, {
    method: 'PUT',
    body: body != null ? JSON.stringify(body) : undefined,
  })
}

export interface RunePagePayload {
  name: string
  primaryStyleId: number
  subStyleId: number
  selectedPerkIds: number[]
  current: boolean
}

export interface RunePage extends RunePagePayload {
  id: number
  isActive?: boolean
  isDeletable?: boolean
  isEditable?: boolean
  order?: number
}

export interface ItemSetEntry {
  id: string
  count: number
}

export interface ItemSetBlock {
  type: string
  items: ItemSetEntry[]
}

export interface ItemSet {
  uid: string
  title: string
  type: string
  mode: string
  map: string
  associatedChampions: number[]
  associatedMaps: number[]
  blocks: ItemSetBlock[]
  preferredItemSlots: unknown[]
  sortrank: number
  startedFrom: string
}

export interface ItemSetWrapper {
  accountId: number
  itemSets: ItemSet[]
  timestamp: number
}

export interface RegaliaBannerInventoryItem {
  assetPath: string
  id: string
  idSecondary: string
  isSelectable: boolean
  isTencentOnly: boolean
  localizedDescription: string
  localizedName: string
  regaliaType: string
}

export interface RegaliaBannerInventoryEntry {
  isOwned: boolean
  items: RegaliaBannerInventoryItem[]
  purchaseDate?: string
}

export type RegaliaBannerInventory = RegaliaBannerInventoryEntry[]

function isRegaliaBannerInventoryEntry(value: unknown): value is RegaliaBannerInventoryEntry {
  return Boolean(value && typeof value === 'object' && Array.isArray((value as { items?: unknown }).items))
}

function normalizeRegaliaBannerInventory(raw: unknown): RegaliaBannerInventory {
  if (Array.isArray(raw)) {
    return raw.filter(isRegaliaBannerInventoryEntry)
  }

  // Different CN server versions may return an array or an object keyed by inventory item ID; normalize to an array for callers.
  if (raw && typeof raw === 'object') {
    return Object.values(raw).filter(isRegaliaBannerInventoryEntry)
  }

  return []
}

export interface RegaliaInfo {
  bannerType: string
  crestType: string
  highestRankedEntry: unknown | null
  lastSeasonHighestRank: unknown | null
  preferredBannerType: string
  preferredCrestType: string
  profileIconId: number
  selectedPrestigeCrest: number
  summonerLevel: number
}

export interface RegaliaUpdatePayload {
  preferredCrestType: string
  preferredBannerType: string
  selectedPrestigeCrest: number
}

export interface ChallengePlayerPreferencesPayload {
  bannerAccent?: string
  challengeIds?: Array<string | number>
}

function patch<T = unknown>(endpoint: string, body?: unknown): Promise<T> {
  return request<T>(endpoint, {
    method: 'PATCH',
    body: body != null ? JSON.stringify(body) : undefined,
  })
}

function del<T = unknown>(endpoint: string): Promise<T> {
  return request<T>(endpoint, { method: 'DELETE' })
}

// ==================== SGP Server ID mapping ====================

/**
 * Mapping table: platformId / issuer subdomain → SGP_SERVERS key
 *
 * Resolves mismatches between platformId and SGP_SERVERS keys:
 * - EUW1 (platformId) → EUW (SGP_SERVERS key)
 * - EUN / EUNE → EUN1 (Nordic & Eastern Europe)
 * - RU1 → RU
 * - NA → NA1 (the --region CLI flag may omit digits)
 *
 * Reference: LeagueAkari's region/rsoPlatformId compared against the SGP_SERVERS config
 * @see resources/builtin-config/sgp/league-servers.json
 */
const PLATFORM_ID_TO_SGP_KEY: Record<string, string> = {
  // Non-CN platformIds have a numeric suffix that SGP_SERVERS keys omit
  EUW1: 'EUW',
  EUN: 'EUN1',
  EUNE: 'EUN1',
  EUN1: 'EUN1',
  RU1: 'RU',
  // The --region CLI flag may omit digits that SGP_SERVERS keys include
  NA: 'NA1',
  OCE: 'OC1',
  // The following platformIds match SGP_SERVERS keys, but are listed explicitly to avoid omissions
  BR1: 'BR1',
  JP1: 'JP1',
  KR: 'KR',
  LA1: 'LA1',
  LA2: 'LA2',
  OC1: 'OC1',
  TR1: 'TR1',
  TW2: 'TW2',
  SG2: 'SG2',
  PH2: 'PH2',
  VN2: 'VN2',
  TH2: 'TH2',
  PBE: 'PBE',
}

function normalizeSgpServerKey(rawCode: string): string {
  const code = rawCode.toUpperCase()
  const mapped = PLATFORM_ID_TO_SGP_KEY[code] ?? code
  return SGP_SERVERS[mapped] ? mapped : ''
}

/** Set of CN server platformIds (need the TENCENT_ prefix added) */
const TENCENT_PLATFORM_IDS = new Set([
  'HN1', 'HN2', 'HN3', 'HN4', 'HN5', 'HN6', 'HN7', 'HN8', 'HN9',
  'HN10', 'HN11', 'HN12', 'HN13', 'HN14', 'HN15', 'HN16', 'HN17', 'HN18', 'HN19',
  'WT1', 'WT2', 'WT3', 'WT4', 'WT5', 'WT6', 'WT7',
  'EDU1',
  'BGP1', 'BGP2',
  'NJ100', 'GZ100', 'CQ100', 'TJ100', 'TJ101',
  'PBE', 'PREPBE',
])

// ==================== LCUManager class ====================

type EventCallback = (message: LCUEventMessage) => void

/**
 * LCUManager - centralizes LCU REST API requests and WebSocket events
 *
 * Usage:
 * ```ts
 * import { lcu } from '@/lib/lcu'
 *
 * // REST API
 * const summoner = await lcu.getSummonerInfo()
 *
 * // WebSocket event listening
 * lcu.observe('/lol-gameflow/v1/gameflow-phase', (event) => {
 *   console.log('Gameflow phase:', event.data)
 * })
 * ```
 */
class LCUManager {
  private eventListeners = new Map<string, Set<EventCallback>>()
  /** URIs for which observe has actually been called on the current socket */
  private observedUris = new Set<string>()
  private penguContext: PenguContext | null = null

  // -------------------- SGP Token cache --------------------

  /**
   * Entitlements Token cache
   *
   * Kept alive automatically via the WS event `/entitlements/v1/token`:
   * LCU pushes a new token before the old one expires, so there is no need to compute expiry ourselves.
   * The initial value is populated by an active fetch; updates are driven by WS events afterwards.
   */
  private _entitlementsToken: SgpEntitlementsToken | null = null

  /**
   * League Session Token cache
   *
   * Kept alive automatically via the WS event `/lol-league-session/v1/league-session-token`.
   */
  private _leagueSessionToken: string | null = null

  /** Whether SGP tokens are ready (both tokens obtained) */
  get isSgpTokenReady(): boolean {
    return this._entitlementsToken !== null && this._leagueSessionToken !== null
  }

  /** Get the cached Entitlements Token (no network request) */
  get cachedEntitlementsToken(): SgpEntitlementsToken | null {
    return this._entitlementsToken
  }

  /** Get the cached League Session Token (no network request) */
  get cachedLeagueSessionToken(): string | null {
    return this._leagueSessionToken
  }


  // -------------------- Initialization --------------------

  /**
   * Bind PenguContext for WebSocket event listening
   * Should be called during the init(context) lifecycle
   */
  bindContext(context: PenguContext) {
    this.penguContext = context

    // context / socket may change, but existing business callbacks remain valid:
    // only clear the "URI already subscribed on socket" state, then re-attach existing callbacks to the new socket.
    const uris = Array.from(this.eventListeners.keys())
    this.observedUris.clear()

    console.log('[LCUManager] bindContext() → replay %d observed uri(s)', uris.length)
    uris.forEach((uri) => this.observeUriOnSocket(uri))

    // Initialize SGP token keep-alive immediately after binding context
    this._initSgpTokenKeepAlive()
  }

  /**
   * SGP token keep-alive mechanism
   *
   * Based on LeagueAkari's _maintainEntitlementsToken / _maintainLeagueSessionToken implementation.
   *
   * Strategy:
   * 1. Actively fetch tokens once at startup to fill the cache
   * 2. Listen to LCU WebSocket events and update the cache when tokens change
   *    - `/entitlements/v1/token` → Entitlements Token
   *    - `/lol-league-session/v1/league-session-token` → League Session Token
   * 3. LCU pushes a new token before expiry, so there is no need to compute expiry ourselves
   */
  private _initSgpTokenKeepAlive() {
    // 1. Actively fetch initial tokens
    this._fetchInitialTokens()

    // 2. Listen to WS events to keep tokens alive
    this.observe('/entitlements/v1/token', (event) => {
      const token = event.data as SgpEntitlementsToken | null
      if (token) {
        this._entitlementsToken = token
        console.log('[LCUManager] Entitlements Token updated via WS event')
      } else {
        this._entitlementsToken = null
        console.log('[LCUManager] Entitlements Token cleared (WS event)')
      }
    })

    this.observe('/lol-league-session/v1/league-session-token', (event) => {
      const token = event.data as string | null
      if (token) {
        this._leagueSessionToken = token
        console.log('[LCUManager] League Session Token updated via WS event')
      } else {
        this._leagueSessionToken = null
        console.log('[LCUManager] League Session Token cleared (WS event)')
      }
    })
  }

  /** Actively fetch initial tokens to fill the cache */
  private async _fetchInitialTokens() {
    try {
      const [entToken, sessionToken] = await Promise.all([
        this.getEntitlementsToken().catch((e) => {
          console.warn('[LCUManager] Failed to fetch initial Entitlements Token:', e)
          return null
        }),
        this.getLeagueSessionToken().catch((e) => {
          console.warn('[LCUManager] Failed to fetch initial League Session Token:', e)
          return null
        }),
      ])
      if (entToken) {
        this._entitlementsToken = entToken
        console.log('[LCUManager] Initial Entitlements Token obtained')
      }
      if (sessionToken) {
        this._leagueSessionToken = sessionToken
        console.log('[LCUManager] Initial League Session Token obtained')
      }
    } catch (error) {
      console.warn('[LCUManager] Error fetching initial SGP tokens:', error)
    }
  }


  // -------------------- Low-level requests (public) --------------------

  /** Generic REST request */
  request = request
  get = get
  post = post
  put = put
  patch = patch
  delete = del

  // ==================== Summoner ====================

  /** Get the currently logged-in summoner's info */
  getSummonerInfo(): Promise<SummonerInfo> {
    return get<SummonerInfo>('/lol-summoner/v1/current-summoner')
  }

  /** Get summoner info by summoner ID */
  getSummonerById(summonerId: number): Promise<SummonerInfo> {
    return get<SummonerInfo>(`/lol-summoner/v1/summoners/${summonerId}`)
  }

  /** Get summoner info by puuid */
  getSummonerByPuuid(puuid: string): Promise<SummonerInfo> {
    return get<SummonerInfo>(`/lol-summoner/v2/summoners/puuid/${puuid}`)
  }

  /** Get summoner info by gameName + tagLine (Riot ID) */
  getSummonerByRiotId(gameName: string, tagLine: string): Promise<SummonerInfo> {
    return get<SummonerInfo>(`/lol-summoner/v1/alias/lookup?gameName=${encodeURIComponent(gameName)}&tagLine=${encodeURIComponent(tagLine)}`)
  }

  /**
   * Resolve a summoner puuid by Riot ID (supports cross-region lookup on CN server)
   *
   * Resolution order:
   * 1. Query the local region first via LCU `alias/lookup` (fastest; returns on hit for non-CN or the local CN region)
   * 2. CN server only: if not found locally, exploit the fact that "all Tencent regions share the same JWT" to query
   *    every interop region's SGP `summoner-ledge` name lookup concurrently, then match exactly on the returned tagLine
   *
   * Once the puuid is obtained, `getSgpMatchHistory` can be used (CN interop supports cross-region match history).
   *
   * @returns The matched puuid; empty string if not found
   */
  async resolveSummonerPuuidByRiotId(gameName: string, tagLine: string): Promise<string> {
    const name = gameName.trim()
    const tag = tagLine.trim()
    if (!name || !tag) return ''

    // 1. Exact lookup in the local region
    const local = await this.getSummonerByRiotId(name, tag).catch((err) => {
      console.warn('[CrossRegion] Local alias/lookup failed:', err)
      return null
    })
    console.log('[CrossRegion] Local alias/lookup result:', local?.puuid ? `puuid=${local.puuid}` : 'none')
    if (local?.puuid) return local.puuid

    // 2. Cross-region collection is only supported on the CN server
    const sgpServerId = (await this.getSgpServerId().catch(() => '')).toUpperCase()
    console.log('[CrossRegion] Current SGP server:', sgpServerId || '(unresolved)')
    if (!sgpServerId.startsWith('TENCENT_')) {
      console.log('[CrossRegion] Not the CN server; skipping cross-region collection')
      return ''
    }

    const token = this._entitlementsToken ?? await this.getEntitlementsToken().catch((err) => {
      console.warn('[CrossRegion] Failed to get Entitlements Token:', err)
      return null
    })
    if (!token?.accessToken) {
      console.warn('[CrossRegion] No usable accessToken; cannot query across regions')
      return ''
    }
    this._entitlementsToken = token

    const wantTag = tag.toLowerCase()
    const wantName = name.toLowerCase()
    console.log('[CrossRegion] Starting cross-region collection → target %s#%s, regions: %d', name, tag, TENCENT_MATCH_HISTORY_INTEROP.length)

    const results = await Promise.allSettled(
      TENCENT_MATCH_HISTORY_INTEROP.map((regionKey) =>
        this._getSgpSummonerByName(regionKey, name, token.accessToken),
      ),
    )

    let matched = ''
    results.forEach((r, idx) => {
      const regionKey = TENCENT_MATCH_HISTORY_INTEROP[idx]
      if (r.status !== 'fulfilled') {
        console.warn('[CrossRegion] [%s] Query error:', regionKey, r.reason)
        return
      }
      if (!r.value) {
        console.log('[CrossRegion] [%s] No response / non-200', regionKey)
        return
      }
      const sTag = (r.value.tagLine ?? '').trim().toLowerCase()
      const sName = (r.value.gameName ?? r.value.name ?? '').trim().toLowerCase()
      console.log('[CrossRegion] [%s] Summoner found: name=%s tag=%s puuid=%s', regionKey, sName || '(empty)', sTag || '(empty)', r.value.puuid || '(empty)')
      if (!matched && r.value.puuid && ((sTag && sTag === wantTag) || (!sTag && sName === wantName))) {
        matched = r.value.puuid
        console.log('[CrossRegion] ✓ Match found → region %s, puuid=%s', regionKey, matched)
      }
    })

    if (!matched) console.log('[CrossRegion] ✗ No match for %s#%s in any region', name, tag)
    return matched
  }

  /** Query a given Tencent region's SGP `summoner-ledge` by summoner name */
  private async _getSgpSummonerByName(
    regionKey: string,
    gameName: string,
    accessToken: string,
  ): Promise<SgpSummonerLite | null> {
    const server = SGP_SERVERS[regionKey]
    const base = server?.common ?? server?.matchHistory
    if (!base) return null

    const regionCode = regionKey.replace(/^TENCENT_/, '')
    const url = `${base}/summoner-ledge/v1/regions/${regionCode}/summoners/name/${encodeURIComponent(gameName)}`

    const resp = await fetch(url, {
      headers: {
        'Authorization': `Bearer ${accessToken}`,
        'User-Agent': 'LeagueOfLegendsClient/14.13.596.7996 (rcp-be-lol-summoner)',
      },
    })

    const text = await resp.text().catch(() => '')
    console.log('[CrossRegion] [%s] %s → %d %s | body: %s', regionKey, url, resp.status, resp.statusText, text.slice(0, 800) || '(empty)')

    if (!resp.ok) return null
    if (!text) return null

    try {
      return JSON.parse(text) as SgpSummonerLite
    } catch (err) {
      console.warn('[CrossRegion] [%s] JSON parse failed:', regionKey, err)
      return null
    }
  }

  /** Set the current summoner's avatar */
  setProfileIcon(profileIconId: number): Promise<unknown> {
    return put('/lol-summoner/v1/current-summoner/icon', { profileIconId })
  }

  /** Get the client item set wrapper for the given summoner */
  getItemSets(summonerId: number): Promise<ItemSetWrapper> {
    return get<ItemSetWrapper>(`/lol-item-sets/v1/item-sets/${summonerId}/sets`)
  }

  /** Overwrite the client item set wrapper for the given summoner */
  putItemSets(summonerId: number, wrapper: ItemSetWrapper): Promise<ItemSetWrapper> {
    return put<ItemSetWrapper>(`/lol-item-sets/v1/item-sets/${summonerId}/sets`, wrapper)
  }

  /** Build a base spectator payload; if the friend's presence has a spectatorKey, it should be filled in first. */
  createSpectatorLaunchPayload(puuid: string, overrides: Partial<SpectatorLaunchPayload> = {}): SpectatorLaunchPayload {
    return {
      allowObserveMode: 'ALL',
      dropInSpectateGameId: '',
      gameQueueType: '',
      puuid,
      ...overrides,
    }
  }

  /**
   * Build a spectator payload from a friend's presence.
   *
   * spectatorKey is in friend.lol.spectatorKey returned by `/lol-chat/v1/friends`;
   * this key only has a value for friends who are in a game and allow spectating.
   */
  async getSpectatorLaunchPayloadByPuuid(puuid: string): Promise<SpectatorLaunchPayload | null> {
    const friends = await this.getFriends()
    const target = friends.find((friend) => friend.puuid.toLowerCase() === puuid.toLowerCase())
    if (!target?.lol?.spectatorKey) return null

    return this.createSpectatorLaunchPayload(target.puuid, {
      gameQueueType: target.lol.gameQueueType || target.lol.gameMode || '',
      spectatorKey: target.lol.spectatorKey,
    })
  }

  /**
   * Spectate the given player.
   *
   * Akari's LCU helper only passes puuid; the real client needs spectatorKey in some cases,
   * so a full payload (from getSpectatorLaunchPayloadByPuuid) can be passed instead.
   */
  launchSpectator(payload: string | SpectatorLaunchPayload): Promise<unknown> {
    return post(
      '/lol-spectator/v1/spectate/launch',
      typeof payload === 'string' ? this.createSpectatorLaunchPayload(payload) : payload,
    )
  }


  /** Get the current player's ranked stats */
  getCurrentRankedStats(): Promise<unknown> {
    return get('/lol-ranked/v1/current-ranked-stats')
  }

  /** Get ranked stats by puuid */
  getRankedStats(puuid: string): Promise<unknown> {
    return get(`/lol-ranked/v1/ranked-stats/${puuid}`)
  }

  // ==================== Lobby ====================

  /** Get current lobby info */
  getLobby(): Promise<Lobby> {
    return get<Lobby>('/lol-lobby/v2/lobby')
  }

  /** Create a lobby by queue ID */
  createLobby(queueId: QueueId | number): Promise<unknown> {
    return post('/lol-lobby/v2/lobby', { queueId })
  }

  /** Create a lobby with a custom config */
  createCustomLobby(config: LobbyConfig): Promise<unknown> {
    return post('/lol-lobby/v2/lobby', config)
  }

  /** Leave the current lobby */
  leaveLobby(): Promise<unknown> {
    return del('/lol-lobby/v2/lobby')
  }

  /**
   * Dodge champion select
   *
   * Implementation: directly `DELETE /lol-lobby/v2/lobby` to disband/leave the current lobby. Leaving the lobby pulls the player
   * out of champion select as well, which is equivalent to a dodge.
   *
   * Why not `POST /lol-lobby-team-builder/champ-select/v1/session/quit`:
   *   that endpoint has no effect in practice (clicking does nothing), so it is not used.
   *
   * Error handling:
   *   - 204 No Content: success
   *   - 404 Not Found: not in a lobby / lobby already gone; treated as idempotent success
   *
   * Note: this incurs a dodge penalty (LP loss or temporary matchmaking ban); callers must confirm the situation themselves.
   */
  dodgeChampSelect(): Promise<unknown> {
    return del('/lol-lobby/v2/lobby').catch((err: unknown) => {
      if (err instanceof Error && /→\s*404\b/.test(err.message)) {
        return undefined
      }
      throw err
    })
  }

  /**
   * Instantly dodge via the login session proxy used by LeagueAkari.
   *
   * Currently only used for verification on the Debug page; does not replace the old implementation above. Calling it incurs the normal
   * dodge penalty, so callers must first confirm they are in ChampSelect and obtain user confirmation.
   */
  dodgeChampSelectViaQuitV2(): Promise<unknown> {
    const args = ['', 'teambuilder-draft', 'quitV2', '']
    const params = new URLSearchParams({
      destination: 'lcdsServiceProxy',
      method: 'call',
      args: JSON.stringify(args),
    })

    return post(`/lol-login/v1/session/invoke?${params.toString()}`, { data: args })
  }

  // ==================== Matchmaking ====================

  /** Start matchmaking */
  startMatchmaking(): Promise<unknown> {
    return post('/lol-lobby/v2/lobby/matchmaking/search')
  }

  /** Stop matchmaking */
  stopMatchmaking(): Promise<unknown> {
    return del('/lol-lobby/v2/lobby/matchmaking/search')
  }

  /** Get current matchmaking search state */
  async getMatchSearchState(): Promise<MatchSearchState> {
    const result = await get<MatchSearchResult>('/lol-lobby/v2/lobby/matchmaking/search-state')
    return result.searchState
  }

  /** Accept match (Ready Check) */
  acceptMatch(): Promise<unknown> {
    return post('/lol-matchmaking/v1/ready-check/accept')
  }

  /** Decline match (Ready Check) */
  declineMatch(): Promise<unknown> {
    return post('/lol-matchmaking/v1/ready-check/decline')
  }

  /** Get Ready Check state */
  getReadyCheck(): Promise<ReadyCheck> {
    return get<ReadyCheck>('/lol-matchmaking/v1/ready-check')
  }

  // ==================== Gameflow ====================

  /** Get current gameflow phase */
  getGameflowPhase(): Promise<GameflowPhase> {
    return get<GameflowPhase>('/lol-gameflow/v1/gameflow-phase')
  }

  /** Get gameflow session details */
  getGameflowSession(): Promise<GameflowSession> {
    return get<GameflowSession>('/lol-gameflow/v1/session')
  }

  /** Early exit game (close the game window) */
  earlyExitGame(): Promise<unknown> {
    return post('/lol-gameflow/v1/early-exit')
  }

  /** Surrender */
  surrender(): Promise<unknown> {
    return post('/lol-gameflow/v1/surrender')
  }

  /** Play again (return to lobby after the match and auto-queue) */
  playAgain(): Promise<unknown> {
    return post('/lol-lobby/v2/play-again')
  }

  // ==================== Champion select ====================

  /** Get the champion select session */
  getChampSelectSession(): Promise<ChampSelectSession> {
    return get<ChampSelectSession>('/lol-champ-select/v1/session')
  }

  /** Get the summoner state for a given cell in champion select */
  getChampSelectSummoner(cellId: number): Promise<ChampSelectSummoner> {
    return get<ChampSelectSummoner>(`/lol-champ-select/v1/summoners/${cellId}`)
  }

  /** Get the list of currently pickable champion IDs */
  getPickableChampionIds(): Promise<number[]> {
    return get<number[]>('/lol-champ-select/v1/pickable-champion-ids')
  }

  /** Get the list of currently bannable champion IDs */
  getBannableChampionIds(): Promise<number[]> {
    return get<number[]>('/lol-champ-select/v1/bannable-champion-ids')
  }

  /** Get the list of currently disabled champion IDs */
  getDisabledChampionIds(): Promise<number[]> {
    return get<number[]>('/lol-champ-select/v1/disabled-champion-ids')
  }

  /**
   * Lock a champion (complete a pick/ban action)
   *
   * Flow: find our own in-progress action in the current session,
   * PATCH the champion first, then POST complete to lock it in.
   *
   * @param championId Champion ID to lock
   * @param actionId Optional; specify the action ID directly (if omitted, the current in-progress action is found automatically)
   */
  async lockChampion(championId: number, actionId?: number): Promise<void> {
    let targetActionId = actionId

    if (targetActionId == null) {
      const session = await this.getChampSelectSession()
      const myAction = session.actions
        .flat(2)
        .find((a) => a.actorCellId === session.localPlayerCellId && a.isInProgress && !a.completed)

      if (!myAction) {
        throw new Error('[LCU] Could not find the current in-progress pick/ban action')
      }
      targetActionId = myAction.id
    }

    // Select the champion first
    await patch(`/lol-champ-select/v1/session/actions/${targetActionId}`, { championId })
    // Then lock it in
    await post(`/lol-champ-select/v1/session/actions/${targetActionId}/complete`)
  }

  /**
   * Select a champion only (do not lock)
   * Only PATCHes the champion; does not call complete to lock
   */
  async pickChampion(championId: number, actionId?: number): Promise<void> {
    let targetActionId = actionId

    if (targetActionId == null) {
      const session = await this.getChampSelectSession()
      const myAction = session.actions
        .flat(2)
        .find((a) => a.actorCellId === session.localPlayerCellId && a.isInProgress && !a.completed)

      if (!myAction) {
        throw new Error('[LCU] Could not find the current in-progress pick action')
      }
      targetActionId = myAction.id
    }

    await patch(`/lol-champ-select/v1/session/actions/${targetActionId}`, { championId })
  }

  /**
   * Update our own champion select info (skin, summoner spells, etc.)
   * @param selection Selection parameters
   */
  updateMySelection(selection: { selectedSkinId?: number; spell1Id?: number; spell2Id?: number; wardSkinId?: number }): Promise<unknown> {
    return patch('/lol-champ-select/v1/session/my-selection', selection)
  }

  /**
   * Reroll champion in ARAM
   * Consumes a reroll point and grants a random new champion
   */
  reroll(): Promise<unknown> {
    return post('/lol-champ-select/v1/session/my-selection/reroll')
  }

  /**
   * Take a champion from the ARAM shared pool (bench)
   * Returns your current champion to the pool in exchange for the specified champion
   * @param championId Champion ID to take from the pool
   */
  benchSwap(championId: number): Promise<unknown> {
    return post(`/lol-champ-select/v1/session/bench/swap/${championId}`)
  }

  /**
   * Get the list of champions in the current ARAM shared pool
   * Extracted from the session's benchChampions field
   */
  async getBenchChampions(): Promise<{ championId: number; isPriority: boolean }[]> {
    const session = await this.getChampSelectSession()
    return session.benchChampions
  }

  /**
   * Get detailed info for all players in this champion select phase
   * Includes summoner info, ranked stats, and recent match history
   * @returns Arrays of allied and enemy player info
   */
  async getChampSelectPlayers(): Promise<{
    myTeam: ChampSelectPlayerDetail[]
    theirTeam: ChampSelectPlayerDetail[]
  }> {
    const session = await this.getChampSelectSession()

    const fetchDetail = async (player: ChampSelectSession['myTeam'][number]): Promise<ChampSelectPlayerDetail> => {
      const resolvedPuuid = player.puuid
        || (player.nameVisibilityType === 'HIDDEN'
          ? deobfuscateChampSelectPuuid(player.obfuscatedPuuid)
          : '')
      try {
        const summoner = resolvedPuuid
          ? await this.getSummonerByPuuid(resolvedPuuid)
          : await this.getSummonerById(player.summonerId)
        const [ranked, matchHistory] = await Promise.all([
          this.getRankedStats(summoner.puuid).catch(() => null),
          this.getMatchHistory(summoner.puuid, 0, 19).catch(() => null),
        ])
        return {
          summonerId: player.summonerId || summoner.summonerId,
          championId: player.championId,
          assignedPosition: player.assignedPosition,
          gameName: summoner.gameName,
          tagLine: summoner.tagLine,
          summonerLevel: summoner.summonerLevel,
          puuid: summoner.puuid,
          profileIconId: summoner.profileIconId,
          ranked,
          recentMatches: matchHistory,
        }
      } catch {
        return {
          summonerId: player.summonerId,
          championId: player.championId,
          assignedPosition: player.assignedPosition,
          gameName: player.gameName || 'Unknown',
          tagLine: player.tagLine,
          summonerLevel: 0,
          puuid: resolvedPuuid,
          profileIconId: 0,
          ranked: null,
          recentMatches: null,
        }
      }
    }

    const [myTeam, theirTeam] = await Promise.all([
      Promise.all(session.myTeam.map(fetchDetail)),
      Promise.all(session.theirTeam.map(fetchDetail)),
    ])

    return { myTeam, theirTeam }
  }

  // ==================== Chat ====================

  /** Get the current user's chat status info */
  getChatMe(): Promise<ChatMe> {
    return get<ChatMe>('/lol-chat/v1/me')
  }

  /**
   * Change the player's online status
   * @param availability Online status: 'chat' (online) | 'away' (away) | 'dnd' (do not disturb) | 'offline' (invisible) | 'mobile' (mobile online)
   * @param statusMessage Optional custom status message
   */
  setAvailability(availability: Availability, statusMessage?: string): Promise<ChatMe> {
    const body: Partial<ChatMe> = { availability }
    if (statusMessage != null) {
      body.statusMessage = statusMessage
    }
    return put<ChatMe>('/lol-chat/v1/me', body)
  }

  /** Set a custom status message */
  setStatusMessage(statusMessage: string): Promise<ChatMe> {
    return put<ChatMe>('/lol-chat/v1/me', { statusMessage })
  }

  /** Get the chat conversation list */
  getChatConversations(): Promise<ChatConversation[]> {
    return get<ChatConversation[]>('/lol-chat/v1/conversations')
  }

  /** Get message history for a given conversation */
  getChatMessages(conversationId: string): Promise<ChatMessage[]> {
    return get<ChatMessage[]>(`/lol-chat/v1/conversations/${conversationId}/messages`)
  }

  /**
   * Send a message to a given conversation
   *
   * Note: The LCU API limits a single message to 2696 characters (including spaces); longer messages are truncated or rejected.
   * This is an API-level limit; the client frontend UI's 200-character limit is only frontend validation.
   *
   * @param conversationId Conversation ID
   * @param message Message content (string or full request body)
   */
  sendChatMessage(conversationId: string, message: string | SendChatMessageBody): Promise<ChatMessage> {
    const body: SendChatMessageBody = typeof message === 'string'
      ? { body: message, type: 'chat' }
      : message
    return post<ChatMessage>(`/lol-chat/v1/conversations/${conversationId}/messages`, body)
  }

  /**
   * Get the chat conversation for the current champion select phase
   * Finds the conversation with type 'championSelect' among all conversations
   * @returns The champion select chat conversation, or null if not in champion select
   */
  async getChampSelectConversation(): Promise<ChatConversation | null> {
    const conversations = await this.getChatConversations()
    return conversations.find((c) => c.type === 'championSelect') ?? null
  }

  /**
   * Send a message in champion select (one step)
   * Automatically finds the champion select chat conversation and sends the message
   * @param message Message content
   * @param type Message type: 'chat' (visible to all), 'celebration' (self only / yellow), 'system' (self only / system style)
   * @throws If not currently in champion select (championSelect conversation not found)
   */
  async sendChampSelectMessage(message: string, type?: 'chat' | 'celebration' | 'system' |'information' | string): Promise<ChatMessage> {
    const conversation = await this.getChampSelectConversation()
    if (!conversation) {
      throw new Error('[LCU] Not in champion select; championSelect conversation not found')
    }
    return this.sendChatMessage(conversation.id, { body: message, type: type ?? 'chat' })
  }

  // ==================== Queue info ====================

  /** Get all available queues (including localized names, game modes, maps, etc.) */
  getQueues(): Promise<GameQueue[]> {
    return get<GameQueue[]>('/lol-game-queues/v1/queues')
  }

  /** Get current game mode info */
  getCurrentGamemode(): Promise<unknown> {
    return get('/lol-lobby/v1/parties/gamemode')
  }

  /** Get all game modes */
  getGameModes(): Promise<unknown[]> {
    return get<unknown[]>('/lol-game-queues/v1/game-type-config')
  }

  /** Get all map info */
  getMaps(): Promise<unknown[]> {
    return get<unknown[]>('/lol-maps/v1/maps')
  }

  /** Get map asset data (including localized names for map skins / mutator modes) */
  getMapAssets(): Promise<unknown[]> {
    return get<unknown[]>('/lol-game-data/assets/v1/maps.json')
  }

  // ==================== Match history ====================

  /**
   * Get the match history list
   * @param puuid If omitted, queries the current player; if provided, queries the given player
   * @param begIndex Start index, default 0
   * @param endIndex End index, default 19 (20 matches total)
   */
  getMatchHistory(puuid?: string, begIndex = 0, endIndex = 19): Promise<MatchHistoryResponse> {
    const base = puuid
      ? `/lol-match-history/v1/products/lol/${puuid}/matches`
      : '/lol-match-history/v1/products/lol/current-summoner/matches'
    return get(`${base}?begIndex=${begIndex}&endIndex=${endIndex}`)
  }

  /**
   * Get details for a single match
   * @param gameId Match ID
   */
  getMatchDetail(gameId: number): Promise<MatchDetail> {
    return get<MatchDetail>(`/lol-match-history/v1/games/${gameId}`)
  }

  /**
   * Get timeline data for a single match
   * @param gameId Match ID
   */
  getMatchTimeline(gameId: number): Promise<unknown> {
    return get(`/lol-match-history/v1/game-timelines/${gameId}`)
  }

  /** Get summoners recently played with */
  getRecentlyPlayedSummoners(): Promise<unknown> {
    return get('/lol-match-history/v1/recently-played-summoners')
  }

  // ==================== Reward claims (pass / Grants) ====================

  /**
   * Get the reward grants list
   *
   * @param status Status filter; commonly `'PENDING_SELECTION'` (multi-choice rewards awaiting selection).
   *   If omitted, returns grants of all statuses.
   *
   * Each returned grant contains:
   * - `info.id`: grantId, needed when claiming/selecting
   * - `info.rewardGroupId` / `rewardGroup.id`: reward group id
   * - `rewardGroup.rewards[].id`: individual reward id (submitted when selecting)
   * - `rewardGroup.selectionStrategyConfig`: pick-N-of-M (null means granted directly, no selection needed)
   */
  getRewardGrants(status?: string): Promise<RewardsGrant[]> {
    const query = status ? `?status=${encodeURIComponent(status)}` : ''
    return get<RewardsGrant[]>(`/lol-rewards/v1/grants${query}`)
  }

  /**
   * Claim on demand: select and claim the specified rewards within a grant
   *
   * Only valid for `PENDING_SELECTION` (pick-N-of-M) rewards.
   *
   * @param grantId       grant id (from `RewardsGrant.info.id`)
   * @param rewardGroupId reward group id (from `rewardGroup.id`)
   * @param rewardIds     reward IDs to claim (from `rewardGroup.rewards[].id`);
   *                      the count must satisfy the min/max limits of `selectionStrategyConfig`
   */
  selectGrantReward(grantId: string, rewardGroupId: string, rewardIds: string[]): Promise<unknown> {
    return post(`/lol-rewards/v1/grants/${grantId}/select`, {
      grantId,
      rewardGroupId,
      selections: rewardIds,
    })
  }

  /**
   * Mark a grant as viewed (clears the client red dot), **does not mean claiming**.
   * @param grantIds List of grant ids
   */
  viewRewardGrants(grantIds: string[]): Promise<unknown> {
    return patch('/lol-rewards/v1/grants/view', grantIds)
  }

  // ==================== SGP Token ====================

  /**
   * Get the Entitlements Token (required for SGP match history queries)
   *
   * Return value:
   * - `accessToken`: JWT, used for `Authorization: Bearer {accessToken}` requests to SGP match history / match detail APIs
   * - `token`: Entitlements JWT (different format; some SGP APIs may need it)
   * - `issuer`: issuer URL, e.g. `http://hn1-k8s-bcs-internal.lol.qq.com:28088`
   *   the current server can be parsed from it (hn1 = Ionia, hn10 = Black Rose, etc.)
   * - `subject`: player PUUID
   * - `entitlements`: permission list (usually an empty array)
   *
   * Akari refreshes this automatically via the WS event `/entitlements/v1/token`; we fetch it on demand.
   */
  getEntitlementsToken(): Promise<SgpEntitlementsToken> {
    return get('/entitlements/v1/token')
  }

  /**
   * Get the League Session Token (required for general SGP queries)
   *
   * Returns a plain JWT string, used for `Authorization: Bearer {token}` requests to general SGP APIs (summoner/ranked, etc.).
   */
  getLeagueSessionToken(): Promise<string> {
    return get('/lol-league-session/v1/league-session-token')
  }

  /**
   * Infer the current SGP server ID from the Entitlements Token issuer
   *
   * Resolution strategy (multi-source fallback):
   * 1. Prefer `platformId` from `/lol-chat/v1/me`, which in the Pengu environment is closest to Akari's
   *    `--region` / `--rso_platform_id` source.
   * 2. Fallback: parse from the Entitlements Token issuer.
   * 3. All results must hit the `SGP_SERVERS` config, otherwise fallback continues.
   *
   * Known issues (compared with LeagueAkari):
   * - LeagueAkari gets it from LeagueClient.exe command-line args `--region` / `--rso_platform_id`,
   *   the official and most reliable source. But Pengu Loader plugins cannot access command-line args.
   * - Some CN server regions' issuers do not contain `k8s` (e.g. NJ100, Union Region 1), so the old regex fails to match.
   * - Non-CN issuer subdomains may not match SGP_SERVERS keys (e.g. EUW1 → EUW, EUNE → EUN1).
   */
  async getSgpServerId(): Promise<string> {
    // Akari uses client launch args; inside Pengu, prefer ChatMe.platformId as the closest approximation.
    const fromPlatformId = await this._parseSgpServerIdFromPlatformId()
    if (fromPlatformId) return fromPlatformId

    // Fallback: parse from the issuer. Non-CN issuers are sometimes routing clusters like euc1/apne1/usw2/apse1;
    // these regional keys only retain match-history capability and do not represent an exact platform.
    const fromIssuer = this._parseSgpServerIdFromIssuer()
    if (fromIssuer) return fromIssuer

    return ''
  }

  /** Parse the SGP server ID from the issuer URL */
  private _parseSgpServerIdFromIssuer(): string {
    const tokenRes = this._entitlementsToken
    if (!tokenRes) return ''

    const issuer = tokenRes.issuer ?? ''

    // CN server: match issuers under the lol.qq.com domain
    // Known formats:
    //   http://hn1-k8s-bcs-internal.lol.qq.com:28088  (with k8s)
    //   http://nj100-bcs-internal.lol.qq.com:28088     (without k8s)
    // Extract the first subdomain segment (the server code), ignoring middle segments like -k8s
    const tencentMatch = issuer.match(/https?:\/\/([a-z0-9]+)(?:-[a-z0-9]+)*\.lol\.qq\.com/)
    if (tencentMatch) {
      const serverCode = tencentMatch[1].toUpperCase() // e.g. "HN1", "NJ100"
      return normalizeSgpServerKey(`TENCENT_${serverCode}`)
    }

    // Non-CN: match pvp.net domains
    // Known formats:
    //   https://euw1-red.lol.sgp.pvp.net
    //   https://euw-red.lol.sgp.pvp.net
    //   https://na-red.lol.sgp.pvp.net
    //   https://kr-red.lol.sgp.pvp.net
    const externalMatch = issuer.match(/https?:\/\/([a-z0-9]+)-[a-z0-9]+\.lol\.sgp\.pvp\.net/)
      ?? issuer.match(/https?:\/\/([a-z0-9]+)-[a-z0-9]+\.(?:lol\.)?sgp\.pvp\.net/)
      ?? issuer.match(/https?:\/\/([a-z0-9]+)-/)
    if (externalMatch) {
      const rawCode = externalMatch[1].toUpperCase()
      // The issuer subdomain may not match the SGP_SERVERS key and needs mapping
      return normalizeSgpServerKey(rawCode)
    }

    return ''
  }

  /** Parse the SGP server ID from /lol-chat/v1/me's platformId (fallback) */
  private async _parseSgpServerIdFromPlatformId(): Promise<string> {
    try {
      const me = await this.getChatMe()
      const platformId = me.platformId?.toUpperCase() ?? ''
      if (!platformId) return ''

      // CN server platformIds: HN1, HN10, NJ100, TJ100, etc.
      // Need to add the TENCENT_ prefix
      if (TENCENT_PLATFORM_IDS.has(platformId)) {
        return normalizeSgpServerKey(`TENCENT_${platformId}`)
      }

      // Non-CN platformIds: EUW1, NA1, KR, JP1, etc.
      // May not match SGP_SERVERS keys and needs mapping
      return normalizeSgpServerKey(platformId)
    } catch {
      return ''
    }
  }

  /**
   * Query match history through SGP
   *
   * Advantages over the LCU API:
   * - Supports the `tag` parameter to filter by queue mode (e.g. `q_450` queries ARAM only)
   * - No browser caching issues
   * - Cross-region queries on the CN server
   * - Exceeds the LCU 100-match limit
   *
   * @param puuid Player PUUID
   * @param options Query parameters
   * @param options.startIndex Start index (default 0; note: SGP uses startIndex, not LCU's begIndex)
   * @param options.count Number to fetch (default 100; note: SGP uses count, not LCU's endIndex)
   * @param options.tag Filter by queue mode, e.g. `q_450` (ARAM); omit to query all modes. Generate with `queueIdToTag()`.
   */
  async getSgpMatchHistory(puuid: string, options?: {
    startIndex?: number
    count?: number
    tag?: string
  }): Promise<SgpMatchHistoryLol> {
    const debugContext: {
      platformId: string
      sgpServerId: string
      matchHistoryBaseUrl: string
      requestUrl: string
      issuer: string
    } = {
      platformId: '',
      sgpServerId: '',
      matchHistoryBaseUrl: '',
      requestUrl: '',
      issuer: this._entitlementsToken?.issuer ?? '',
    }

    try {
      const chatMe = await this.getChatMe().catch(() => null)
      debugContext.platformId = chatMe?.platformId ?? ''

      const token = this._entitlementsToken ?? await this.getEntitlementsToken()
      if (!this._entitlementsToken) {
        this._entitlementsToken = token
      }
      debugContext.issuer = token.issuer ?? debugContext.issuer

      const sgpServerId = await this.getSgpServerId()
      debugContext.sgpServerId = sgpServerId
      const server = SGP_SERVERS[sgpServerId.toUpperCase()]
      debugContext.matchHistoryBaseUrl = server?.matchHistory ?? ''
      if (!server?.matchHistory) {
        throw new Error(`[SGP] Server config not found: ${sgpServerId}`)
      }

      const params = new URLSearchParams()
      params.set('startIndex', String(options?.startIndex ?? 0))
      params.set('count', String(options?.count ?? 100))
      if (options?.tag) {
        params.set('tag', options.tag)
      }

      const url = `${server.matchHistory}/match-history-query/v1/products/lol/player/${puuid}/SUMMARY?${params}`
      debugContext.requestUrl = url

      const resp = await fetch(url, {
        headers: {
          'Authorization': `Bearer ${token.accessToken}`,
          'User-Agent': 'LeagueOfLegendsClient/14.13.596.7996 (rcp-be-lol-match-history)',
        },
      })

      if (!resp.ok) {
        const body = await resp.text().catch(() => '')
        throw new Error(`[SGP] Request failed: ${resp.status} ${resp.statusText} ${body.slice(0, 1000)}`)
      }

      return resp.json()
    } catch (err) {
      console.error('[SGP] Match history query failed, falling back to the client native match history API', {
        platformId: debugContext.platformId || 'unknown',
        sgpServerId: debugContext.sgpServerId || 'unknown',
        matchHistoryBaseUrl: debugContext.matchHistoryBaseUrl || 'unknown',
        issuer: debugContext.issuer || 'unknown',
        puuid,
        startIndex: options?.startIndex ?? 0,
        count: options?.count ?? 100,
        tag: options?.tag ?? '',
        requestUrl: debugContext.requestUrl || 'not-built',
        errorName: err instanceof Error ? err.name : typeof err,
        errorMessage: err instanceof Error ? err.message : String(err),
        error: err,
      })
      return this.getNativeMatchHistoryAsSgp(puuid, options)
    }
  }

  private async getNativeMatchHistoryAsSgp(puuid: string, options?: {
    startIndex?: number
    count?: number
    tag?: string
  }): Promise<SgpMatchHistoryLol> {
    const startIndex = Math.max(0, options?.startIndex ?? 0)
    const count = Math.max(1, options?.count ?? 100)
    const queueId = this.parseQueueIdFromSgpTag(options?.tag)

    // The LCU native API does not support tag. When filtering by queue, filter the latest 100 matches locally then emulate SGP pagination.
    const begIndex = queueId ? 0 : startIndex
    const endIndex = queueId
      ? 99
      : startIndex + count - 1
    const native = await this.getMatchHistory(puuid, begIndex, endIndex)
    const nativeGames = native.games?.games ?? []
    const filteredGames = queueId
      ? nativeGames.filter((game) => game.queueId === queueId).slice(startIndex, startIndex + count)
      : nativeGames

    return {
      games: filteredGames.map((game) => this.mapNativeMatchGameToSgpGame(game)),
    }
  }

  private parseQueueIdFromSgpTag(tag: string | undefined): number | null {
    const match = tag?.match(/^q_(\d+)$/)
    if (!match) return null

    const queueId = Number.parseInt(match[1], 10)
    return Number.isFinite(queueId) && queueId > 0 ? queueId : null
  }

  private mapNativeMatchGameToSgpGame(game: MatchGame): SgpGameSummaryLol {
    const identitiesByParticipantId = new Map<number, ParticipantIdentity>()
    game.participantIdentities.forEach((identity) => {
      identitiesByParticipantId.set(identity.participantId, identity)
    })

    const participants = game.participants.map((participant) => {
      return this.mapNativeParticipantToSgpParticipant(participant, identitiesByParticipantId.get(participant.participantId), game.gameDuration)
    })

    return {
      metadata: {
        product: 'lol',
        tags: [`q_${game.queueId}`],
        participants: participants.map((participant) => participant.puuid).filter(Boolean),
        timestamp: new Date(game.gameCreation).toISOString(),
        data_version: '',
        info_type: 'SUMMARY',
        match_id: `${game.platformId}_${game.gameId}`,
        private: false,
      },
      json: {
        endOfGameResult: game.endOfGameResult,
        gameCreation: game.gameCreation,
        gameDuration: game.gameDuration,
        gameEndTimestamp: game.gameCreation + game.gameDuration * 1000,
        gameId: game.gameId,
        gameMode: game.gameMode,
        gameModeMutators: game.gameModeMutators ?? [],
        gameName: '',
        gameStartTimestamp: game.gameCreation,
        gameType: game.gameType,
        gameVersion: game.gameVersion,
        mapId: game.mapId,
        participants,
        platformId: game.platformId,
        queueId: game.queueId,
        seasonId: game.seasonId,
        teams: game.teams.map((team) => this.mapNativeTeamToSgpTeam(team)),
        tournamentCode: '',
      },
    }
  }

  private mapNativeTeamToSgpTeam(team: MatchTeam): SgpTeam {
    return {
      bans: [],
      objectives: {
        baron: { first: team.firstBaron, kills: team.baronKills },
        champion: { first: team.firstBlood, kills: 0 },
        dragon: { first: team.firstDargon, kills: team.dragonKills },
        horde: { first: false, kills: team.hordeKills },
        inhibitor: { first: team.firstInhibitor, kills: team.inhibitorKills },
        riftHerald: { first: false, kills: team.riftHeraldKills },
        tower: { first: team.firstTower, kills: team.towerKills },
      },
      teamId: team.teamId,
      win: team.win === 'Win',
    }
  }

  private mapNativeParticipantToSgpParticipant(
    participant: Participant,
    identity: ParticipantIdentity | undefined,
    gameDuration: number,
  ): SgpParticipantLol {
    const stats = participant.stats
    const player = identity?.player
    const timePlayed = gameDuration || 0
    const perks: SgpPerks = {
      statPerks: {
        defense: 0,
        flex: 0,
        offense: 0,
      },
      styles: [
        {
          description: 'primaryStyle',
          style: stats.perkPrimaryStyle || 0,
          selections: [
            { perk: stats.perk0 || 0, var1: stats.perk0Var1 || 0, var2: stats.perk0Var2 || 0, var3: stats.perk0Var3 || 0 },
            { perk: stats.perk1 || 0, var1: stats.perk1Var1 || 0, var2: stats.perk1Var2 || 0, var3: stats.perk1Var3 || 0 },
            { perk: stats.perk2 || 0, var1: stats.perk2Var1 || 0, var2: stats.perk2Var2 || 0, var3: stats.perk2Var3 || 0 },
            { perk: stats.perk3 || 0, var1: stats.perk3Var1 || 0, var2: stats.perk3Var2 || 0, var3: stats.perk3Var3 || 0 },
          ],
        },
        {
          description: 'subStyle',
          style: stats.perkSubStyle || 0,
          selections: [
            { perk: stats.perk4 || 0, var1: stats.perk4Var1 || 0, var2: stats.perk4Var2 || 0, var3: stats.perk4Var3 || 0 },
            { perk: stats.perk5 || 0, var1: stats.perk5Var1 || 0, var2: stats.perk5Var2 || 0, var3: stats.perk5Var3 || 0 },
          ],
        },
      ],
    }

    const challenges = {
      damagePerMinute: timePlayed > 0 ? (stats.totalDamageDealtToChampions / timePlayed) * 60 : 0,
      goldPerMinute: timePlayed > 0 ? (stats.goldEarned / timePlayed) * 60 : 0,
      kda: stats.deaths > 0 ? (stats.kills + stats.assists) / stats.deaths : stats.kills + stats.assists,
      visionScorePerMinute: timePlayed > 0 ? (stats.visionScore / timePlayed) * 60 : 0,
    } as SgpParticipantLol['challenges']

    return {
      PlayerBehavior: { PlayerBehavior_IsHeroInCombat: 0 },
      PlayerScore0: stats.playerScore0 || 0,
      PlayerScore1: stats.playerScore1 || 0,
      PlayerScore2: stats.playerScore2 || 0,
      PlayerScore3: stats.playerScore3 || 0,
      PlayerScore4: stats.playerScore4 || 0,
      PlayerScore5: stats.playerScore5 || 0,
      PlayerScore6: stats.playerScore6 || 0,
      PlayerScore7: stats.playerScore7 || 0,
      PlayerScore8: stats.playerScore8 || 0,
      PlayerScore9: stats.playerScore9 || 0,
      PlayerScore10: 0,
      PlayerScore11: 0,
      assists: stats.assists,
      challenges,
      champExperience: 0,
      champLevel: stats.champLevel,
      championId: participant.championId,
      championName: '',
      championTransform: 0,
      damageDealtToBuildings: stats.damageDealtToTurrets,
      damageDealtToEpicMonsters: 0,
      damageDealtToObjectives: stats.damageDealtToObjectives,
      damageDealtToTurrets: stats.damageDealtToTurrets,
      damageSelfMitigated: stats.damageSelfMitigated,
      deaths: stats.deaths,
      detectorWardsPlaced: stats.visionWardsBoughtInGame,
      doubleKills: stats.doubleKills,
      dragonKills: 0,
      eligibleForProgression: true,
      firstBloodAssist: stats.firstBloodAssist,
      firstBloodKill: stats.firstBloodKill,
      firstTowerAssist: stats.firstTowerAssist,
      firstTowerKill: stats.firstTowerKill,
      gameEndedInEarlySurrender: stats.gameEndedInEarlySurrender,
      gameEndedInSurrender: stats.gameEndedInSurrender,
      goldEarned: stats.goldEarned,
      goldSpent: stats.goldSpent,
      individualPosition: participant.timeline?.lane || '',
      inhibitorKills: stats.inhibitorKills,
      item0: stats.item0,
      item1: stats.item1,
      item2: stats.item2,
      item3: stats.item3,
      item4: stats.item4,
      item5: stats.item5,
      item6: stats.item6,
      killingSprees: stats.killingSprees,
      kills: stats.kills,
      lane: participant.timeline?.lane || '',
      largestCriticalStrike: stats.largestCriticalStrike,
      largestKillingSpree: stats.largestKillingSpree,
      largestMultiKill: stats.largestMultiKill,
      longestTimeSpentLiving: stats.longestTimeSpentLiving,
      magicDamageDealt: stats.magicDamageDealt,
      magicDamageDealtToChampions: stats.magicDamageDealtToChampions,
      magicDamageTaken: stats.magicalDamageTaken,
      missions: {},
      neutralMinionsKilled: stats.neutralMinionsKilled,
      participantId: participant.participantId,
      pentaKills: stats.pentaKills,
      perks,
      physicalDamageDealt: stats.physicalDamageDealt,
      physicalDamageDealtToChampions: stats.physicalDamageDealtToChampions,
      physicalDamageTaken: stats.physicalDamageTaken,
      placement: stats.subteamPlacement,
      playerAugment1: stats.playerAugment1,
      playerAugment2: stats.playerAugment2,
      playerAugment3: stats.playerAugment3,
      playerAugment4: stats.playerAugment4,
      playerAugment5: stats.playerAugment5,
      playerAugment6: stats.playerAugment6,
      playerSubteamId: stats.playerSubteamId,
      profileIcon: player?.profileIcon ?? 0,
      puuid: player?.puuid ?? '',
      quadraKills: stats.quadraKills,
      riotIdGameName: player?.gameName ?? player?.summonerName ?? '',
      riotIdTagline: player?.tagLine ?? '',
      role: participant.timeline?.role || '',
      roleBoundItem: stats.roleBoundItem,
      sightWardsBoughtInGame: stats.sightWardsBoughtInGame,
      spell1Id: participant.spell1Id,
      spell2Id: participant.spell2Id,
      subteamPlacement: stats.subteamPlacement,
      summonerId: player?.summonerId ?? 0,
      summonerLevel: 0,
      summonerName: player?.summonerName ?? player?.gameName ?? '',
      teamEarlySurrendered: stats.teamEarlySurrendered,
      teamId: participant.teamId,
      teamPosition: participant.timeline?.lane || '',
      timeCCingOthers: stats.timeCCingOthers,
      timePlayed,
      totalDamageDealt: stats.totalDamageDealt,
      totalDamageDealtToChampions: stats.totalDamageDealtToChampions,
      totalDamageShieldedOnTeammates: 0,
      totalDamageTaken: stats.totalDamageTaken,
      totalHeal: stats.totalHeal,
      totalHealsOnTeammates: 0,
      totalMinionsKilled: stats.totalMinionsKilled,
      totalTimeCCDealt: stats.totalTimeCrowdControlDealt,
      totalTimeSpentDead: 0,
      totalUnitsHealed: stats.totalUnitsHealed,
      tripleKills: stats.tripleKills,
      trueDamageDealt: stats.trueDamageDealt,
      trueDamageDealtToChampions: stats.trueDamageDealtToChampions,
      trueDamageTaken: stats.trueDamageTaken,
      turretKills: stats.turretKills,
      turretTakedowns: stats.turretKills,
      turretsLost: 0,
      unrealKills: stats.unrealKills,
      visionScore: stats.visionScore,
      visionWardsBoughtInGame: stats.visionWardsBoughtInGame,
      wardsKilled: stats.wardsKilled,
      wardsPlaced: stats.wardsPlaced,
      win: stats.win,
      allInPings: 0,
      assistMePings: 0,
      baronKills: 0,
      basicPings: 0,
      commandPings: 0,
      consumablesPurchased: 0,
      dangerPings: 0,
      enemyMissingPings: 0,
      enemyVisionPings: 0,
      getBackPings: 0,
      holdPings: 0,
      inhibitorTakedowns: stats.inhibitorKills,
      inhibitorsLost: 0,
      itemsPurchased: 0,
      needVisionPings: 0,
      nexusKills: 0,
      nexusLost: 0,
      nexusTakedowns: 0,
      objectivesStolen: 0,
      objectivesStolenAssists: 0,
      onMyWayPings: 0,
      pushPings: 0,
      retreatPings: 0,
      spell1Casts: 0,
      spell2Casts: 0,
      spell3Casts: 0,
      spell4Casts: 0,
      summoner1Casts: 0,
      summoner2Casts: 0,
      totalAllyJungleMinionsKilled: stats.neutralMinionsKilledTeamJungle,
      totalEnemyJungleMinionsKilled: stats.neutralMinionsKilledEnemyJungle,
      visionClearedPings: 0,
    }
  }

  // ==================== Friends ====================

  /**
   * Get the friends list
   * Includes each friend's online status, game status, gameId, etc.
   */
  getFriends(): Promise<ChatFriend[]> {
    return get<ChatFriend[]>('/lol-chat/v1/friends')
  }

  // ==================== Game assets ====================

  /** Get the current client's game version (e.g. "14.7.580.1234") */
  getGameVersion(): Promise<string> {
    return get<string>('/lol-patch/v1/game-version')
  }

  /** Get all item data (including iconPath / description) */
  getItems(): Promise<Array<{ id: number; iconPath: string; name: string; description?: string; shortDescription?: string; longDescription?: string; price?: number; priceTotal?: number }>> {
    return get('/lol-game-data/assets/v1/items.json')
  }

  /** Get all summoner spell data (including iconPath) */
  getSummonerSpells(): Promise<SummonerSpellData[]> {
    return get('/lol-game-data/assets/v1/summoner-spells.json')
  }

  /** Get all champion summary data (including squarePortraitPath) */
  getChampionSummary(): Promise<ChampionSummaryData[]> {
    return get('/lol-game-data/assets/v1/champion-summary.json')
  }

  /** Get all rune data (including iconPath / description, for individual rune IDs) */
  getPerks(): Promise<Array<{ id: number; iconPath: string; name: string; shortDesc?: string; longDesc?: string; description?: string }>> {
    return get('/lol-game-data/assets/v1/perks.json')
  }

  /** Get all rune style data (corresponding to perkPrimaryStyle / perkSubStyle) */
  getPerkStyles(): Promise<{ styles: Array<{ id: number; iconPath: string; name: string }> }> {
    return get('/lol-game-data/assets/v1/perkstyles.json')
  }

  /** Get Arena / Hextech mode augment data */
  getAugments(): Promise<Array<{ id: number; nameTRA: string; simpleNameTRA: string; augmentSmallIconPath: string; rarity: string }>> {
    return get('/lol-game-data/assets/v1/cherry-augments.json')
  }

  // ==================== Banner / challenge identity ====================

  /** Get the challenge banner inventory owned by the current account */
  async getRegaliaBannerInventory(): Promise<RegaliaBannerInventory> {
    const raw = await get<unknown>('/lol-regalia/v3/inventory/REGALIA_BANNER')
    return normalizeRegaliaBannerInventory(raw)
  }

  /** Get the current summoner's Regalia configuration */
  getRegalia(): Promise<RegaliaInfo> {
    return get<RegaliaInfo>('/lol-regalia/v2/current-summoner/regalia')
  }

  /** Update the current summoner's Regalia configuration */
  updateRegalia(payload: RegaliaUpdatePayload): Promise<void> {
    return put<void>('/lol-regalia/v2/current-summoner/regalia', payload)
  }

  /** Update challenge identity preferences, e.g. banner and challenge badge display; pass an empty challengeIds array to clear all three slots */
  updateChallengePlayerPreferences(payload: ChallengePlayerPreferencesPayload): Promise<void> {
    return post<void>('/lol-challenges/v1/update-player-preferences', payload)
  }

  /** Apply a challenge banner */
  applyRegaliaBanner(bannerId: string): Promise<void> {
    return this.updateChallengePlayerPreferences({ bannerAccent: bannerId })
  }

  /** Get the player's rune pages */
  getRunePages(): Promise<RunePage[]> {
    return get<RunePage[]>('/lol-perks/v1/pages')
  }

  /** Create a rune page */
  createRunePage(page: RunePagePayload): Promise<RunePage> {
    return post<RunePage>('/lol-perks/v1/pages', page)
  }

  /** Update the specified rune page */
  updateRunePage(id: number, page: RunePagePayload): Promise<RunePage> {
    return put<RunePage>(`/lol-perks/v1/pages/${id}`, page)
  }

  /** Delete the specified rune page */
  deleteRunePage(id: number): Promise<void> {
    return del<void>(`/lol-perks/v1/pages/${id}`)
  }

  /** Create or update the Sona-managed rune page and set it as the active page */
  async applyRunePage(page: Omit<RunePagePayload, 'current'>): Promise<RunePage> {
    const payload: RunePagePayload = {
      ...page,
      current: true,
    }
    const pages = await this.getRunePages()
    const isEditable = (p: RunePage) => p.isEditable !== false
    const isSonaManaged = (p: RunePage) => /\s-\s*Sona$/i.test(p.name)
    const cleanupDuplicateSonaPages = async (keepId: number) => {
      await Promise.allSettled(
        pages
          .filter((p) => p.id !== keepId && isSonaManaged(p) && p.isDeletable !== false)
          .map((p) => this.deleteRunePage(p.id)),
      )
    }

    const existing = pages.find((p) => p.name === page.name && p.isEditable !== false)
    if (existing) {
      const updated = await this.updateRunePage(existing.id, payload)
      await cleanupDuplicateSonaPages(existing.id)
      return updated
    }

    const managed = pages.find((p) => isSonaManaged(p) && isEditable(p))
    if (managed) {
      const updated = await this.updateRunePage(managed.id, payload)
      await cleanupDuplicateSonaPages(managed.id)
      return updated
    }

    try {
      return await this.createRunePage(payload)
    } catch (err) {
      const fallback = pages.find((p) => p.current && p.isEditable !== false) ?? pages.find((p) => p.isEditable !== false)
      if (fallback) {
        return this.updateRunePage(fallback.id, payload)
      }
      throw err
    }
  }


  // ==================== Notifications ====================


  /**
   * Send a native client notification (bottom-right popup)
   * @param title Notification title
   * @param details Notification content
   */
  sendNotification(title: string, details: string): Promise<unknown> {
    return post('/player-notifications/v1/notifications', {
      detailKey: 'pre_translated_details',
      titleKey: 'pre_translated_title',
      backgroundUrl: '',
      data: { title, details },
      iconUrl: '/lol-game-data/assets/v1/profile-icons/3867.jpg',// https://heimerdinger.lol/index.php/icon/sona-champie-icon-5s8jq
      source: 'sona',
      state: 'toast',
      type: 'string',
    })
  }

  // ==================== Client settings backup/restore ====================

  private async getPuuid(): Promise<string> {
    const session = await get<{ puuid: string }>('/lol-login/v1/session')
    if (!session.puuid) throw new Error('Failed to obtain PUUID')
    return session.puuid
  }

  private loadAllBackups(puuid: string): Record<string, GameSettingsBackup> {
    const allBackups = store.get('gameSettingsBackups')
    return allBackups[puuid] ?? {}
  }

  private saveAllBackups(puuid: string, data: Record<string, GameSettingsBackup>) {
    store.set('gameSettingsBackups', {
      ...store.get('gameSettingsBackups'),
      [puuid]: data,
    })
  }

  /** Get general game settings (graphics, audio, HUD, etc., corresponding to game.cfg) */
  getGameSettings(): Promise<unknown> {
    return get('/lol-game-settings/v1/game-settings')
  }

  /** Get hotkey settings (the hotkey section of PersistedSettings.json) */
  getInputSettings(): Promise<unknown> {
    return get('/lol-game-settings/v1/input-settings')
  }

  /**
   * Create a named backup (fetches both general settings + hotkey settings)
   * @param name User-defined backup name
   */
  async backupSettings(name: string): Promise<boolean> {
    try {
      const puuid = await this.getPuuid()
      const [general, input] = await Promise.all([
        this.getGameSettings(),
        this.getInputSettings(),
      ])
      const all = this.loadAllBackups(puuid)
      all[name] = { general, input, timestamp: Date.now() }
      this.saveAllBackups(puuid, all)
      return true
    } catch {
      return false
    }
  }

  /**
   * Restore the backup with the given name and write it to disk
   * @param name Backup name
   */
  async restoreSettings(name: string): Promise<boolean> {
    try {
      const puuid = await this.getPuuid()
      const all = this.loadAllBackups(puuid)
      const backup = all[name]
      if (!backup) throw new Error(`Backup "${name}" does not exist`)

      // Step 1: restore general settings (game-settings)
      if (backup.general) {
        await patch('/lol-game-settings/v1/game-settings', backup.general)
      }

      // Step 2: restore hotkey settings (input-settings)
      if (backup.input) {
        await patch('/lol-game-settings/v1/input-settings', backup.input)
      }

      // Step 3: force write to disk
      await post('/lol-game-settings/v1/save')
      return true
    } catch {
      return false
    }
  }

  /**
   * Delete the backup with the given name
   * @param name Backup name
   */
  async deleteBackup(name: string): Promise<boolean> {
    try {
      const puuid = await this.getPuuid()
      const all = this.loadAllBackups(puuid)
      if (!(name in all)) return false
      delete all[name]
      this.saveAllBackups(puuid, all)
      return true
    } catch {
      return false
    }
  }

  /**
   * Get all backups (sorted newest first)
   */
  async listBackups(): Promise<{ name: string; timestamp: number }[]> {
    try {
      const puuid = await this.getPuuid()
      const all = this.loadAllBackups(puuid)
      return Object.entries(all)
        .map(([name, data]) => ({ name, timestamp: data.timestamp ?? 0 }))
        .sort((a, b) => b.timestamp - a.timestamp)
    } catch {
      return []
    }
  }

  // ==================== WebSocket events ====================

  private observeUriOnSocket(uri: string) {
    if (!this.penguContext) {
      console.warn('[LCUManager] PenguContext is not bound; cannot listen to events. Call lcu.bindContext(context) first')
      return
    }

    if (this.observedUris.has(uri)) {
      console.log('[LCUManager] URI already subscribed on the underlying socket; skipping duplicate observe: %s', uri)
      return
    }

    this.observedUris.add(uri)
    console.log('[LCUManager] Subscribing URI on current socket: %s', uri)
    this.penguContext.socket.observe(uri, (data) => {
      console.log('[LCUManager] WS event received → uri=%s, data=%o', uri, data)
      const message = data as LCUEventMessage
      const cbs = this.eventListeners.get(uri)
      cbs?.forEach((cb) => cb(message))
    })
  }

  /**
   * Listen to LCU WebSocket events
   *
   * Implemented via Pengu Loader's context.socket.observe.
   * Supports registering multiple callbacks for the same URI.
   *
   * @param uri Event URI (e.g. '/lol-gameflow/v1/gameflow-phase')
   * @param callback Event callback
   * @returns A function that cancels the listener
   *
   * @example
   * ```ts
   * const unsubscribe = lcu.observe('/lol-gameflow/v1/gameflow-phase', (event) => {
   *   console.log('Phase changed:', event.data)
   * })
   *
   * // Cancel the listener later
   * unsubscribe()
   * ```
   */
  observe(uri: string, callback: EventCallback): () => void {
    console.log('[LCUManager] observe() called → uri=%s, hasContext=%s', uri, String(Boolean(this.penguContext)))
    console.log('[LCUManager] eventListeners has uri? %s, listeners count: %d', this.eventListeners.has(uri), this.eventListeners.get(uri)?.size ?? 0)

    let listeners = this.eventListeners.get(uri)
    if (!listeners) {
      listeners = new Set()
      this.eventListeners.set(uri, listeners)
    }

    listeners.add(callback)
    this.observeUriOnSocket(uri)

    // Return the unsubscribe function
    return () => {
      const currentListeners = this.eventListeners.get(uri)
      currentListeners?.delete(callback)
      if (currentListeners && currentListeners.size === 0) {
        this.eventListeners.delete(uri)
      }
    }
  }


  /**
   * Disconnect all WebSocket event listeners
   * Should be called when the plugin is unloaded
   */
  disconnect() {
    if (this.penguContext) {
      this.penguContext.socket.disconnect()
    }
    this.eventListeners.clear()
    this.observedUris.clear()
  }

}

// ==================== Singleton export ====================

/** LCU manager singleton */
export const lcu = new LCUManager()
