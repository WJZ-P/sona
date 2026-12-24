/**
 * Feature management module
 *
 * Listens for store config changes and automatically enables/disables the corresponding plugin features.
 * Just call initFeatures() in load() of index.tsx.
 */

import { logger } from '@/index'
import { store } from '@/lib/store'
import { lcu, LcuEventUri, queueIdToTag } from '@/lib/lcu'
import type { LCUEventMessage, GameflowPhase, ChampSelectSession } from '@/lib/lcu'
import { injector } from '@/lib/InjectorManager'
import { sleep } from '@/lib/utils'
import { updateBalanceBuffTooltip } from '@/lib/features/balance-buff-viewer'
import { updateChampSelectQuitButton } from '@/lib/features/champselect-quit-button'
import { updateAutoAccept } from '@/lib/features/auto-accept'
import { updateAllowDeclineAfterAccept } from '@/lib/features/ready-check-control'
import { updateHideEsportsPopup } from '@/lib/features/hide-esports-popup'
import { updateDebugGameflow } from '@/lib/features/debug-gameflow'
import { updateUnlockStatus } from '@/lib/features/unlock-status'
import { updateBenchNoCooldown } from '@/lib/features/bench-no-cooldown'
import { updateGlobalParticle } from '@/lib/features/global-particle'
import { updateFriendSmartGroup } from '@/lib/features/friend-smart-group'
import { updateEnhancedFriendGameStatus } from '@/lib/features/enhanced-friend-game-status'
import { updateLobbyMemberMatchHistory } from '@/lib/features/lobby-member-match-history'
import { updateAutoHonor } from '@/lib/features/auto-honor'
import { updateAutoLockChampion } from '@/lib/features/auto-lock-champion'
import { updateAutoBanChampion } from '@/lib/features/auto-ban-champion'
import { applyRankDisguise, updateRankDisguise } from '@/lib/features/rank-disguise'
import { updateCustomProfileBg } from '@/lib/features/profile-background'
import { updateCustomBanner } from '@/lib/features/custom-banner'
import { updateGameAnalysisPopup } from '@/lib/features/game-analysis-popup'
import { updateAutoReturnToLobby } from '@/lib/features/auto-return-to-lobby'
import { updateOpggBuildRecommendation } from '@/lib/features/opgg-build-recommendation'
import { updateBeautifyCustomAvatar } from '@/lib/features/beautify-client/custom-avatar'
import { initSocialSidebarGlass, updateSocialSidebarGlassConfig } from '@/lib/features/beautify-client/social-sidebar-glass'
import { initBeautifyNavbarBlur, updateBeautifyNavbarBlur } from '@/lib/features/beautify-client/navbar-blur'
import { refreshSocialSidebarCollapsed, updateSocialSidebarCollapse } from '@/lib/features/beautify-client/social-sidebar-collapse'
import { initBeautifyNavbarLines, updateBeautifyNavbarLines } from '@/lib/features/beautify-client/navbar-lines'
import { initSummonerNameEffect, updateSummonerNameEffect } from '@/lib/features/beautify-client/summoner-name-effect'
import { updateBeautifyHomepageBackground, updateBeautifyHomepageBackgroundAdjustments, updateBeautifyHomepageBackgroundGlassConfig } from '@/lib/features/beautify-client/homepage-background'
import { updateBeautifyWallpaperMode, updateBeautifyWallpaperModeGlassConfig, updateBeautifyWallpaperSceneConfig } from '@/lib/features/beautify-client/wallpaper-mode'
import { updateGameModeFilter } from '@/lib/features/game-mode-filter'
import { updateQuickLobbyMode } from '@/lib/features/quick-lobby-mode'
import { preloadChampSelectTierBadgeData, updateChampSelectTierBadge } from '@/lib/features/champselect-tier-badge'
import { setAvailabilityHijackEnabled, setHideTFTEnabled, setHideClassicModeEnabled, setHideRightNavTextEnabled } from '@/lib/injections'
import {
  calculateSonaPlayerStrengthScore,
  filterSonaStrengthGamesByQueue,
  shouldSkipSonaStrengthGame,
  type SonaPlayerStrengthScore,
} from '@/lib/player-strength-score'
import { calculateHexMayhemScore, isHexMayhemGameMode, type HexMayhemScore } from '@/lib/hex-mayhem-score'
import { getQueue } from '@/lib/assets'
import { deobfuscateChampSelectPuuid } from '@/lib/champ-select-puuid'
import { translate } from '@/i18n'

// ==================== Shared: query teammate win rates ====================

type ChampSelectTeamPlayer = ChampSelectSession['myTeam'][number]

interface TeammateStats {
  floor: number
  summonerId: number
  puuid: string
  obfuscatedSummonerId: number
  obfuscatedPuuid: string
  gameName: string
  tagLine: string
  winRate: number | null  // null = query failed or no match history
  wins: number
  total: number
  avgK: number
  avgD: number
  avgA: number
  kdaNum: number
  strengthScore: SonaPlayerStrengthScore | null
  /** Hextech ARAM rating, calculated only when the current queue is Hextech ARAM */
  hexMayhemScore: HexMayhemScore | null
}

interface TeamStatsResult {
  isBlue: boolean
  /** Whether the current queue is Hextech ARAM */
  isHexMayhem: boolean
  stats: TeammateStats[]
  queueId: number
  fetchCount: number
}

function getPlayerStatsKey(player: Pick<ChampSelectTeamPlayer, 'puuid' | 'summonerId' | 'obfuscatedPuuid' | 'obfuscatedSummonerId' | 'cellId'>): string {
  if (player.puuid) return `puuid:${player.puuid}`
  if (player.summonerId) return `summoner:${player.summonerId}`
  if (player.obfuscatedPuuid) return `obfuscated-puuid:${player.obfuscatedPuuid}`
  if (player.obfuscatedSummonerId) return `obfuscated-summoner:${player.obfuscatedSummonerId}`
  return `cell:${player.cellId}`
}

function getTeammateStatsKey(stat: TeammateStats): string {
  // In anonymous mode, prefer the obfuscated ID from the session so it still maps reliably to the latest session after position swaps.
  if (stat.obfuscatedPuuid) return `obfuscated-puuid:${stat.obfuscatedPuuid}`
  if (stat.obfuscatedSummonerId) return `obfuscated-summoner:${stat.obfuscatedSummonerId}`
  if (stat.puuid) return `puuid:${stat.puuid}`
  if (stat.summonerId) return `summoner:${stat.summonerId}`
  return `floor:${stat.floor}`
}

/**
 * Normal mode uses puuid directly; anonymous mode restores obfuscatedPuuid.
 * Only handle HIDDEN so we do not misjudge if the client introduces other visibility types in the future.
 */
function resolveChampSelectPuuid(player: ChampSelectTeamPlayer): string {
  if (player.puuid) return player.puuid
  if (player.nameVisibilityType !== 'HIDDEN' || !player.obfuscatedPuuid) return ''
  return deobfuscateChampSelectPuuid(player.obfuscatedPuuid)
}

/** Deduplication: when multiple features in the same ChampSelect phase need the same data, reuse the same request round */
let _fetchTeamStatsPromise: Promise<TeamStatsResult> | null = null

/**
 * Query recent match history for all teammates in the current champion select phase
 * Uses the SGP API + tag parameter for server-side filtering by current game mode, fetching 100 entries
 * Returns { isBlue, queueId, stats[], fetchCount }
 *
 * Concurrent calls reuse the same request round (promise dedup)
 */
