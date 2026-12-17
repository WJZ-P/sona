/**
 * 年度总结
 *
 * 分页拉取当前账号某一年的战绩，按「全年 / 峡谷 / 海斗」三种口径汇总成年度报告。
 * 只依赖 SGP 战绩接口（失败时 lcu 内部会回退到客户端原生战绩接口）。
 *
 * - 全年总结与峡谷总结需要拉取该年全部战绩（不带队列过滤）；
 * - 海斗总结按海斗队列的 tag 拉取，局数少、速度快；如果本次运行已经拉过全部战绩，直接从中筛选。
 */
import type { SgpGameSummaryLol, SgpParticipantLol } from '@/types/sgp'
import { lcu, queueIdToTag } from '@/lib/lcu'
import { getPuuid, getQueue, getQueueIdsByGameMode } from '@/lib/assets'
import {
  calculateHexMayhemGameScore,
  HEX_MAYHEM_AVERAGE_SCORE,
  isHexMayhemGame,
} from '@/lib/hex-mayhem-score'

// ==================== 报告结构（UI 只依赖这些类型） ====================

/** all = 全年所有模式；rift = 召唤师峡谷（排位 / 匹配 / 快速模式，不含人机与自定义）；hex = 海克斯大乱斗 */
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
  /** 选到该强化的局数 */
  picks: number
  wins: number
  /** 0-1 */
  winRate: number
}

export interface AnnualTeammateStat {
  puuid: string
  gameName: string
  tagLine: string
  /** 同队局数 */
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

/** 按队列统计；UI 用 getQueueName(queueId) 显示名字，如「排位赛 单排/双排」 */
export interface AnnualQueueStat {
  queueId: number
  gameMode: string
  games: number
  wins: number
  /** 0-1 */
  winRate: number
}

/** 单局高光（用于「最高伤害」「最多击杀」等卡片） */
export interface AnnualHighlightGame {
  gameId: number
  queueId: number
  /** 对局开始时间（毫秒时间戳） */
  startedAt: number
  championId: number
  win: boolean
  kills: number
  deaths: number
  assists: number
  damageToChampions: number
  healing: number
  damageTaken: number
  /** 补刀数（小兵 + 野怪） */
  cs: number
  visionScore: number
  /** 对局时长（秒） */
  durationSec: number
  /** 这局的海斗战力（1000-4000），非海斗对局为 null */
  hexScore: number | null
}

export interface AnnualMonthStat {
  /** 1-12 */
  month: number
  games: number
  wins: number
  /** 该月各局海斗战力的平均值；非海斗报告或该月没有海斗对局时为 null */
  avgHexScore: number | null
}

/** 根据数据挑出的「年度人设」，UI 用 kind + id 选择文案与配色 */
export type AnnualPersonaId =
  | 'damage-dealer' // 伤害制造机：场均伤害占比高
  | 'unkillable' // 不死之身：场均死亡少
  | 'teamfighter' // 团战发动机：参团率高
  | 'healer' // 奶妈天使：对队友治疗 + 护盾高
  | 'visionary' // 视野大师：分均视野高（只在峡谷对局足够多时出现）
  | 'grinder' // 劳模：局数很多
  | 'night-owl' // 夜猫子：深夜局占比高
  | 'one-trick' // 绝活哥：最常玩英雄占比高
  | 'all-rounder' // 六边形战士：兜底

export interface AnnualReport {
  kind: AnnualReportKind
  year: number
  puuid: string
  /** 报告生成时间（毫秒时间戳） */
  generatedAt: number

  totalGames: number
  wins: number
  losses: number
  /** 0-1 */
  winRate: number
  /** 总游戏时长（秒） */
  totalTimePlayedSec: number

  totalKills: number
  totalDeaths: number
  totalAssists: number
  /** 全年 (K + A) / max(D, 1) */
  kda: number
  totalDamageToChampions: number
  /** 自身治疗 + 对队友治疗 + 对队友护盾 */
  totalHealing: number
  totalDamageTaken: number
  totalGold: number
  /** 总补刀（小兵 + 野怪） */
  totalCs: number
  /** 分均补刀 */
  avgCsPerMinute: number
  /** 场均视野得分 */
  avgVisionScore: number

  doubleKills: number
  tripleKills: number
  quadraKills: number
  pentaKills: number

  /** 最长连胜 / 连败（按时间顺序） */
  longestWinStreak: number
  longestLossStreak: number

  /** 海斗专属：全年各局海斗战力的平均值（1000-4000，2500 为平均水平）；其他报告为 null */
  avgHexScore: number | null
  /** 海斗专属：单局最高海斗战力；其他报告为 null */
  bestHexScore: number | null

