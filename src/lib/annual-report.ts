/**
 * Year in Review
 *
 * Paginates through the current account's match history for a given year, then aggregates it into an annual report under three scopes: "All / Rift / Hextech ARAM".
 * Only depends on the SGP match history API (on failure, lcu internally falls back to the client's native match history API).
 *
 * - The All and Rift summaries need to fetch every match in the year (without a queue filter);
 * - The Hextech ARAM summary fetches by Hextech ARAM queue tag, so it's fast with few matches; if this run already fetched all matches, it filters from them directly.
 */
import type { SgpGameSummaryLol, SgpParticipantLol } from '@/types/sgp'
import { lcu, queueIdToTag } from '@/lib/lcu'
import { getPuuid, getQueue, getQueueIdsByGameMode } from '@/lib/assets'
import {
  calculateHexMayhemGameScore,
  HEX_MAYHEM_AVERAGE_SCORE,
  isHexMayhemGame,
} from '@/lib/hex-mayhem-score'

// ==================== Report structures (the UI only depends on these types) ====================

/** all = every mode in the year; rift = Summoner's Rift (Ranked / Normal / Swiftplay, excluding Co-op vs. AI and customs); hex = Hextech ARAM */
export type AnnualReportKind = 'all' | 'rift' | 'hex'

export interface AnnualChampionStat {
  championId: number
  games: number
  wins: number
  /** 0-1 */
  winRate: number
  kills: number
  deaths: number
  assists: number
  /** (K + A) / max(D, 1) */
  kda: number
}

export interface AnnualAugmentStat {
  augmentId: number
  /** Number of games in which this augment was picked */
  picks: number
  wins: number
  /** 0-1 */
  winRate: number
}

export interface AnnualTeammateStat {
  puuid: string
  gameName: string
  tagLine: string
  /** Number of games on the same team */
  games: number
  wins: number
  /** 0-1 */
  winRate: number
}

export type AnnualPosition = 'TOP' | 'JUNGLE' | 'MIDDLE' | 'BOTTOM' | 'UTILITY'

export interface AnnualPositionStat {
  position: AnnualPosition
  games: number
  wins: number
  /** 0-1 */
  winRate: number
}

/** Stats by queue; the UI shows the name via getQueueName(queueId), e.g. "Ranked Solo/Duo" */
export interface AnnualQueueStat {
  queueId: number
  gameMode: string
  games: number
  wins: number
  /** 0-1 */
  winRate: number
}

/** Single-game highlight (used for cards like "Most Damage", "Most Kills", etc.) */
export interface AnnualHighlightGame {
  gameId: number
  queueId: number
  /** Match start time (ms timestamp) */
  startedAt: number
  championId: number
  win: boolean
  kills: number
  deaths: number
  assists: number
  damageToChampions: number
  healing: number
  damageTaken: number
  /** CS (minions + jungle monsters) */
  cs: number
  visionScore: number
  /** Match duration (seconds) */
  durationSec: number
  /** This game's Hextech ARAM rating (1000-4000); null for non-Hextech ARAM games */
  hexScore: number | null
}

export interface AnnualMonthStat {
  /** 1-12 */
  month: number
  games: number
  wins: number
  /** Average Hextech ARAM rating of games in this month; null for non-Hextech ARAM reports or months with no Hextech ARAM games */
  avgHexScore: number | null
}

/** The "annual persona" picked from the data; the UI uses kind + id to choose copy and colors */
export type AnnualPersonaId =
  | 'damage-dealer' // Damage dealer: high average damage share
  | 'unkillable' // Unkillable: few deaths per game
  | 'teamfighter' // Teamfight engine: high kill participation
  | 'healer' // Guardian angel: high healing + shielding for teammates
  | 'visionary' // Vision master: high vision per minute (only appears when there are enough Rift games)
  | 'grinder' // Grinder: lots of games
  | 'night-owl' // Night owl: high share of late-night games
  | 'one-trick' // One-trick: high share of most-played champion
  | 'all-rounder' // All-rounder: fallback

export interface AnnualReport {
  kind: AnnualReportKind
  year: number
  puuid: string
  /** Report generation time (ms timestamp) */
  generatedAt: number

  totalGames: number
  wins: number
  losses: number
  /** 0-1 */
  winRate: number
  /** Total time played (seconds) */
  totalTimePlayedSec: number