async function fetchTeamStats(): Promise<TeamStatsResult> {
  if (_fetchTeamStatsPromise) return _fetchTeamStatsPromise

  _fetchTeamStatsPromise = _doFetchTeamStats()
  try {
    return await _fetchTeamStatsPromise
  } finally {
    _fetchTeamStatsPromise = null
  }
}

async function _doFetchTeamStats(): Promise<TeamStatsResult> {
  const session = await lcu.getChampSelectSession()
  const localPlayer = session.myTeam.find((p) => p.cellId === session.localPlayerCellId)
  const isBlue = localPlayer ? localPlayer.cellId < 5 : true

  // Get queueId directly from ChampSelectSession without an extra request
  const currentQueueId = session.queueId
  logger.info('[TeamStats] Current queue ID: %d', currentQueueId)

  // Convert queueId to SGP tag
  const tag = queueIdToTag(currentQueueId)
  const isHexMayhem = isHexMayhemGameMode(getQueue(currentQueueId)?.gameMode)

  // Take the larger match count of the two features to ensure enough data (both share the same request round)
  const FETCH_COUNT = Math.max(
    store.get('champSelectAssistFetchCount') || 50,
    store.get('analyzeTeamPowerFetchCount') || 50,
  )

  /** Build placeholder: keep identity info even when the query fails, for popup title and position-swap matching */
  const placeholder = (
    player: ChampSelectTeamPlayer,
    i: number,
    resolvedPuuid = resolveChampSelectPuuid(player),
    resolvedIdentity?: { summonerId?: number; gameName?: string; tagLine?: string },
  ): TeammateStats => ({
    floor: i + 1,
    summonerId: resolvedIdentity?.summonerId || player.summonerId,
    puuid: resolvedPuuid,
    obfuscatedSummonerId: player.obfuscatedSummonerId,
    obfuscatedPuuid: player.obfuscatedPuuid,
    gameName: resolvedIdentity?.gameName || player.gameName,
    tagLine: resolvedIdentity?.tagLine || player.tagLine,
    winRate: null,
    wins: 0,
    total: 0,
    avgK: 0,
    avgD: 0,
    avgA: 0,
    kdaNum: 0,
    strengthScore: null,
    hexMayhemScore: null,
  })

  // Skip placeholder players with no queryable data (Arena myTeam contains empty slots); keep other placeholders to align floor indices
  const analyzablePlayers = getAnalyzableTeamPlayers(session)
  const hiddenPlayers = analyzablePlayers.filter((player) => player.nameVisibilityType === 'HIDDEN' && !player.puuid)
  if (hiddenPlayers.length > 0) {
    const resolvedCount = hiddenPlayers.filter((player) => Boolean(resolveChampSelectPuuid(player))).length
    logger.info('[TeamStats] Anonymous mode identity restored: %d/%d', resolvedCount, hiddenPlayers.length)
  }

  const stats = await Promise.all(analyzablePlayers.map(async (player, i) => {
    const puuid = resolveChampSelectPuuid(player)
    if (!puuid) {
      logger.warn('[TeamStats] Floor %d is missing a queryable PUUID (visibility=%s)', i + 1, player.nameVisibilityType || 'unknown')
      return placeholder(player, i, '')
    }

    const needsIdentityBackfill = !player.gameName || !player.tagLine || !player.summonerId
    // ChampSelectSession in anonymous mode clears Riot ID; backfill it from the Summoner API using the restored real PUUID.
    const identityPromise = needsIdentityBackfill
      ? lcu.getSummonerByPuuid(puuid).catch((error) => {
          logger.warn('[TeamStats] Floor %d Riot ID backfill failed:', i + 1, error)
          return null
        })
      : Promise.resolve(null)

    try {
      // Request in parallel with SGP to avoid adding serial wait time to teammate rating analysis.
      const [resp, summoner] = await Promise.all([
        lcu.getSgpMatchHistory(puuid, {
          startIndex: 0,
          count: FETCH_COUNT,
          tag: tag || undefined,
        }),
        identityPromise,
      ])
      const gameName = player.gameName || summoner?.gameName || summoner?.displayName || ''
      const tagLine = player.tagLine || summoner?.tagLine || ''
      const summonerId = player.summonerId || summoner?.summonerId || 0
      const resolvedIdentity = { summonerId, gameName, tagLine }

      if (needsIdentityBackfill && gameName) {
        logger.info('[TeamStats] Floor %d anonymous Riot ID backfilled → %s%s', i + 1, gameName, tagLine ? `#${tagLine}` : '')
      }

      const receivedGames = resp.games ?? []
      const games = filterSonaStrengthGamesByQueue(receivedGames, currentQueueId)

      const matchStats: Array<{ kills: number; deaths: number; assists: number; win: boolean }> = []

      for (const game of games) {
        const p = game.json.participants.find((pt) => pt.puuid === puuid)
        if (!p) continue
        if (shouldSkipSonaStrengthGame(game, puuid)) continue

        matchStats.push({
          kills: p.kills,
          deaths: p.deaths,
          assists: p.assists,
          win: p.win,
        })
      }

      if (matchStats.length === 0) {
        return placeholder(player, i, puuid, resolvedIdentity)
      }

      let wins = 0, totalKills = 0, totalDeaths = 0, totalAssists = 0
      for (const g of matchStats) {
        if (g.win) wins++
        totalKills += g.kills
        totalDeaths += g.deaths
        totalAssists += g.assists
      }

      const total = matchStats.length
      const strengthScore = calculateSonaPlayerStrengthScore(games, puuid)
      const hexMayhemScore = isHexMayhem ? calculateHexMayhemScore(games, puuid) : null
      logger.info(
        '[TeamStats] %s → %d valid matches in current mode / %d returned (queueId=%d, tag=%s)',
        gameName,
        total,
        receivedGames.length,
        currentQueueId,
        tag || 'all',
      )

      return {
        floor: i + 1,
        summonerId,
        puuid,
        obfuscatedSummonerId: player.obfuscatedSummonerId,
        obfuscatedPuuid: player.obfuscatedPuuid,
        gameName,
        tagLine,
        winRate: (wins / total) * 100,
        wins,
        total,
        avgK: totalKills / total,
        avgD: totalDeaths / total,
        avgA: totalAssists / total,
        kdaNum: totalDeaths === 0 ? totalKills + totalAssists : (totalKills + totalAssists) / totalDeaths,
        strengthScore,
        hexMayhemScore,
      } as TeammateStats
    } catch (error) {
      logger.warn('[TeamStats] Floor %d match history query failed (visibility=%s):', i + 1, player.nameVisibilityType || 'unknown', error)
      // Even if SGP fails, still await the issued Summoner request so the popup title and logs do not lose the name again.
      const summoner = await identityPromise
      return placeholder(player, i, puuid, {
        summonerId: player.summonerId || summoner?.summonerId || 0,
        gameName: player.gameName || summoner?.gameName || summoner?.displayName || '',
        tagLine: player.tagLine || summoner?.tagLine || '',
      })
    }
  }))

  return { isBlue, isHexMayhem, queueId: currentQueueId, stats, fetchCount: FETCH_COUNT }
}

// ==================== Champion select avatar win-rate effects (champSelectAssist) ====================

import { createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { ChampSelectIconEffect, getTierConfig } from '@/components/ui/ChampSelectIconEffect'
import { MatchHistoryModal } from '@/components/ui/MatchHistoryModal'

const SONA_TIER_ATTR = 'data-sona-tier'
const SONA_STATS_ATTR = 'data-sona-stats'
const SONA_CLICK_ATTR = 'data-sona-click'
const SONA_PLAYER_KEY_ATTR = 'data-sona-player-key'
const SONA_HIDDEN_NAME_ATTR = 'data-sona-hidden-player-name'
const SONA_HIDDEN_NAME_KEY_ATTR = 'data-sona-hidden-player-key'
const SONA_HIDDEN_REAL_NAME_ATTR = 'data-sona-hidden-real-name'
const SONA_HIDDEN_NAME_SUFFIX_ATTR = 'data-sona-hidden-name-suffix'
const SONA_HIDDEN_NAME_STYLE_ID = 'sona-hidden-player-name-style'

/** Full match stats cache per floor */
let floorStats: TeammateStats[] = []
/** puuid → TeammateStats map, used to rebuild floorStats in the new order after position swaps */
let statsByPuuid = new Map<string, TeammateStats>()
/** summonerId → TeammateStats map, fallback matching when puuid is unavailable */
let statsBySummonerId = new Map<number, TeammateStats>()
/** obfuscatedPuuid → TeammateStats map, stable matching after position swaps in anonymous mode */
let statsByObfuscatedPuuid = new Map<string, TeammateStats>()
/** obfuscatedSummonerId → TeammateStats map, second fallback for anonymous mode */
let statsByObfuscatedSummonerId = new Map<number, TeammateStats>()
/** Current DOM display order signature, used to trigger rebinding after position swaps */
let currentChampSelectTeamSignature = ''
/** Queue ID of the current champion select phase, used to auto-filter when opening the match history popup */
let currentChampSelectQueueId = 0

/** DOM refs injected during champion select; cleaned directly from refs when leaving ChampSelect without relying on querySelector */
interface ChampSelectInjectedRef {
  /** Our stats div (win rate/KDA) */
  statsDiv: HTMLDivElement
  /** Our Hextech ARAM rating div (Hextech ARAM only, above the name) */
  hexDiv: HTMLDivElement | null
  /** iconContainer whose style was modified */
  iconContainer: HTMLElement
  /** summonerContainer whose overflow was modified (may be null) */
  summonerContainer: HTMLElement | null
  /** playerDetails whose style was modified */
  playerDetails: HTMLElement
  /** Click handler on iconContainer; removeEventListener is needed on cleanup */
  clickHandler: ((e: Event) => void) | null
}
let champSelectInjectedRefs: ChampSelectInjectedRef[] = []

/** DOM refs for anonymous player name enhancement; separate from stats refs so real names can be shown even without recent matches */
interface ChampSelectHiddenNameRef {
  nameElement: HTMLElement
  suffixElement: HTMLSpanElement
  playerKey: string
  originalAlias: string
  previousTitle: string | null
  previousAriaLabel: string | null
}
let champSelectHiddenNameRefs: ChampSelectHiddenNameRef[] = []

/** Standalone React root for the match history popup */
let matchModalRoot: Root | null = null
let matchModalContainer: HTMLDivElement | null = null

function showMatchHistoryModal(puuid: string, playerName: string, queueId?: number) {
  if (!matchModalContainer) {
    matchModalContainer = document.createElement('div')
    matchModalContainer.id = 'sona-match-history-modal-root'
    document.body.appendChild(matchModalContainer)
    matchModalRoot = createRoot(matchModalContainer)
  }

  const close = () => {
    matchModalRoot?.render(
      createElement(MatchHistoryModal, { open: false, onClose: close, puuid: '', playerName: '' }),
    )
  }

  matchModalRoot!.render(
    createElement(MatchHistoryModal, { open: true, onClose: close, puuid, playerName, queueId }),
  )
}

function cleanupMatchModal() {
  if (matchModalRoot) {
    matchModalRoot.unmount()
    matchModalRoot = null
  }
  if (matchModalContainer) {
    matchModalContainer.remove()
    matchModalContainer = null
  }
}

function ensureHiddenPlayerNameStyle() {
  if (document.getElementById(SONA_HIDDEN_NAME_STYLE_ID)) return

  const style = document.createElement('style')
  style.id = SONA_HIDDEN_NAME_STYLE_ID
  style.textContent = `
    .player-name-wrapper[${SONA_HIDDEN_NAME_ATTR}]::before {
      content: attr(${SONA_HIDDEN_REAL_NAME_ATTR}) "(";
    }

    .player-name-wrapper[${SONA_HIDDEN_NAME_ATTR}] > [${SONA_HIDDEN_NAME_SUFFIX_ATTR}] {
      display: inline-flex !important;
      align-items: center;
      gap: 3px;
      vertical-align: -1px;
      white-space: nowrap;
      pointer-events: none;
    }

    .player-name-wrapper[${SONA_HIDDEN_NAME_ATTR}] > [${SONA_HIDDEN_NAME_SUFFIX_ATTR}] > svg {
      width: 11px;
      height: 11px;
      flex: 0 0 11px;
      color: #e6c76a !important;
      -webkit-text-fill-color: #e6c76a !important;
      filter: drop-shadow(0 0 3px rgba(200, 170, 110, 0.55));
    }
  `
  document.head.appendChild(style)
}

function createHiddenNameSuffix(): HTMLSpanElement {
  const suffix = document.createElement('span')
  suffix.setAttribute(SONA_HIDDEN_NAME_SUFFIX_ATTR, 'true')
  suffix.setAttribute('aria-hidden', 'true')
  suffix.appendChild(document.createTextNode(')'))

  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg')
  svg.setAttribute('viewBox', '0 0 16 16')
  svg.setAttribute('fill', 'none')
  svg.setAttribute('focusable', 'false')

  const shackle = document.createElementNS('http://www.w3.org/2000/svg', 'path')
  shackle.setAttribute('d', 'M5 7V5a3 3 0 0 1 6 0v2')
  shackle.setAttribute('stroke', 'currentColor')
  shackle.setAttribute('stroke-width', '1.6')
  shackle.setAttribute('stroke-linecap', 'round')

  const body = document.createElementNS('http://www.w3.org/2000/svg', 'rect')
  body.setAttribute('x', '3')
  body.setAttribute('y', '7')
  body.setAttribute('width', '10')
  body.setAttribute('height', '7')
  body.setAttribute('rx', '2')
  body.setAttribute('fill', 'rgba(230, 199, 106, 0.18)')
  body.setAttribute('stroke', 'currentColor')
  body.setAttribute('stroke-width', '1.4')

  const keyhole = document.createElementNS('http://www.w3.org/2000/svg', 'circle')
  keyhole.setAttribute('cx', '8')
  keyhole.setAttribute('cy', '10.5')
  keyhole.setAttribute('r', '0.9')
  keyhole.setAttribute('fill', 'currentColor')

  svg.append(shackle, body, keyhole)
  suffix.appendChild(svg)
  return suffix
}

function readHiddenAlias(nameElement: HTMLElement, suffixElement?: HTMLElement): string {
  return Array.from(nameElement.childNodes)
    .filter((node) => node !== suffixElement)
    .map((node) => node.textContent ?? '')
    .join('')
    .trim()
}

function cleanupHiddenNameRef(ref: ChampSelectHiddenNameRef) {
  ref.suffixElement.remove()
  ref.nameElement.removeAttribute(SONA_HIDDEN_NAME_ATTR)
  ref.nameElement.removeAttribute(SONA_HIDDEN_NAME_KEY_ATTR)
  ref.nameElement.removeAttribute(SONA_HIDDEN_REAL_NAME_ATTR)

  if (ref.previousTitle == null) ref.nameElement.removeAttribute('title')
  else ref.nameElement.setAttribute('title', ref.previousTitle)

  if (ref.previousAriaLabel == null) ref.nameElement.removeAttribute('aria-label')
  else ref.nameElement.setAttribute('aria-label', ref.previousAriaLabel)
}

function applyHiddenPlayerName(wrapper: Element, stat: TeammateStats, playerKey: string) {
  // obfuscatedPuuid only exists in the client's anonymous mode; public players keep the client's original display.
  if (!stat.obfuscatedPuuid || !stat.gameName) return

  const nameElement = wrapper.querySelector('.player-name-wrapper') as HTMLElement | null
  if (!nameElement) return

  let ref = champSelectHiddenNameRefs.find((item) => item.nameElement === nameElement)
  let created = false
  if (ref && ref.playerKey !== playerKey) {
    cleanupHiddenNameRef(ref)
    champSelectHiddenNameRefs = champSelectHiddenNameRefs.filter((item) => item !== ref)
    ref = undefined
  }

  if (!ref) {
    const originalAlias = readHiddenAlias(nameElement)
    if (!originalAlias) return

    const suffixElement = createHiddenNameSuffix()
    ref = {
      nameElement,
      suffixElement,
      playerKey,
      originalAlias,
      previousTitle: nameElement.getAttribute('title'),
      previousAriaLabel: nameElement.getAttribute('aria-label'),
    }
    champSelectHiddenNameRefs.push(ref)
    created = true
  } else {
    const latestAlias = readHiddenAlias(nameElement, ref.suffixElement)
    if (latestAlias) ref.originalAlias = latestAlias
  }

  // Ember updates may remove the suffix we appended; each injection poll ensures it sits at the end of the text.
  if (ref.suffixElement.parentElement !== nameElement) {
    nameElement.appendChild(ref.suffixElement)
  } else if (nameElement.lastChild !== ref.suffixElement) {
    nameElement.appendChild(ref.suffixElement)
  }

  ensureHiddenPlayerNameStyle()
  const fullName = `${stat.gameName}(${ref.originalAlias})`
  nameElement.setAttribute(SONA_HIDDEN_NAME_ATTR, 'true')
  nameElement.setAttribute(SONA_HIDDEN_NAME_KEY_ATTR, playerKey)
  nameElement.setAttribute(SONA_HIDDEN_REAL_NAME_ATTR, stat.gameName)
  nameElement.setAttribute('title', `${fullName} · Anonymous Mode`)
  nameElement.setAttribute('aria-label', `${fullName}, Anonymous Mode`)

  if (created) {
    logger.info('[ChampSelect] Floor %d anonymous name enhanced → %s', stat.floor, fullName)
  }
}

/**
 * Filter out placeholder players with no queryable data: both puuid and obfuscatedPuuid are empty strings.
 * In Arena all 16 players are in myTeam and mixed with empty-slot placeholders;
 * skip them to avoid floor misalignment and meaningless display.
 */
function getAnalyzableTeamPlayers(session: ChampSelectSession): ChampSelectTeamPlayer[] {
  return session.myTeam.filter((player) => Boolean(player.puuid) || Boolean(player.obfuscatedPuuid))
}

function getTeamDisplaySignature(session: ChampSelectSession): string {
  return getAnalyzableTeamPlayers(session)
    .map((player) => `${getPlayerStatsKey(player)}:${player.cellId}`)
    .join('|')
}

function getCachedStatsForPlayer(player: ChampSelectTeamPlayer, floor: number): TeammateStats {
  const cached = (player.puuid ? statsByPuuid.get(player.puuid) : undefined)
    ?? (player.summonerId ? statsBySummonerId.get(player.summonerId) : undefined)
    ?? (player.obfuscatedPuuid ? statsByObfuscatedPuuid.get(player.obfuscatedPuuid) : undefined)
    ?? (player.obfuscatedSummonerId ? statsByObfuscatedSummonerId.get(player.obfuscatedSummonerId) : undefined)

  if (cached) {
    return {
      ...cached,
      floor,
      gameName: player.gameName || cached.gameName,
      tagLine: player.tagLine || cached.tagLine,
      puuid: player.puuid || cached.puuid,
      summonerId: player.summonerId || cached.summonerId,
      obfuscatedPuuid: player.obfuscatedPuuid || cached.obfuscatedPuuid,
      obfuscatedSummonerId: player.obfuscatedSummonerId || cached.obfuscatedSummonerId,
    }
  }

  return {
    floor,
    summonerId: player.summonerId,
    puuid: resolveChampSelectPuuid(player),
    obfuscatedSummonerId: player.obfuscatedSummonerId,
    obfuscatedPuuid: player.obfuscatedPuuid,
    gameName: player.gameName,
    tagLine: player.tagLine,
    winRate: null,
    wins: 0,
    total: 0,
    avgK: 0,
    avgD: 0,
    avgA: 0,
    kdaNum: 0,
    strengthScore: null,
    hexMayhemScore: null,
  }
}

function buildFloorStatsFromSession(session: ChampSelectSession): TeammateStats[] {
  return getAnalyzableTeamPlayers(session)
    .map((player, index) => getCachedStatsForPlayer(player, index + 1))
}

/** Mounted React roots */
const mountedRoots: { root: Root; container: HTMLDivElement }[] = []

/** Injection task: attach particle effects to champion select avatars + match stats on the right */
function tryInjectChampSelectTier(): boolean {
  //  An extra left selector is needed on the wrapper here, because enemy players' info is hidden and cannot be handled
  const wrappers = document.querySelectorAll('.party.visible .summoner-wrapper.visible.left')
  if (wrappers.length === 0 || floorStats.length === 0) return true

  const hasMismatchedBinding = Array.from(wrappers).some((wrapper, i) => {
    const iconContainer = wrapper.querySelector('.champion-icon-container') as HTMLElement | null
    const nameElement = wrapper.querySelector('.player-name-wrapper') as HTMLElement | null
    const stat = floorStats[i]
    if (!stat) return false

    const expectedKey = getTeammateStatsKey(stat)
    const existingIconKey = iconContainer?.getAttribute(SONA_PLAYER_KEY_ATTR)
    const existingNameKey = nameElement?.getAttribute(SONA_HIDDEN_NAME_KEY_ATTR)
    return Boolean(
      (existingIconKey && existingIconKey !== expectedKey)
      || (existingNameKey && existingNameKey !== expectedKey),
    )
  })

  if (hasMismatchedBinding) {
    cleanupInjectedDOM()
  }

  wrappers.forEach((wrapper, i) => {
    const stat = floorStats[i]
    if (!stat) return
    const playerKey = getTeammateStatsKey(stat)
    applyHiddenPlayerName(wrapper, stat, playerKey)

    const iconContainer = wrapper.querySelector('.champion-icon-container') as HTMLElement | null
    if (!iconContainer || stat.winRate == null) return
    const winRate = stat.winRate
    iconContainer.setAttribute(SONA_PLAYER_KEY_ATTR, playerKey)

    // ---- Particle effects ----
    if (!iconContainer.querySelector('[data-sona-particle]')) {
      iconContainer.setAttribute(SONA_TIER_ATTR, 'true')
      iconContainer.style.position = 'relative'
      iconContainer.style.overflow = 'visible'
      iconContainer.style.borderRadius = '50%'

      const config = getTierConfig(winRate)
      if (config.boxShadow) iconContainer.style.boxShadow = config.boxShadow

      const mountDiv = document.createElement('div')
      mountDiv.setAttribute('data-sona-particle', 'true')
      iconContainer.prepend(mountDiv)

      const rect = iconContainer.getBoundingClientRect()
      const size = Math.max(rect.width, rect.height) + 40

      const root = createRoot(mountDiv)
      root.render(createElement(ChampSelectIconEffect, { winRate, width: size, height: size }))
      mountedRoots.push({ root, container: mountDiv })

      logger.info('Avatar particle effect → floor %d win rate %s%% → %s', i + 1, winRate.toFixed(1), config.id)
    }

    // ---- Avatar click → open match history popup ----
    let clickHandler: ((e: Event) => void) | null = null
    if (!iconContainer.hasAttribute(SONA_CLICK_ATTR) && stat.puuid) {
      iconContainer.setAttribute(SONA_CLICK_ATTR, 'true')
      iconContainer.style.cursor = 'pointer'
      const boundPlayerKey = playerKey
      clickHandler = (e: Event) => {
        // Allow clicks on inner interactive elements like the swap button
        const target = e.target as HTMLElement
        if (target.closest('.swap-button-component, .swap-button-btn')) return

        e.stopPropagation()
        e.preventDefault()
        const current = floorStats.find((item) => getTeammateStatsKey(item) === boundPlayerKey)
        if (current?.puuid) {
          const riotId = current.gameName
            ? `${current.gameName}${current.tagLine ? `#${current.tagLine}` : ''}`
            : ''
          showMatchHistoryModal(current.puuid, riotId, currentChampSelectQueueId || undefined)
        }
      }
      iconContainer.addEventListener('click', clickHandler, true)
    }

    // ---- Match stats text below player-details ----
    const playerDetails = wrapper.querySelector('.player-details') as HTMLElement | null
    if (playerDetails && !playerDetails.querySelector(`[${SONA_STATS_ATTR}]`)) {
        playerDetails.style.position = 'relative'
        playerDetails.style.overflow = 'visible'
        const summonerContainer = playerDetails.closest('.summoner-container') as HTMLElement | null
        if (summonerContainer) summonerContainer.style.overflow = 'visible'

        const kdaStr = stat.kdaNum >= 99 ? 'Perfect' : stat.kdaNum.toFixed(1)
        const winColor = winRate >= 55 ? '#5bbd72' : winRate >= 45 ? '#c8aa6e' : '#e74c3c'

        const statsDiv = document.createElement('div')
        statsDiv.setAttribute(SONA_STATS_ATTR, 'true')
        statsDiv.style.cssText = 'position:absolute;left:0;top:100%;display:flex;align-items:center;font-size:11px;line-height:1;white-space:nowrap;margin-top:2px;'

        const winSpan = document.createElement('span')
        winSpan.style.cssText = `color:${winColor};font-weight:bold;display:inline-block;min-width:90px;`
        winSpan.textContent = `${winRate.toFixed(0)}% (${stat.wins}W/${stat.total - stat.wins}L)`

        const kdaColor = stat.kdaNum >= 5 ? '#5bbd72' : stat.kdaNum >= 3 ? '#c8aa6e' : '#e74c3c'
        const kdaSpan = document.createElement('span')
        kdaSpan.style.cssText = `color:${kdaColor};margin-left:8px;font-weight:bold;text-shadow:0 0 4px rgba(200,170,110,0.6);`
        kdaSpan.textContent = `KDA ${kdaStr}`

        statsDiv.appendChild(winSpan)
        statsDiv.appendChild(kdaSpan)
        playerDetails.appendChild(statsDiv)

        // ---- Hextech ARAM rating above player-details (only available in Hextech ARAM) ----
        const hexDiv = stat.hexMayhemScore ? createHexMayhemScoreDiv(stat.hexMayhemScore.score) : null
        if (hexDiv) playerDetails.appendChild(hexDiv)

        // Record injected refs to clean directly when leaving ChampSelect
        champSelectInjectedRefs.push({ statsDiv, hexDiv, iconContainer, summonerContainer, playerDetails, clickHandler })

        logger.info(
          '[ChampSelect] Floor %d stats updated → %s#%s win rate %s%% (%dW/%dL) KDA %s',
          i + 1,
          stat.gameName ?? '?',
          stat.tagLine ?? '?',
          winRate.toFixed(0),
          stat.wins,
          stat.total - stat.wins,
          kdaStr,
        )
    }
  })

  return true
}



function getHexMayhemScoreColor(score: number): string {
  if (score >= 3500) return '#c084fc'
  if (score >= 3000) return '#5bbd72'
  if (score >= 2000) return '#c8aa6e'
  return '#e74c3c'
}

/** Hextech ARAM rating label absolutely positioned directly above player-details (name area). */
function createHexMayhemScoreDiv(score: number): HTMLDivElement {
  const div = document.createElement('div')
  div.setAttribute(SONA_STATS_ATTR, 'hex')
  div.style.cssText = [
    'position:absolute',
    'left:0',
    'bottom:100%',
    'margin-bottom:4px',
    'font-size:13px',
    'line-height:1',
    'font-weight:bold',
    // pre: preserve the two spaces between the "rating" label and the number while preventing line wrap
    'white-space:pre',
    'pointer-events:none',
    `color:${getHexMayhemScoreColor(score)}`,
    'text-shadow:0 0 4px rgba(0,0,0,0.9)',
  ].join(';')
  div.textContent = translate('champSelect.stats.hexScore', { score })
  return div
}

let tierInjectionRegistered = false

function registerTierInjection() {
  if (!tierInjectionRegistered) {
    injector.register(tryInjectChampSelectTier)
    tierInjectionRegistered = true
  }
}

function unregisterTierInjection() {
  if (tierInjectionRegistered) {
    injector.unregister(tryInjectChampSelectTier)
    tierInjectionRegistered = false
  }
  floorStats = []
  statsByPuuid.clear()
  statsBySummonerId.clear()
  statsByObfuscatedPuuid.clear()
  statsByObfuscatedSummonerId.clear()
  currentChampSelectTeamSignature = ''
  currentChampSelectQueueId = 0

  cleanupInjectedDOM()
  document.getElementById(SONA_HIDDEN_NAME_STYLE_ID)?.remove()
  cleanupMatchModal()
}


/** Query win rates and start avatar effect injection */
async function applyChampSelectIconEffects() {
  try {
    // Clean up leftovers from the previous game first
    unregisterTierInjection()

    const { stats, queueId } = await fetchTeamStats()
    currentChampSelectQueueId = queueId
    floorStats = stats
    // Build puuid → stats map so floorStats can be rebuilt in the new myTeam order after position swaps
    statsByPuuid.clear()
    statsBySummonerId.clear()
    statsByObfuscatedPuuid.clear()
    statsByObfuscatedSummonerId.clear()
    for (const s of stats) {
      if (s.puuid) statsByPuuid.set(s.puuid, s)
      if (s.summonerId) statsBySummonerId.set(s.summonerId, s)
      if (s.obfuscatedPuuid) statsByObfuscatedPuuid.set(s.obfuscatedPuuid, s)
      if (s.obfuscatedSummonerId) statsByObfuscatedSummonerId.set(s.obfuscatedSummonerId, s)
    }
    currentChampSelectTeamSignature = stats.map(getTeammateStatsKey).join('|')
    registerTierInjection()

    logger.info('Avatar effect data ready: %d teammates, queue ID: %d', stats.length, currentChampSelectQueueId)
  } catch (err) {
    logger.error('Avatar effect query failed:', err)
  }
}

let champSelectAssistUnsub: (() => void) | null = null
/** CHAMP_SELECT session update listener (to rebuild floorStats after position swaps) */
let champSelectUpdateUnsub: (() => void) | null = null

/**
 * When the ChampSelect session updates, check whether the myTeam puuid order changed;
 * if so (position swap), rebuild floorStats in the new order and re-inject
 */
function onChampSelectUpdate(event: LCUEventMessage) {
  // Only handle Update events
  if (event.eventType !== 'Update') return
  // Do nothing if data is not ready yet
  if (
    statsByPuuid.size === 0
    && statsBySummonerId.size === 0
    && statsByObfuscatedPuuid.size === 0
    && statsByObfuscatedSummonerId.size === 0
  ) return

  const session = event.data as ChampSelectSession
  if (!session?.myTeam) return

  const nextSignature = getTeamDisplaySignature(session)
  if (nextSignature === currentChampSelectTeamSignature) return

  logger.info('[ChampSelect] Detected teammate display order or position change, rebuilding avatar stats bindings')

  // Clean up old injections and rebuild
  cleanupInjectedDOM()
  floorStats = buildFloorStatsFromSession(session)
  currentChampSelectTeamSignature = nextSignature
  tryInjectChampSelectTier()
}

/** Clean up injected DOM (but do not reset floorStats / statsByPuuid / injection registration state) */
function cleanupInjectedDOM() {
  mountedRoots.forEach(({ root, container }) => {
    root.unmount()
    container.remove()
  })
  mountedRoots.length = 0

  for (const ref of champSelectHiddenNameRefs) {
    cleanupHiddenNameRef(ref)
  }
  champSelectHiddenNameRefs = []

  for (const ref of champSelectInjectedRefs) {
    ref.statsDiv.remove()
    ref.hexDiv?.remove()
    // Remove the click handler
    if (ref.clickHandler) {
      ref.iconContainer.removeEventListener('click', ref.clickHandler, true)
    }
    ref.iconContainer.style.filter = ''
    ref.iconContainer.style.boxShadow = ''
    ref.iconContainer.removeAttribute(SONA_TIER_ATTR)
    ref.iconContainer.removeAttribute(SONA_CLICK_ATTR)
    ref.iconContainer.removeAttribute(SONA_PLAYER_KEY_ATTR)
    ref.iconContainer.style.cursor = ''
    ref.playerDetails.removeAttribute(SONA_STATS_ATTR)
    ref.playerDetails.style.cursor = ''
    if (ref.summonerContainer) ref.summonerContainer.style.overflow = ''
  }
  champSelectInjectedRefs = []
}

function updateChampSelectAssist(enabled: boolean) {
  if (enabled && !champSelectAssistUnsub) {
    champSelectAssistUnsub = lcu.observe(LcuEventUri.GAMEFLOW_PHASE_CHANGE, (event: LCUEventMessage) => {
      const phase = event.data as GameflowPhase
      if (phase === 'ChampSelect') {
        // Immediately clean up leftovers from the previous game to ensure a clean start for the new game
        unregisterTierInjection()
        applyChampSelectIconEffects()
      } else {
        unregisterTierInjection()
      }
    })
    // Listen to ChampSelect session updates to detect position swaps
    champSelectUpdateUnsub = lcu.observe(LcuEventUri.CHAMP_SELECT, onChampSelectUpdate)
    logger.info('Champ select assist enabled ✓')
  } else if (!enabled && champSelectAssistUnsub) {
    champSelectAssistUnsub()
    champSelectAssistUnsub = null
    unregisterTierInjection()
    if (champSelectUpdateUnsub) {
      champSelectUpdateUnsub()
      champSelectUpdateUnsub = null
    }
    logger.info('Champ select assist disabled')
  }
}

// ==================== Champion select helper info ====================

/**
 * Give a humorous LoL-style rating based on win rate and KDA
 */
export function getRating(winRate: number, kda: number): string {
  if (winRate >= 75 && kda >= 4.5) return translate('champSelect.rating.godlike')
  if (winRate >= 70) return translate('champSelect.rating.smurf')
  if (winRate >= 65) return translate('champSelect.rating.hardCarry')
  if (winRate >= 60) return translate('champSelect.rating.specialist')
  if (winRate >= 56) return translate('champSelect.rating.steady')
  if (winRate >= 52) return translate('champSelect.rating.helper')
  if (winRate >= 48) return translate('champSelect.rating.swing')
  if (winRate >= 45) return translate('champSelect.rating.holding')
  if (winRate >= 41) return translate('champSelect.rating.autofill')
  if (winRate >= 37) return translate('champSelect.rating.losing')
  if (winRate >= 33) return translate('champSelect.rating.breakpoint')
  if (winRate >= 28) return translate('champSelect.rating.atm')
  if (winRate >= 20) return translate('champSelect.rating.surrender')
  return translate('champSelect.rating.actor')
}

const TEAM_POWER_TITLE_KEYS = [
  'strength.teamTier.ace',
  'strength.teamTier.high',
  'strength.teamTier.mid',
  'strength.teamTier.low',
  'strength.teamTier.burden',
] as const

/** Score used by the team power detector for ranking and display: Hextech ARAM uses Hextech ARAM rating; other modes use the overall rating. */
function getTeamPowerScore(stat: TeammateStats, isHexMayhem: boolean): number | null {
  if (isHexMayhem) return stat.hexMayhemScore?.score ?? null
  return stat.strengthScore?.score ?? null
}

function assignTeamPowerTitles(stats: TeammateStats[], isHexMayhem: boolean): Map<string, string> {
  const ranked = stats
    .map((stat) => ({ stat, score: getTeamPowerScore(stat, isHexMayhem) }))
    .filter((item): item is { stat: TeammateStats; score: number } => item.score !== null)
    .sort((a, b) => b.score - a.score)
    .map((item) => item.stat)

  const titles = new Map<string, string>()
  ranked.forEach((stat, index) => {
    titles.set(getTeammateStatsKey(stat), translate(TEAM_POWER_TITLE_KEYS[Math.min(index, TEAM_POWER_TITLE_KEYS.length - 1)]))
  })

  return titles
}

async function analyzeTeammates() {
  try {
    const { stats, fetchCount, isHexMayhem } = await fetchTeamStats()

    logger.info('┌─── Teammate match analysis ───')

    const chatLines: string[] = [translate('champSelect.teamAnalysis.header', { count: fetchCount })]
    const teamPowerTitles = assignTeamPowerTitles(stats, isHexMayhem)
    const lineKey = isHexMayhem ? 'champSelect.teamAnalysis.hexLine' : 'champSelect.teamAnalysis.line'

    for (const s of stats) {
      const floor = translate('champSelect.teamAnalysis.floor', { floor: s.floor })
      if (s.winRate == null) {
        logger.info('│ %s — %s#%s — no recent match history or query failed', floor, s.gameName, s.tagLine)
        chatLines.push(translate('champSelect.teamAnalysis.emptyLine', { floor }))
        continue
      }

      const winRate = s.winRate.toFixed(1)
      const kdaStr = s.kdaNum >= 99 ? 'Perfect' : s.kdaNum.toFixed(2)
      const title = teamPowerTitles.get(getTeammateStatsKey(s)) ?? translate('strength.teamTier.newbie')
      const powerScore = getTeamPowerScore(s, isHexMayhem)
      const scoreText = powerScore === null ? '--' : isHexMayhem ? String(powerScore) : powerScore.toFixed(1)

      logger.info(
        '│ %s — %s#%s — last %d matches, win rate: %s%% (%dW-%dL) | KDA: %s (%.1f/%.1f/%.1f) | %s: %s | %s',
        floor, s.gameName, s.tagLine,
        s.total, winRate, s.wins, s.total - s.wins,
        kdaStr, s.avgK, s.avgD, s.avgA, isHexMayhem ? 'Hextech ARAM rating' : 'Overall rating', scoreText, title,
      )

      chatLines.push(translate(lineKey, { floor, title, winRate, kda: kdaStr, score: scoreText }))
    }

    logger.info('└────────────────────')

    // Wait for the chat room to be ready before sending
    const msg = chatLines.join('\n')
    const msgType = store.get('analyzeTeamPowerMsgType') || 'celebration'
    for (let attempt = 0; attempt < 10; attempt++) {
      try {
        await lcu.sendChampSelectMessage(msg, msgType)
        logger.info('Team analysis sent to chat ✓')
        break
      } catch {
        if (attempt < 9) {
          await sleep(1000)
        } else {
          logger.warn('Failed to send chat message; chat room never became ready')
        }
      }
    }
  } catch (err) {
    logger.error('Teammate match analysis failed:', err)
  }
}

let analyzeTeamPowerUnsub: (() => void) | null = null

function updateAnalyzeTeamPower(enabled: boolean) {
  if (enabled && !analyzeTeamPowerUnsub) {
    analyzeTeamPowerUnsub = lcu.observe(LcuEventUri.GAMEFLOW_PHASE_CHANGE, (event: LCUEventMessage) => {
      const phase = event.data as GameflowPhase
      if (phase === 'ChampSelect') {
        analyzeTeammates()
      }
    })
    logger.info('Analyze team power enabled ✓')
  } else if (!enabled && analyzeTeamPowerUnsub) {
    analyzeTeamPowerUnsub()
    analyzeTeamPowerUnsub = null
    logger.info('Analyze team power disabled')
  }
}

// ==================== Champion select blue/red side indicator ====================

async function sendSideIndicator() {
  try {
    const session = await lcu.getChampSelectSession()
    const localPlayer = session.myTeam.find((p) => p.cellId === session.localPlayerCellId)
    const isBlue = localPlayer ? localPlayer.cellId < 5 : true
    const sideText = isBlue ? translate('champSelect.side.blue') : translate('champSelect.side.red')

    // Note: the random ARAM map for this game is not available during champion select.
    // Testing shows the /lol-gameflow/v1/session map.gameMutator / mapMutator fields are empty strings during ChampSelect;
    // the client probably only knows whether the game rolled Howling Abyss, Butcher's Bridge, or Bridge of Progress after entering the game, so the map name is not shown here.
    const msg = translate('champSelect.side.message', { side: sideText })
    const msgType = store.get('sideIndicatorMsgType') || 'celebration'
    for (let attempt = 0; attempt < 10; attempt++) {
      try {
        await lcu.sendChampSelectMessage(msg, msgType)
        logger.info('Side indicator sent → %s', sideText)
        break
      } catch {
        if (attempt < 9) {
          await sleep(1000)
        } else {
          logger.warn('Failed to send side indicator; chat room never became ready')
        }
      }
    }
  } catch (err) {
    logger.error('Side indicator failed:', err)
  }
}

let sideIndicatorUnsub: (() => void) | null = null

function updateSideIndicator(enabled: boolean) {
  if (enabled && !sideIndicatorUnsub) {
    sideIndicatorUnsub = lcu.observe(LcuEventUri.GAMEFLOW_PHASE_CHANGE, (event: LCUEventMessage) => {
      const phase = event.data as GameflowPhase
      if (phase === 'ChampSelect') {
        sendSideIndicator()
      }
    })
    logger.info('Side indicator enabled ✓')
  } else if (!enabled && sideIndicatorUnsub) {
    sideIndicatorUnsub()
    sideIndicatorUnsub = null
    logger.info('Side indicator disabled')
  }
}

// ==================== Initialization ====================


/**
 * Initialize all features
 * Enable features based on current store values and listen for subsequent changes
 */
function syncSocialSidebarGlassConfig() {
  const config = {
    blur: store.get('beautifyGlassBlur'),
    opacity: store.get('beautifyGlassOpacity'),
  }

  updateSocialSidebarGlassConfig(config)
  updateBeautifyWallpaperModeGlassConfig(config)
}

function syncWallpaperSceneConfig() {
  updateBeautifyWallpaperSceneConfig({
    blur: store.get('beautifyWallpaperSceneBlur'),
    opacity: store.get('beautifyWallpaperSceneOpacity'),
  })
}

function syncHomepageBackgroundGlassConfig() {
  updateBeautifyHomepageBackgroundGlassConfig({
    blur: store.get('beautifyHomepageBackgroundBlur'),
    opacity: store.get('beautifyHomepageBackgroundOpacity'),
  })
}

/**
 * The custom homepage background is mounted only when wallpaper mode is enabled.
 * Passing null when disabling the mode unregisters the injection task and removes the video and background styles under the viewport;
 * the selected asset path remains in the store and can be restored directly when re-enabled.
 */
function syncHomepageBackground() {
  updateBeautifyHomepageBackground(
    store.get('beautifyWallpaperMode')
      ? store.get('beautifyHomepageBackgroundAssetPath')
      : null,
  )
}

function syncWallpaperMode() {
  updateBeautifyWallpaperMode(store.get('beautifyWallpaperMode'))
  syncHomepageBackground()
}

function pickRandomHomepageBackgroundOnStartup() {
  if (!store.get('beautifyHomepageBackgroundRandom')) return

  const assetPaths = store.get('beautifyHomepageBackgroundAssetPaths').filter(Boolean)
  if (assetPaths.length === 0) return

  const lastAssetPath = store.get('beautifyHomepageBackgroundLastRandomAssetPath')
  const candidates = assetPaths.length > 1
    ? assetPaths.filter((assetPath) => assetPath !== lastAssetPath)
    : assetPaths
  const selectedAssetPath = candidates[Math.floor(Math.random() * candidates.length)]
  if (!selectedAssetPath) return

  store.set('beautifyHomepageBackgroundAssetPath', selectedAssetPath)
  store.set('beautifyHomepageBackgroundLastRandomAssetPath', selectedAssetPath)
  logger.info('[HomepageBackground] Random startup wallpaper: %s', selectedAssetPath)
}

export function initFeatures() {
  preloadChampSelectTierBadgeData()

  updateAutoAccept(store.get('autoAcceptMatch'))
  store.onChange('autoAcceptMatch', updateAutoAccept)

  updateAllowDeclineAfterAccept(store.get('allowDeclineAfterAccept'))
  store.onChange('allowDeclineAfterAccept', updateAllowDeclineAfterAccept)

  updateDebugGameflow(store.get('developerMode'))
  store.onChange('developerMode', updateDebugGameflow)

  updateUnlockStatus(store.get('unlockStatus'))
  store.onChange('unlockStatus', updateUnlockStatus)

  updateBenchNoCooldown(store.get('benchNoCooldown'))
  store.onChange('benchNoCooldown', updateBenchNoCooldown)

  updateAnalyzeTeamPower(store.get('analyzeTeamPower'))
  store.onChange('analyzeTeamPower', updateAnalyzeTeamPower)

  updateSideIndicator(store.get('sideIndicator'))
  store.onChange('sideIndicator', updateSideIndicator)

  updateChampSelectAssist(store.get('champSelectAssist'))
  store.onChange('champSelectAssist', updateChampSelectAssist)

  updateChampSelectTierBadge()
  store.onChange('champSelectTierBadge', () => updateChampSelectTierBadge())
  store.onChange('champSelectGridTierBadge', () => updateChampSelectTierBadge())

  const updateOpggLifecycle = () => {
    updateOpggBuildRecommendation(
      store.get('opggBuildRecommendation')
      || store.get('smartBuildRecommendation')
      || store.get('smartItemSetBuild'),
    )
  }
  updateOpggLifecycle()
  store.onChange('opggBuildRecommendation', updateOpggLifecycle)
  store.onChange('smartBuildRecommendation', updateOpggLifecycle)
  store.onChange('smartItemSetBuild', updateOpggLifecycle)

  updateGlobalParticle(store.get('globalParticle'))
  store.onChange('globalParticle', updateGlobalParticle)

  updateFriendSmartGroup(store.get('friendSmartGroup'))
  store.onChange('friendSmartGroup', updateFriendSmartGroup)

  updateEnhancedFriendGameStatus(store.get('enhancedFriendGameStatus'))
  store.onChange('enhancedFriendGameStatus', updateEnhancedFriendGameStatus)

  updateLobbyMemberMatchHistory(store.get('lobbyEnhancement'))
  store.onChange('lobbyEnhancement', updateLobbyMemberMatchHistory)

  updateCustomProfileBg(store.get('customProfileBg'))
  store.onChange('customProfileBg', updateCustomProfileBg)

  updateCustomBanner(store.get('customBanner'))
  store.onChange('customBanner', updateCustomBanner)

  updateBeautifyCustomAvatar()
  store.onChange('customAvatarAssetPaths', updateBeautifyCustomAvatar)

  initSocialSidebarGlass()
  syncSocialSidebarGlassConfig()
  store.onChange('beautifyGlassBlur', syncSocialSidebarGlassConfig)
  store.onChange('beautifyGlassOpacity', syncSocialSidebarGlassConfig)

  initBeautifyNavbarBlur()
  updateBeautifyNavbarBlur(store.get('beautifyNavbarBlur'))
  store.onChange('beautifyNavbarBlur', updateBeautifyNavbarBlur)

  updateSocialSidebarCollapse(store.get('socialSidebarCollapsible'))
  store.onChange('socialSidebarCollapsible', updateSocialSidebarCollapse)
  store.onChange('socialSidebarCollapsed', refreshSocialSidebarCollapsed)

  initBeautifyNavbarLines()
  updateBeautifyNavbarLines(store.get('beautifyNavbarHideLines'))
  store.onChange('beautifyNavbarHideLines', updateBeautifyNavbarLines)

  initSummonerNameEffect()
  updateSummonerNameEffect(store.get('beautifySummonerNameEffect'))
  store.onChange('beautifySummonerNameEffect', updateSummonerNameEffect)

  syncHomepageBackgroundGlassConfig()
  store.onChange('beautifyHomepageBackgroundBlur', syncHomepageBackgroundGlassConfig)
  store.onChange('beautifyHomepageBackgroundOpacity', syncHomepageBackgroundGlassConfig)
  updateBeautifyHomepageBackgroundAdjustments(store.get('beautifyHomepageBackgroundAdjustments'))
  store.onChange('beautifyHomepageBackgroundAdjustments', updateBeautifyHomepageBackgroundAdjustments)
  pickRandomHomepageBackgroundOnStartup()
  store.onChange('beautifyHomepageBackgroundAssetPath', syncHomepageBackground)

  syncWallpaperMode()
  store.onChange('beautifyWallpaperMode', syncWallpaperMode)

  syncWallpaperSceneConfig()
  store.onChange('beautifyWallpaperSceneBlur', syncWallpaperSceneConfig)
  store.onChange('beautifyWallpaperSceneOpacity', syncWallpaperSceneConfig)

  updateAutoHonor(store.get('autoHonor'))
  store.onChange('autoHonor', updateAutoHonor)

  // Rank disguise: apply automatically on startup and re-apply when config changes
  updateRankDisguise(store.get('rankDisguise'))
  store.onChange('rankDisguise', updateRankDisguise)
  // Re-apply when queue/tier/division changes if the switch is on
  store.onChange('rankQueue', () => { if (store.get('rankDisguise')) applyRankDisguise() })
  store.onChange('rankTier', () => { if (store.get('rankDisguise')) applyRankDisguise() })
  store.onChange('rankDivision', () => { if (store.get('rankDisguise')) applyRankDisguise() })

  updateAutoLockChampion(store.get('autoLockChampion'))
  store.onChange('autoLockChampion', updateAutoLockChampion)

  updateAutoBanChampion(store.get('autoBanChampion'))
  store.onChange('autoBanChampion', updateAutoBanChampion)
  store.onChange('autoBanChampionIds', () => updateAutoBanChampion(store.get('autoBanChampion')))

  updateBalanceBuffTooltip(store.get('balanceBuffTooltip'))
  store.onChange('balanceBuffTooltip', updateBalanceBuffTooltip)

  updateChampSelectQuitButton(store.get('champSelectQuitButton'))
  store.onChange('champSelectQuitButton', updateChampSelectQuitButton)

  updateGameAnalysisPopup(store.get('gameAnalysisPopup'))
  store.onChange('gameAnalysisPopup', updateGameAnalysisPopup)

  updateAutoReturnToLobby(store.get('autoReturnToLobby'))
  store.onChange('autoReturnToLobby', updateAutoReturnToLobby)
  store.onChange('autoReturnMode', () => {
    // When the mode changes, re-register if the feature is enabled to apply the new mode
    if (store.get('autoReturnToLobby')) {
      updateAutoReturnToLobby(false)
      updateAutoReturnToLobby(true)
    }
  })

  // Unlock availability status switching (hijack the client button and show a custom "Invisible/Mobile Online" menu)
  setAvailabilityHijackEnabled(store.get('unlockAvailability'))
  store.onChange('unlockAvailability', setAvailabilityHijackEnabled)

  // Hide the Teamfight Tactics entry
  setHideTFTEnabled(store.get('hideTFT'))
  store.onChange('hideTFT', setHideTFTEnabled)

  // Hide the Classic mode entry
  setHideClassicModeEnabled(store.get('hideClassicMode'))
  store.onChange('hideClassicMode', setHideClassicModeEnabled)

  // Hide the right-side navbar text on the homepage
  setHideRightNavTextEnabled(store.get('hideRightNavText'))
  store.onChange('hideRightNavText', setHideRightNavTextEnabled)

  // Close the esports livestream popup in the bottom-right corner
  updateHideEsportsPopup(store.get('hideEsportsPopup'))
  store.onChange('hideEsportsPopup', updateHideEsportsPopup)

  // PvP mode visibility checkboxes bar
  updateGameModeFilter(store.get('gameModeFilter'))
  store.onChange('gameModeFilter', updateGameModeFilter)

  // Quick lobby mode (clicking Play goes straight into the target queue)
  updateQuickLobbyMode(store.get('quickLobbyMode'))
  store.onChange('quickLobbyMode', updateQuickLobbyMode)

  // Restore window effects
  const savedEffect = store.get('windowEffect')
  if (savedEffect && savedEffect !== 'none') {
    Effect.apply(savedEffect as 'acrylic', { color: '#0006' })
    logger.info('Restored window effect: %s', savedEffect)
  }

  logger.info('Features initialized ✓')
}