  /** 第一局与最后一局的时间（毫秒时间戳） */
  firstGameAt: number | null
  lastGameAt: number | null
  /** 开局时间最晚的一局（按 0:00-5:59 视为「深夜」，越接近 6 点越晚） */
  latestNightGame: AnnualHighlightGame | null
  /** 0:00-5:59 开局的局数 */
  nightGames: number
  /** 一天之内打得最多的日期（YYYY-MM-DD）与局数 */
  busiestDay: { date: string; games: number } | null

  /** 按局数排序的英雄，最多 10 个 */
  topChampions: AnnualChampionStat[]
  /** 不同英雄数量 */
  uniqueChampions: number
  /** 至少 5 局里胜率最高的英雄 */
  bestWinRateChampion: AnnualChampionStat | null

  /** 海斗专属：按选择次数排序的海克斯强化，最多 12 个；其他报告为空数组 */
  topAugments: AnnualAugmentStat[]
  /** 海斗专属：至少 5 次选择里胜率最高的强化；其他报告为 null */
  bestWinRateAugment: AnnualAugmentStat | null

  /** 峡谷专属：五个位置的局数与胜率，按局数排序，没打过的位置不出现；其他报告为空数组 */
  positions: AnnualPositionStat[]
  /** 排位局数（单双排 420 + 灵活组排 440） */
  rankedGames: number
  /** 按队列统计，按局数排序，最多 8 个（全年总结里就是「模式分布」） */
  queues: AnnualQueueStat[]

  /** 同队至少 3 局的队友，按局数排序，最多 5 个（通常就是开黑搭子） */
  topTeammates: AnnualTeammateStat[]

  highlights: {
    mostDamage: AnnualHighlightGame | null
    mostKills: AnnualHighlightGame | null
    mostHealing: AnnualHighlightGame | null
    mostDamageTaken: AnnualHighlightGame | null
    longestGame: AnnualHighlightGame | null
    /** 海斗专属，其他报告为 null */
    bestHexScore: AnnualHighlightGame | null
    /** 峡谷专属，其他报告为 null */
    mostCs: AnnualHighlightGame | null
    /** 峡谷专属，其他报告为 null */
    mostVision: AnnualHighlightGame | null
  }

  /** 1-12 月，固定 12 项 */
  monthly: AnnualMonthStat[]