  totalKills: number
  totalDeaths: number
  totalAssists: number
  /** Yearly (K + A) / max(D, 1) */
  kda: number
  totalDamageToChampions: number
  /** Self healing + healing to teammates + shielding on teammates */
  totalHealing: number
  totalDamageTaken: number
  totalGold: number
  /** Total CS (minions + jungle monsters) */
  totalCs: number
  /** CS per minute */
  avgCsPerMinute: number
  /** Average vision score per game */
  avgVisionScore: number

  doubleKills: number
  tripleKills: number
  quadraKills: number
  pentaKills: number

  /** Longest win streak / loss streak (chronological) */
  longestWinStreak: number
  longestLossStreak: number

  /** Hextech ARAM only: average Hextech ARAM rating across the year's games (1000-4000, 2500 is average); null for other reports */
  avgHexScore: number | null
  /** Hextech ARAM only: highest single-game Hextech ARAM rating; null for other reports */
  bestHexScore: number | null

  /** Start times of the first and last game (ms timestamps) */
  firstGameAt: number | null
  lastGameAt: number | null
  /** The game that started latest at night (0:00-5:59 counts as "late night", closer to 6 AM is later) */
  latestNightGame: AnnualHighlightGame | null
  /** Number of games started between 0:00 and 5:59 */
  nightGames: number
  /** Date with the most games in a single day (YYYY-MM-DD) and the game count */
  busiestDay: { date: string; games: number } | null

  /** Champions sorted by games, up to 10 */
  topChampions: AnnualChampionStat[]
  /** Number of unique champions */
  uniqueChampions: number
  /** Champion with the highest win rate among those with at least 5 games */
  bestWinRateChampion: AnnualChampionStat | null

  /** Hextech ARAM only: Hextech augments sorted by pick count, up to 12; empty array for other reports */
  topAugments: AnnualAugmentStat[]
  /** Hextech ARAM only: augment with the highest win rate among those picked at least 5 times; null for other reports */
  bestWinRateAugment: AnnualAugmentStat | null

  /** Rift only: games and win rate for the five positions, sorted by games; unplayed positions are omitted; empty array for other reports */
  positions: AnnualPositionStat[]
  /** Ranked games (Solo/Duo 420 + Flex 440) */
  rankedGames: number
  /** Stats by queue, sorted by games, up to 8 (this is the "mode distribution" in the All summary) */
  queues: AnnualQueueStat[]

  /** Teammates who shared a team for at least 3 games, sorted by games, up to 5 (usually your premade partners) */
  topTeammates: AnnualTeammateStat[]

  highlights: {
    mostDamage: AnnualHighlightGame | null
    mostKills: AnnualHighlightGame | null
    mostHealing: AnnualHighlightGame | null
    mostDamageTaken: AnnualHighlightGame | null
    longestGame: AnnualHighlightGame | null
    /** Hextech ARAM only, null for other reports */
    bestHexScore: AnnualHighlightGame | null
    /** Rift only, null for other reports */
    mostCs: AnnualHighlightGame | null
    /** Rift only, null for other reports */
    mostVision: AnnualHighlightGame | null
  }

  /** Months 1-12, always 12 items */
  monthly: AnnualMonthStat[]

  persona: AnnualPersonaId
}

export interface AnnualReportProgress {
  /** Number of pages requested */
  pages: number
  /** Number of games scanned (including other years / other modes) */
  scannedGames: number
  /** Number of collected games that belong to this report's scope */
  matchedGames: number
}

export interface LoadAnnualReportOptions {
  onProgress?: (progress: AnnualReportProgress) => void
  signal?: AbortSignal
  /** Ignore the cache and refetch */
  force?: boolean
}

// ==================== Scopes ====================

const SUMMONERS_RIFT_MAP_ID = 11
const RIFT_GAME_MODES = new Set(['CLASSIC', 'SWIFTPLAY'])
const RANKED_QUEUE_IDS = new Set([420, 440])
const POSITIONS: AnnualPosition[] = ['TOP', 'JUNGLE', 'MIDDLE', 'BOTTOM', 'UTILITY']

/** Summoner's Rift PvP: Ranked, Normal, Swiftplay; excludes Co-op vs. AI, customs, URF, etc. */
export function isRiftGame(game: SgpGameSummaryLol): boolean {
  const { mapId, gameMode, queueId } = game.json
  if (mapId !== SUMMONERS_RIFT_MAP_ID || !RIFT_GAME_MODES.has((gameMode ?? '').toUpperCase())) return false
  if (!queueId || queueId <= 0) return false
  return getQueue(queueId)?.category !== 'VersusAi'
}

/** All scope: every matched game, excluding custom lobbies and Practice Tool */
function isCountedGame(game: SgpGameSummaryLol): boolean {
  if (!game.json.queueId || game.json.queueId <= 0) return false
  return (game.json.gameMode ?? '').toUpperCase() !== 'PRACTICETOOL'
}

const KIND_FILTERS: Record<AnnualReportKind, (game: SgpGameSummaryLol) => boolean> = {
  all: isCountedGame,
  rift: isRiftGame,
  hex: isHexMayhemGame,
}

// ==================== Fetching ====================

const PAGE_SIZE = 100
/** Number of pages per concurrent batch after confirming a single page returns a full PAGE_SIZE entries */
const PAGE_CONCURRENCY = 3
/** Safety cap: prevents infinite pagination if the API misbehaves. At most 8000 games in total, 4000 per queue */
const MAX_PAGES_ALL = 80
const MAX_PAGES_PER_QUEUE = 40
/** Games shorter than this are treated as remakes and excluded */
const MIN_GAME_DURATION_SEC = 180
const NIGHT_END_HOUR = 6

/** Fetched raw match history: `${puuid}:${year}:all` for all games, `${puuid}:${year}:hex` for Hextech ARAM queue games */
const rawGamesCache = new Map<string, SgpGameSummaryLol[]>()
const reportCache = new Map<string, AnnualReport>()

/**
 * Build the Year in Review for a given year and scope. Cached per account for the current client run; pass force to refetch.
 */
export async function loadAnnualReport(
  kind: AnnualReportKind,
  year: number,
  options: LoadAnnualReportOptions = {},
): Promise<AnnualReport> {
  const puuid = getPuuid() || (await lcu.getSummonerInfo()).puuid
  if (!puuid) throw new Error('Unable to get the current account PUUID')

  const reportKey = `${puuid}:${year}:${kind}`
  const cached = reportCache.get(reportKey)
  if (cached && !options.force) return cached

  const filter = KIND_FILTERS[kind]
  const yearPrefix = `${puuid}:${year}:`
  const allKey = `${yearPrefix}all`
  const hexKey = `${yearPrefix}hex`
  // On force, don't read the raw match cache, but don't clear it early either: if fetching fails or is cancelled midway, existing reports for other scopes remain usable
  const cachedAll = options.force ? undefined : rawGamesCache.get(allKey)
  const cachedHex = options.force ? undefined : rawGamesCache.get(hexKey)
  const freshRaw = new Map<string, SgpGameSummaryLol[]>()
  let games: SgpGameSummaryLol[]

  if (cachedAll) {
    games = cachedAll.filter(filter)
  } else if (kind === 'hex' && cachedHex) {
    games = cachedHex.filter(filter)
  } else if (kind === 'hex') {
    const queueIds = getQueueIdsByGameMode('KIWI')
    if (queueIds.length > 0) {
      const hexGames = await fetchYearGames(puuid, year, queueIds.map(queueIdToTag), filter, MAX_PAGES_PER_QUEUE, options)
      freshRaw.set(hexKey, hexGames)
      games = hexGames.filter(filter)
    } else {
      // When assets haven't finished loading, Hextech ARAM queue IDs are unavailable, so fetch all games and filter locally
      const all = await fetchAllGames(puuid, year, filter, options)
      freshRaw.set(allKey, all)
      games = all.filter(filter)
    }
  } else {
    const all = await fetchAllGames(puuid, year, filter, options)
    freshRaw.set(allKey, all)
    games = all.filter(filter)
  }

  const report = buildReport(kind, year, puuid, games)

  // Only update the cache after fetching succeeds. On regeneration, old reports for other scopes of this year are inconsistent with the new data, so discard them too
  if (options.force) {
    for (const key of [...reportCache.keys()]) {
      if (key.startsWith(yearPrefix)) reportCache.delete(key)
    }
    if (freshRaw.has(allKey)) rawGamesCache.delete(hexKey)
  }
  for (const [key, raw] of freshRaw) rawGamesCache.set(key, raw)
  reportCache.set(reportKey, report)
  return report
}

function fetchAllGames(
  puuid: string,
  year: number,
  progressFilter: (game: SgpGameSummaryLol) => boolean,
  options: LoadAnnualReportOptions,
): Promise<SgpGameSummaryLol[]> {
  return fetchYearGames(puuid, year, [''], () => true, MAX_PAGES_ALL, options, progressFilter)
}

/**
 * Paginate through one year's match history tag by tag.
 * @param keep decides which games to collect
 * @param progressFilter decides which games count toward matchedGames in progress (defaults to the same as keep)
 */