  persona: AnnualPersonaId
}

export interface AnnualReportProgress {
  /** 已请求的页数 */
  pages: number
  /** 已扫描的对局数（含其他年份 / 其他模式） */
  scannedGames: number
  /** 已收集到的、属于本次报告口径的对局数 */
  matchedGames: number
}

export interface LoadAnnualReportOptions {
  onProgress?: (progress: AnnualReportProgress) => void
  signal?: AbortSignal
  /** 忽略缓存重新拉取 */
  force?: boolean
}

// ==================== 口径 ====================

const SUMMONERS_RIFT_MAP_ID = 11
const RIFT_GAME_MODES = new Set(['CLASSIC', 'SWIFTPLAY'])
const RANKED_QUEUE_IDS = new Set([420, 440])
const POSITIONS: AnnualPosition[] = ['TOP', 'JUNGLE', 'MIDDLE', 'BOTTOM', 'UTILITY']

/** 召唤师峡谷的玩家对战：排位、匹配、快速模式；不含人机、自定义、无限火力等 */
export function isRiftGame(game: SgpGameSummaryLol): boolean {
  const { mapId, gameMode, queueId } = game.json
  if (mapId !== SUMMONERS_RIFT_MAP_ID || !RIFT_GAME_MODES.has((gameMode ?? '').toUpperCase())) return false
  if (!queueId || queueId <= 0) return false
  return getQueue(queueId)?.category !== 'VersusAi'
}

/** 全年口径：所有匹配出来的对局，不含自定义房间与训练模式 */
function isCountedGame(game: SgpGameSummaryLol): boolean {
  if (!game.json.queueId || game.json.queueId <= 0) return false
  return (game.json.gameMode ?? '').toUpperCase() !== 'PRACTICETOOL'
}

const KIND_FILTERS: Record<AnnualReportKind, (game: SgpGameSummaryLol) => boolean> = {
  all: isCountedGame,
  rift: isRiftGame,
  hex: isHexMayhemGame,
}

// ==================== 拉取 ====================

const PAGE_SIZE = 100
/** 确认单页能返回满 PAGE_SIZE 条之后，每批并发请求的页数 */
const PAGE_CONCURRENCY = 3
/** 安全上限：防止接口异常时无限翻页。全部战绩最多 8000 局，单个队列最多 4000 局 */
const MAX_PAGES_ALL = 80
const MAX_PAGES_PER_QUEUE = 40
/** 少于这个时长视为重开局，不计入 */
const MIN_GAME_DURATION_SEC = 180
const NIGHT_END_HOUR = 6

/** 已拉取的原始战绩：`${puuid}:${year}:all` 为全部战绩，`${puuid}:${year}:hex` 为海斗队列战绩 */
const rawGamesCache = new Map<string, SgpGameSummaryLol[]>()
const reportCache = new Map<string, AnnualReport>()

/**
 * 生成某一年某种口径的年度总结。同一账号在本次客户端运行期间会缓存，传 force 重新拉取。
 */
export async function loadAnnualReport(
  kind: AnnualReportKind,
  year: number,
  options: LoadAnnualReportOptions = {},
): Promise<AnnualReport> {
  const puuid = getPuuid() || (await lcu.getSummonerInfo()).puuid
  if (!puuid) throw new Error('无法获取当前账号的 PUUID')

  const reportKey = `${puuid}:${year}:${kind}`
  const cached = reportCache.get(reportKey)
  if (cached && !options.force) return cached

  const filter = KIND_FILTERS[kind]
  const yearPrefix = `${puuid}:${year}:`
  const allKey = `${yearPrefix}all`
  const hexKey = `${yearPrefix}hex`
  // force 时不读原始战绩缓存，但也不提前清空：拉取中途失败或被取消时，其他口径已有的报告仍然可用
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
      // 资源还没加载好时拿不到海斗队列 ID，只能拉全部战绩再本地筛选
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

  // 拉取成功后才更新缓存。重新生成时，这一年其他口径的旧报告与新数据不一致，一并丢弃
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
 * 按 tag 逐个分页拉取某一年的战绩。
 * @param keep 决定哪些对局要收集
 * @param progressFilter 决定进度里的 matchedGames 统计哪些对局（默认与 keep 相同）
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
    // 第一页先单独请求；确认接口单页能返回满 PAGE_SIZE 条之后，才按固定偏移并发请求后面的页
    let parallel = false
    let finished = false

    while (!finished && pagesFetched < maxPages) {
      if (options.signal?.aborted) throw new DOMException('已取消', 'AbortError')

      const batchSize = parallel ? Math.min(PAGE_CONCURRENCY, maxPages - pagesFetched) : 1
      const offsets = Array.from({ length: batchSize }, (_, i) => startIndex + i * PAGE_SIZE)
      const responses = await Promise.all(
        offsets.map((offset) => lcu.getSgpMatchHistory(puuid, { startIndex: offset, count: PAGE_SIZE, tag: tag || undefined })),
      )
      // 请求进行中无法中断，回来后再检查一次，避免取消后仍然写入缓存
      if (options.signal?.aborted) throw new DOMException('已取消', 'AbortError')

      // 按从新到旧的顺序处理这一批
      for (let i = 0; i < responses.length; i++) {
        const page = responses[i]?.games
        const games = Array.isArray(page) ? page : []
        pagesFetched++
        progress.pages++
        progress.scannedGames += games.length

        let reachedOlderYear = false
        // 用原始条数翻页，坏记录只影响自身，不影响后一页的偏移量。
        for (const raw of games) {
          const startedAt = getGameStartedAt(raw)
          // 缺少时间戳的对局无法判断年份，跳过；不能当成更早的对局，否则会提前停止翻页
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

        // 战绩按新到旧返回：已经翻到更早的年份，或者没有更多数据，就停止。
        // 不用「不足一页」判断结束：接口单页上限可能小于 PAGE_SIZE，那样第一页之后就会误停。
        if (reachedOlderYear || games.length === 0) {
          finished = true
          break
        }
        // 这一页没装满：同一批里按固定偏移取回的后续页会跳过一段对局，丢弃它们，从实际位置逐页继续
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
    // 非法时间（如 0 或秒级占位值）不应被当作已经翻到了往年。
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
  // 缺失胜负不能算作负场。过滤后再去重，以免残缺副本挤掉有效战绩。
  if (!me || typeof me.win !== 'boolean' || getDurationSec(game, me) < MIN_GAME_DURATION_SEC) return null
  const gameMode = typeof data.gameMode === 'string' ? data.gameMode : ''
  if (participants.length === data.participants.length && gameMode === data.gameMode) return game
  return { ...game, json: { ...data, gameMode, participants } }
}

function stat(value: number): number {
  return Number.isFinite(value) && value >= 0 ? value : 0
}

// ==================== 汇总 ====================

/**
 * 人设判定的基准值：大致对应「这个模式里明显高于普通玩家」的水平。
 * 峡谷与大乱斗类模式差别很大，按每局所在的模式分别累加基准，混合口径（全年）也不会失真。
 */
const PERSONA_BASELINES = {
  rift: { killParticipation: 0.65, deaths: 3.5, allyHealing: 7000 },
  other: { killParticipation: 0.72, deaths: 5.5, allyHealing: 12000 },
} as const
const DAMAGE_SHARE_BASELINE = 0.28
const VISION_PER_MINUTE_BASELINE = 1.6

function buildReport(kind: AnnualReportKind, year: number, puuid: string, rawGames: SgpGameSummaryLol[]): AnnualReport {
  // 原始缓存只包含 prepareReportGame 验证过的对局。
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

  // 人设用：实际值与基准值分别累加，最后取比值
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

    // ---- 总量 ----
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

    // ---- 人设用的比例 ----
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

    // ---- 连胜 / 连败 ----
    if (me.win) {
      winStreak++
      lossStreak = 0
    } else {
      lossStreak++
      winStreak = 0
    }
    longestWin = Math.max(longestWin, winStreak)
    longestLoss = Math.max(longestLoss, lossStreak)

    // ---- 海斗战力 ----
    if (hexScore != null) {
      scoreSum += hexScore
      scoreCount++
      monthlyScoreSum[date.getMonth()] += hexScore
      monthlyScoreCount[date.getMonth()]++
    }

    // ---- 月度 ----
    const month = monthly[date.getMonth()]
    month.games++
    if (me.win) month.wins++

    // ---- 时间 ----
    const dayKey = `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())}`
    days.set(dayKey, (days.get(dayKey) ?? 0) + 1)
    if (date.getHours() < NIGHT_END_HOUR) {
      nightGames++
      const minuteOfDay = date.getHours() * 60 + date.getMinutes()
      if (!latestNight || minuteOfDay > latestNight.minutes) latestNight = { minutes: minuteOfDay, game: highlight }
    }

    // ---- 英雄 ----
    const champion = champions.get(me.championId) ?? {
      championId: me.championId, games: 0, wins: 0, winRate: 0, kills: 0, deaths: 0, assists: 0, kda: 0,
    }
    champion.games++
    if (me.win) champion.wins++
    champion.kills += highlight.kills
    champion.deaths += highlight.deaths
    champion.assists += highlight.assists
    if (me.championId > 0) champions.set(me.championId, champion)

    // ---- 海克斯强化（海斗专属） ----
    if (isHex) {
      for (const augmentId of getAugmentIds(me)) {
        const augment = augments.get(augmentId) ?? { augmentId, picks: 0, wins: 0, winRate: 0 }
        augment.picks++
        if (me.win) augment.wins++
        augments.set(augmentId, augment)
      }
    }

    // ---- 位置（峡谷专属） ----
    if (isRift) {
      const position = getPosition(me)
      if (position) {
        const stat = positions.get(position) ?? { position, games: 0, wins: 0, winRate: 0 }
        stat.games++
        if (me.win) stat.wins++
        positions.set(position, stat)
      }
    }

    // ---- 队列 ----
    const queue = queues.get(queueId) ?? { queueId, gameMode: game.json.gameMode, games: 0, wins: 0, winRate: 0 }
    queue.games++
    if (me.win) queue.wins++
    queues.set(queueId, queue)

    // ---- 队友 ----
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
      // 用最近一次看到的名字，玩家改名后显示新名字
      stat.gameName = mate.riotIdGameName || mate.summonerName || stat.gameName
      stat.tagLine = mate.riotIdTagline || stat.tagLine
      teammates.set(mate.puuid, stat)
    }

    // ---- 高光 ----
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
    // 视野只在峡谷对局里有意义，且至少 20 局峡谷才参与判定
    vision: riftGames >= 20 ? riftVisionPerMinuteSum / riftGames / VISION_PER_MINUTE_BASELINE : 0,
  })
  return report
}

/**
 * 按「最突出」的那一项挑人设：每项都已经换算成「实际值 / 基准值」，取最大的那个，不足 1 就是六边形战士。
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
    // 全年口径包含所有模式，局数门槛相应提高
    ['grinder', games / (report.kind === 'all' ? 800 : 400)],
    ['night-owl', games >= 20 ? (report.nightGames / games) / 0.25 : 0],
    ['one-trick', games >= 20 ? topShare / 0.25 : 0],
  ]
  const [best, score] = candidates.sort((a, b) => b[1] - a[1])[0]
  return score >= 1 ? best : 'all-rounder'
}

// ==================== 工具 ====================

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

/** 取 value 最大的一项；并列时取 tieBreak 更大的（比如局数更多、样本更可信的）。 */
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