async function fetchYearGames(
  puuid: string,
  year: number,
  tags: string[],
  keep: (game: SgpGameSummaryLol) => boolean,
  maxPages: number,
  options: LoadAnnualReportOptions,
  progressFilter: (game: SgpGameSummaryLol) => boolean = keep,
): Promise<SgpGameSummaryLol[]> {
  const yearStart = new Date(year, 0, 1).getTime()
  const yearEnd = new Date(year + 1, 0, 1).getTime()
  const progress: AnnualReportProgress = { pages: 0, scannedGames: 0, matchedGames: 0 }
  const collected = new Map<number | string, SgpGameSummaryLol>()

  for (const tag of tags) {
    let startIndex = 0
    let pagesFetched = 0
    // Fetch the first page separately; only after confirming the API returns a full PAGE_SIZE page do we request later pages concurrently at fixed offsets
    let parallel = false
    let finished = false

    while (!finished && pagesFetched < maxPages) {
      if (options.signal?.aborted) throw new DOMException('Cancelled', 'AbortError')

      const batchSize = parallel ? Math.min(PAGE_CONCURRENCY, maxPages - pagesFetched) : 1
      const offsets = Array.from({ length: batchSize }, (_, i) => startIndex + i * PAGE_SIZE)
      const responses = await Promise.all(
        offsets.map((offset) => lcu.getSgpMatchHistory(puuid, { startIndex: offset, count: PAGE_SIZE, tag: tag || undefined })),
      )
      // Requests can't be interrupted mid-flight; check again after they return so nothing is written to the cache after cancellation
      if (options.signal?.aborted) throw new DOMException('Cancelled', 'AbortError')

      // Process this batch newest to oldest
      for (let i = 0; i < responses.length; i++) {
        const page = responses[i]?.games
        const games = Array.isArray(page) ? page : []
        pagesFetched++
        progress.pages++
        progress.scannedGames += games.length

        let reachedOlderYear = false
        // Paginate using the raw count; a bad record only affects itself and not the next page's offset.
        for (const raw of games) {
          const startedAt = getGameStartedAt(raw)
          // Games without a timestamp can't be placed in a year; skip them, and don't treat them as older games or pagination would stop early
          if (!startedAt) continue
          if (startedAt < yearStart) {
            reachedOlderYear = true
            continue
          }
          if (startedAt >= yearEnd) continue
          const game = prepareReportGame(raw, puuid)
          if (!game || !keep(game)) continue
          const id = game.json.gameId || game.metadata?.match_id
          if (!id || collected.has(id)) continue
          if (progressFilter(game)) progress.matchedGames++
          collected.set(id, game)
        }
        startIndex = offsets[i] + games.length

        // Match history comes back newest to oldest: stop once we've reached an earlier year or there's no more data.
        // Don't use "fewer than a page" to detect the end: the API's per-page limit may be lower than PAGE_SIZE, which would stop early right after the first page.
        if (reachedOlderYear || games.length === 0) {
          finished = true
          break
        }
        // This page wasn't full: later pages in the same batch fetched at fixed offsets skipped some games, so discard them and continue page by page from the actual position
        if (games.length < PAGE_SIZE) {
          parallel = false
          break
        }
        parallel = true
      }
      options.onProgress?.({ ...progress })
    }
  }

  return Array.from(collected.values())
}

function getGameStartedAt(game: SgpGameSummaryLol | null | undefined): number {
  const data = game?.json
  for (const timestamp of [data?.gameStartTimestamp, data?.gameCreation]) {
    // Invalid timestamps (like 0 or second-level placeholders) must not be treated as having reached an earlier year.
    if (typeof timestamp === 'number' && Number.isSafeInteger(timestamp)
      && timestamp >= 1e12 && timestamp <= 8.64e15) return timestamp
  }
  return 0
}

function prepareReportGame(game: SgpGameSummaryLol, puuid: string): SgpGameSummaryLol | null {
  const data = game.json
  if (!Array.isArray(data.participants)) return null
  const participants = data.participants.filter((p) => p && typeof p === 'object')
  const me = participants.find((p) => p.puuid === puuid)
  // A missing win/loss must not be counted as a loss. Filter before deduplicating so an incomplete copy doesn't crowd out a valid match.
  if (!me || typeof me.win !== 'boolean' || getDurationSec(game, me) < MIN_GAME_DURATION_SEC) return null
  const gameMode = typeof data.gameMode === 'string' ? data.gameMode : ''
  if (participants.length === data.participants.length && gameMode === data.gameMode) return game
  return { ...game, json: { ...data, gameMode, participants } }
}

function stat(value: number): number {
  return Number.isFinite(value) && value >= 0 ? value : 0
}

// ==================== Aggregation ====================

/**
 * Persona baseline values: roughly the level "clearly above an average player in this mode".
 * Rift and ARAM-like modes differ a lot, so baselines are accumulated separately per game's mode; mixed scopes (All) stay accurate too.
 */
const PERSONA_BASELINES = {
  rift: { killParticipation: 0.65, deaths: 3.5, allyHealing: 7000 },
  other: { killParticipation: 0.72, deaths: 5.5, allyHealing: 12000 },
} as const
const DAMAGE_SHARE_BASELINE = 0.28
const VISION_PER_MINUTE_BASELINE = 1.6

function buildReport(kind: AnnualReportKind, year: number, puuid: string, rawGames: SgpGameSummaryLol[]): AnnualReport {
  // The raw cache only contains games validated by prepareReportGame.
  const games = rawGames
    .map((game) => ({ game, me: game.json.participants.find((p) => p.puuid === puuid)! }))
    .sort((a, b) => getGameStartedAt(a.game) - getGameStartedAt(b.game))

  const isHex = kind === 'hex'
  const isRift = kind === 'rift'

  const champions = new Map<number, AnnualChampionStat>()
  const augments = new Map<number, AnnualAugmentStat>()
  const teammates = new Map<string, AnnualTeammateStat>()
  const positions = new Map<AnnualPosition, AnnualPositionStat>()
  const queues = new Map<number, AnnualQueueStat>()
  const days = new Map<string, number>()
  const monthly: AnnualMonthStat[] = Array.from({ length: 12 }, (_, i) => ({
    month: i + 1,
    games: 0,
    wins: 0,
    avgHexScore: null,
  }))
  const monthlyScoreSum = new Array<number>(12).fill(0)
  const monthlyScoreCount = new Array<number>(12).fill(0)

  let wins = 0
  let totalTime = 0
  let kills = 0, deaths = 0, assists = 0
  let damage = 0, healing = 0, damageTaken = 0, gold = 0, cs = 0, vision = 0
  let visionGames = 0, csTime = 0
  let doubles = 0, triples = 0, quadras = 0, pentas = 0
  let winStreak = 0, lossStreak = 0, longestWin = 0, longestLoss = 0
  let scoreSum = 0, scoreCount = 0
  let rankedGames = 0
  let nightGames = 0
  let latestNight: { minutes: number; game: AnnualHighlightGame } | null = null

  // For personas: accumulate actual values and baseline values separately, then take the ratio
  let damageShareSum = 0
  let killParticipationSum = 0, killParticipationBaseline = 0
  let deathsBaseline = 0
  let allyHealing = 0, allyHealingBaseline = 0
  let riftGames = 0, riftVisionPerMinuteSum = 0

  const highlights: AnnualReport['highlights'] = {
    mostDamage: null,
    mostKills: null,
    mostHealing: null,
    mostDamageTaken: null,
    longestGame: null,
    bestHexScore: null,
    mostCs: null,
    mostVision: null,
  }

  for (const { game, me } of games) {
    const startedAt = getGameStartedAt(game)
    const date = new Date(startedAt)
    const durationSec = getDurationSec(game, me)
    const minutes = Math.max(durationSec / 60, 1)
    const score = isHex ? calculateHexMayhemGameScore(game, puuid)?.score : null
    const hexScore = score != null && Number.isFinite(score) ? score : null
    const myHealing = getHealing(me)
    const myCs = stat(me.totalMinionsKilled) + stat(me.neutralMinionsKilled)
    const hasCs = Number.isFinite(me.totalMinionsKilled) || Number.isFinite(me.neutralMinionsKilled)
    const hasVision = Number.isFinite(me.visionScore)
    const queueId = game.json.queueId
    const riftGame = isRiftGame(game)
    const highlight: AnnualHighlightGame = {
      gameId: game.json.gameId,
      queueId,
      startedAt,
      championId: me.championId,
      win: me.win,
      kills: stat(me.kills),
      deaths: stat(me.deaths),
      assists: stat(me.assists),
      damageToChampions: stat(me.totalDamageDealtToChampions),
      healing: myHealing,
      damageTaken: stat(me.totalDamageTaken),
      cs: myCs,
      visionScore: stat(me.visionScore),
      durationSec,
      hexScore,
    }

    // ---- Totals ----
    if (me.win) wins++
    totalTime += durationSec
    kills += highlight.kills
    deaths += highlight.deaths
    assists += highlight.assists
    damage += highlight.damageToChampions
    healing += myHealing
    damageTaken += highlight.damageTaken
    gold += stat(me.goldEarned)
    cs += myCs
    if (hasCs) csTime += durationSec
    if (hasVision) visionGames++
    vision += highlight.visionScore
    doubles += stat(me.doubleKills)
    triples += stat(me.tripleKills)
    quadras += stat(me.quadraKills)
    pentas += stat(me.pentaKills)
    if (RANKED_QUEUE_IDS.has(queueId)) rankedGames++

    // ---- Ratios for personas ----
    const baseline = riftGame ? PERSONA_BASELINES.rift : PERSONA_BASELINES.other
    const team = game.json.participants.filter((p) => me.teamId != null && p.teamId === me.teamId)
    const teamDamage = team.reduce((sum, p) => sum + stat(p.totalDamageDealtToChampions), 0)
    const teamKills = team.reduce((sum, p) => sum + stat(p.kills), 0)
    damageShareSum += teamDamage > 0 ? highlight.damageToChampions / teamDamage : 0
    killParticipationSum += teamKills > 0 ? (highlight.kills + highlight.assists) / teamKills : 0
    killParticipationBaseline += baseline.killParticipation
    if (Number.isFinite(me.deaths)) deathsBaseline += baseline.deaths
    allyHealing += stat(me.totalHealsOnTeammates) + stat(me.totalDamageShieldedOnTeammates)
    allyHealingBaseline += baseline.allyHealing
    if (riftGame && hasVision) {
      riftGames++
      riftVisionPerMinuteSum += highlight.visionScore / minutes
    }

    // ---- Win/loss streaks ----
    if (me.win) {
      winStreak++
      lossStreak = 0
    } else {
      lossStreak++
      winStreak = 0
    }
    longestWin = Math.max(longestWin, winStreak)
    longestLoss = Math.max(longestLoss, lossStreak)

    // ---- Hextech ARAM rating ----
    if (hexScore != null) {
      scoreSum += hexScore
      scoreCount++
      monthlyScoreSum[date.getMonth()] += hexScore
      monthlyScoreCount[date.getMonth()]++
    }

    // ---- Monthly ----
    const month = monthly[date.getMonth()]
    month.games++
    if (me.win) month.wins++

    // ---- Time ----
    const dayKey = `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())}`
    days.set(dayKey, (days.get(dayKey) ?? 0) + 1)
    if (date.getHours() < NIGHT_END_HOUR) {
      nightGames++
      const minuteOfDay = date.getHours() * 60 + date.getMinutes()
      if (!latestNight || minuteOfDay > latestNight.minutes) latestNight = { minutes: minuteOfDay, game: highlight }
    }

    // ---- Champions ----
    const champion = champions.get(me.championId) ?? {
      championId: me.championId, games: 0, wins: 0, winRate: 0, kills: 0, deaths: 0, assists: 0, kda: 0,
    }
    champion.games++
    if (me.win) champion.wins++
    champion.kills += highlight.kills
    champion.deaths += highlight.deaths
    champion.assists += highlight.assists
    if (me.championId > 0) champions.set(me.championId, champion)

    // ---- Hextech augments (Hextech ARAM only) ----
    if (isHex) {
      for (const augmentId of getAugmentIds(me)) {
        const augment = augments.get(augmentId) ?? { augmentId, picks: 0, wins: 0, winRate: 0 }
        augment.picks++
        if (me.win) augment.wins++
        augments.set(augmentId, augment)
      }
    }

    // ---- Positions (Rift only) ----
    if (isRift) {
      const position = getPosition(me)
      if (position) {
        const stat = positions.get(position) ?? { position, games: 0, wins: 0, winRate: 0 }
        stat.games++
        if (me.win) stat.wins++
        positions.set(position, stat)
      }
    }

    // ---- Queues ----
    const queue = queues.get(queueId) ?? { queueId, gameMode: game.json.gameMode, games: 0, wins: 0, winRate: 0 }
    queue.games++
    if (me.win) queue.wins++
    queues.set(queueId, queue)

    // ---- Teammates ----
    for (const mate of team) {
      if (mate.puuid === puuid || !mate.puuid) continue
      const stat = teammates.get(mate.puuid) ?? {
        puuid: mate.puuid,
        gameName: mate.riotIdGameName || mate.summonerName || '',
        tagLine: mate.riotIdTagline || '',
        games: 0,
        wins: 0,
        winRate: 0,
      }
      stat.games++
      if (me.win) stat.wins++
      // Use the most recently seen name so renamed players show their new name
      stat.gameName = mate.riotIdGameName || mate.summonerName || stat.gameName
      stat.tagLine = mate.riotIdTagline || stat.tagLine
      teammates.set(mate.puuid, stat)
    }

    // ---- Highlights ----
    if (Number.isFinite(me.totalDamageDealtToChampions)) highlights.mostDamage = pickMax(highlights.mostDamage, highlight, (g) => g.damageToChampions)
    if (Number.isFinite(me.kills)) highlights.mostKills = pickMax(highlights.mostKills, highlight, (g) => g.kills)
    if ([me.totalHeal, me.totalHealsOnTeammates, me.totalDamageShieldedOnTeammates].some(Number.isFinite)) {
      highlights.mostHealing = pickMax(highlights.mostHealing, highlight, (g) => g.healing)
    }
    if (Number.isFinite(me.totalDamageTaken)) highlights.mostDamageTaken = pickMax(highlights.mostDamageTaken, highlight, (g) => g.damageTaken)
    highlights.longestGame = pickMax(highlights.longestGame, highlight, (g) => g.durationSec)
    if (hexScore != null) {
      highlights.bestHexScore = pickMax(highlights.bestHexScore, highlight, (g) => g.hexScore ?? 0)
    }
    if (isRift) {
      if (hasCs) highlights.mostCs = pickMax(highlights.mostCs, highlight, (g) => g.cs)
      if (hasVision) highlights.mostVision = pickMax(highlights.mostVision, highlight, (g) => g.visionScore)
    }
  }

  monthly.forEach((month, index) => {
    month.avgHexScore = monthlyScoreCount[index] > 0 ? Math.round(monthlyScoreSum[index] / monthlyScoreCount[index]) : null
  })

  const withRate = <T extends { games: number; wins: number }>(item: T) => ({ ...item, winRate: ratio(item.wins, item.games) })
  const championList = Array.from(champions.values()).map((c) => ({
    ...withRate(c),
    kda: (c.kills + c.assists) / Math.max(c.deaths, 1),
  }))
  const augmentList = Array.from(augments.values()).map((a) => ({ ...a, winRate: ratio(a.wins, a.picks) }))
  const teammateList = Array.from(teammates.values()).filter((t) => t.games >= 3).map(withRate)

  const totalGames = games.length
  const busiest = Array.from(days.entries()).sort((a, b) => b[1] - a[1])[0]
  const topChampions = [...championList].sort((a, b) => b.games - a.games || b.winRate - a.winRate).slice(0, 10)

  const report: AnnualReport = {
    kind,
    year,
    puuid,
    generatedAt: Date.now(),
    totalGames,
    wins,
    losses: totalGames - wins,
    winRate: ratio(wins, totalGames),
    totalTimePlayedSec: totalTime,
    totalKills: kills,
    totalDeaths: deaths,
    totalAssists: assists,
    kda: (kills + assists) / Math.max(deaths, 1),
    totalDamageToChampions: damage,
    totalHealing: healing,
    totalDamageTaken: damageTaken,
    totalGold: gold,
    totalCs: cs,
    avgCsPerMinute: csTime > 0 ? cs / (csTime / 60) : 0,
    avgVisionScore: ratio(vision, visionGames),
    doubleKills: doubles,
    tripleKills: triples,
    quadraKills: quadras,
    pentaKills: pentas,
    longestWinStreak: longestWin,
    longestLossStreak: longestLoss,
    avgHexScore: scoreCount > 0 ? Math.round(scoreSum / scoreCount) : null,
    bestHexScore: highlights.bestHexScore?.hexScore ?? null,
    firstGameAt: totalGames > 0 ? getGameStartedAt(games[0].game) : null,
    lastGameAt: totalGames > 0 ? getGameStartedAt(games[totalGames - 1].game) : null,
    latestNightGame: latestNight?.game ?? null,
    nightGames,
    busiestDay: busiest ? { date: busiest[0], games: busiest[1] } : null,
    topChampions,
    uniqueChampions: championList.length,
    bestWinRateChampion: pickBest(championList.filter((c) => c.games >= 5), (c) => c.winRate, (c) => c.games),
    topAugments: [...augmentList].sort((a, b) => b.picks - a.picks || b.winRate - a.winRate).slice(0, 12),
    bestWinRateAugment: pickBest(augmentList.filter((a) => a.picks >= 5), (a) => a.winRate, (a) => a.picks),
    positions: POSITIONS
      .map((position) => positions.get(position))
      .filter((item): item is AnnualPositionStat => Boolean(item))
      .map(withRate)
      .sort((a, b) => b.games - a.games),
    rankedGames,
    queues: Array.from(queues.values()).map(withRate).sort((a, b) => b.games - a.games).slice(0, 8),
    topTeammates: teammateList.sort((a, b) => b.games - a.games || b.winRate - a.winRate).slice(0, 5),
    highlights,
    monthly,
    persona: 'all-rounder',
  }

  report.persona = pickPersona(report, {
    damageShare: totalGames > 0 ? damageShareSum / totalGames / DAMAGE_SHARE_BASELINE : 0,
    killParticipation: killParticipationBaseline > 0 ? killParticipationSum / killParticipationBaseline : 0,
    survival: deaths > 0 ? deathsBaseline / deaths : deathsBaseline > 0 ? 2 : 0,
    allyHealing: allyHealingBaseline > 0 ? allyHealing / allyHealingBaseline : 0,
    // Vision is only meaningful in Rift games, and requires at least 20 Rift games to participate in the decision
    vision: riftGames >= 20 ? riftVisionPerMinuteSum / riftGames / VISION_PER_MINUTE_BASELINE : 0,
  })
  return report
}

/**
 * Pick the persona by the "most standout" metric: each metric is already converted to "actual / baseline", so take the largest;
 * if all are below 1, it's the all-rounder.
 */
function pickPersona(
  report: AnnualReport,
  scores: { damageShare: number; killParticipation: number; survival: number; allyHealing: number; vision: number },
): AnnualPersonaId {
  const games = report.totalGames
  if (games === 0) return 'all-rounder'

  const topShare = report.topChampions[0] ? report.topChampions[0].games / games : 0
  const candidates: Array<[AnnualPersonaId, number]> = [
    ['damage-dealer', scores.damageShare],
    ['teamfighter', scores.killParticipation],
    ['unkillable', scores.survival],
    ['healer', scores.allyHealing],
    ['visionary', scores.vision],
    // The All scope includes every mode, so the game threshold is raised accordingly
    ['grinder', games / (report.kind === 'all' ? 800 : 400)],
    ['night-owl', games >= 20 ? (report.nightGames / games) / 0.25 : 0],
    ['one-trick', games >= 20 ? topShare / 0.25 : 0],
  ]
  const [best, score] = candidates.sort((a, b) => b[1] - a[1])[0]
  return score >= 1 ? best : 'all-rounder'
}

// ==================== Utilities ====================

function getDurationSec(game: SgpGameSummaryLol, me: SgpParticipantLol): number {
  return stat(me.timePlayed) || stat(game.json.gameDuration)
}

function getHealing(p: SgpParticipantLol): number {
  return stat(p.totalHeal) + stat(p.totalHealsOnTeammates) + stat(p.totalDamageShieldedOnTeammates)
}

function getAugmentIds(p: SgpParticipantLol): number[] {
  return [p.playerAugment1, p.playerAugment2, p.playerAugment3, p.playerAugment4, p.playerAugment5, p.playerAugment6]
    .filter((id): id is number => typeof id === 'number' && id > 0)
}

function getPosition(p: SgpParticipantLol): AnnualPosition | null {
  const value = String(p.teamPosition || p.individualPosition || '').toUpperCase()
  return (POSITIONS as string[]).includes(value) ? value as AnnualPosition : null
}

function pickMax<T>(current: T | null, candidate: T, value: (item: T) => number): T {
  return !current || value(candidate) > value(current) ? candidate : current
}

/** Take the item with the largest value; on ties, prefer the larger tieBreak (e.g. more games, a more reliable sample). */
function pickBest<T>(items: T[], value: (item: T) => number, tieBreak: (item: T) => number = () => 0): T | null {
  return items.reduce<T | null>((best, item) => {
    if (!best) return item
    const diff = value(item) - value(best)
    return diff > 0 || (diff === 0 && tieBreak(item) > tieBreak(best)) ? item : best
  }, null)
}

function ratio(part: number, total: number): number {
  return total > 0 ? part / total : 0
}

function pad2(value: number): string {
  return String(value).padStart(2, '0')
}

export { HEX_MAYHEM_AVERAGE_SCORE }
