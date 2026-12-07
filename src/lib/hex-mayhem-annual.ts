/**
 * 海斗年度总结
 *
 * 分页拉取当前账号某一年的全部海克斯大乱斗（gameMode = KIWI）战绩，汇总成一份年度报告。
 * 只依赖 SGP 战绩接口（失败时 lcu 内部会回退到客户端原生战绩接口）。
 */
import type { SgpGameSummaryLol, SgpParticipantLol } from '@/types/sgp'
import { lcu, queueIdToTag } from '@/lib/lcu'
import { getPuuid, getQueueIdsByGameMode } from '@/lib/assets'
import {
  calculateHexMayhemGameScore,
  HEX_MAYHEM_AVERAGE_SCORE,
  isHexMayhemGame,
} from '@/lib/hex-mayhem-score'

// ==================== 报告结构（UI 只依赖这些类型） ====================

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

/** 单局高光（用于「最高伤害」「最多击杀」等卡片） */
export interface AnnualHighlightGame {
  gameId: number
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
  /** 对局时长（秒） */
  durationSec: number
  /** 这局的海斗战力（1000-4000） */
  hexScore: number | null
}

export interface AnnualMonthStat {
  /** 1-12 */
  month: number
  games: number
  wins: number
  /** 该月各局海斗战力的平均值，没有对局时为 null */
  avgHexScore: number | null
}

/** 根据数据挑出的「年度人设」，UI 用 id 选择文案与配色 */
export type AnnualPersonaId =
  | 'damage-dealer' // 伤害制造机：场均伤害占比高
  | 'unkillable' // 不死之身：场均死亡少
  | 'teamfighter' // 团战发动机：参团率高
  | 'healer' // 奶妈天使：治疗量高
  | 'grinder' // 海斗劳模：局数很多
  | 'night-owl' // 夜猫子：深夜局占比高
  | 'one-trick' // 绝活哥：最常玩英雄占比高
  | 'all-rounder' // 六边形战士：兜底

export interface HexMayhemAnnualReport {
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

  doubleKills: number
  tripleKills: number
  quadraKills: number
  pentaKills: number

  /** 最长连胜 / 连败（按时间顺序） */
  longestWinStreak: number
  longestLossStreak: number

  /** 全年各局海斗战力的平均值（1000-4000，2500 为平均水平），没有可评分对局时为 null */
  avgHexScore: number | null
  /** 单局最高海斗战力 */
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

  /** 按选择次数排序的海克斯强化，最多 12 个 */
  topAugments: AnnualAugmentStat[]
  /** 至少 5 次选择里胜率最高的强化 */
  bestWinRateAugment: AnnualAugmentStat | null

  /** 同队至少 3 局的队友，按局数排序，最多 5 个（通常就是开黑搭子） */
  topTeammates: AnnualTeammateStat[]

  highlights: {
    mostDamage: AnnualHighlightGame | null
    mostKills: AnnualHighlightGame | null
    mostHealing: AnnualHighlightGame | null
    mostDamageTaken: AnnualHighlightGame | null
    longestGame: AnnualHighlightGame | null
    bestHexScore: AnnualHighlightGame | null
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
  /** 已收集到的该年海斗对局数 */
  matchedGames: number
}

// ==================== 拉取 ====================

const PAGE_SIZE = 100
/** 安全上限：单个队列最多翻这么多页，防止接口异常时无限循环 */
const MAX_PAGES_PER_QUEUE = 40
/** 少于这个时长视为重开局，不计入 */
const MIN_GAME_DURATION_SEC = 180
const NIGHT_END_HOUR = 6

const reportCache = new Map<string, HexMayhemAnnualReport>()

/**
 * 生成某一年的海斗总结。同一账号同一年份在本次客户端运行期间会缓存，传 force 重新拉取。
 */
export async function loadHexMayhemAnnualReport(
  year: number,
  options: {
    onProgress?: (progress: AnnualReportProgress) => void
    signal?: AbortSignal
    force?: boolean
  } = {},
): Promise<HexMayhemAnnualReport> {
  const puuid = getPuuid() || (await lcu.getSummonerInfo()).puuid
  if (!puuid) throw new Error('无法获取当前账号的 PUUID')

  const cacheKey = `${puuid}:${year}`
  const cached = reportCache.get(cacheKey)
  if (cached && !options.force) return cached

  const games = await fetchYearGames(puuid, year, options)
  const report = buildReport(year, puuid, games)
  reportCache.set(cacheKey, report)
  return report
}

async function fetchYearGames(
  puuid: string,
  year: number,
  options: { onProgress?: (progress: AnnualReportProgress) => void; signal?: AbortSignal },
): Promise<SgpGameSummaryLol[]> {
  const yearStart = new Date(year, 0, 1).getTime()
  const yearEnd = new Date(year + 1, 0, 1).getTime()
  const progress: AnnualReportProgress = { pages: 0, scannedGames: 0, matchedGames: 0 }
  const collected = new Map<number, SgpGameSummaryLol>()

  // 海斗可能有多个队列；资源还没加载好时拿不到队列 ID，就不带 tag 拉全部再本地过滤。
  const queueIds = getQueueIdsByGameMode('KIWI')
  const tags = queueIds.length > 0 ? queueIds.map(queueIdToTag) : ['']

  for (const tag of tags) {
    let startIndex = 0
    for (let page = 0; page < MAX_PAGES_PER_QUEUE; page++) {
      if (options.signal?.aborted) throw new DOMException('已取消', 'AbortError')

      const resp = await lcu.getSgpMatchHistory(puuid, { startIndex, count: PAGE_SIZE, tag: tag || undefined })
      // 请求进行中无法中断，回来后再检查一次，避免取消后仍然写入缓存
      if (options.signal?.aborted) throw new DOMException('已取消', 'AbortError')
      const games = resp.games ?? []
      progress.pages++
      progress.scannedGames += games.length

      let reachedOlderYear = false
      for (const game of games) {
        const startedAt = getGameStartedAt(game)
        // 缺少时间戳的对局无法判断年份，跳过；不能当成更早的对局，否则会提前停止翻页
        if (!startedAt) continue
        if (startedAt < yearStart) {
          reachedOlderYear = true
          continue
        }
        if (startedAt >= yearEnd || !isHexMayhemGame(game)) continue
        collected.set(game.json.gameId, game)
      }
      progress.matchedGames = collected.size
      options.onProgress?.({ ...progress })

      // 战绩按新到旧返回：已经翻到更早的年份，或者没有更多数据，就停止。
      // 不用「不足一页」判断结束：接口单页上限可能小于 PAGE_SIZE，那样第一页之后就会误停。
      if (reachedOlderYear || games.length === 0) break
      startIndex += games.length
    }
  }

  return Array.from(collected.values())
}

function getGameStartedAt(game: SgpGameSummaryLol): number {
  return game.json.gameStartTimestamp || game.json.gameCreation || 0
}

// ==================== 汇总 ====================

function buildReport(year: number, puuid: string, rawGames: SgpGameSummaryLol[]): HexMayhemAnnualReport {
  // 只保留找得到自己、且不是重开局的对局，按时间从旧到新排序
  const games = rawGames
    .map((game) => ({ game, me: game.json.participants.find((p) => p.puuid === puuid) }))
    .filter((item): item is { game: SgpGameSummaryLol; me: SgpParticipantLol } => {
      return Boolean(item.me) && getDurationSec(item.game, item.me!) >= MIN_GAME_DURATION_SEC
    })
    .sort((a, b) => getGameStartedAt(a.game) - getGameStartedAt(b.game))

  const champions = new Map<number, AnnualChampionStat>()
  const augments = new Map<number, AnnualAugmentStat>()
  const teammates = new Map<string, AnnualTeammateStat>()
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
  let damage = 0, healing = 0, damageTaken = 0, gold = 0
  let doubles = 0, triples = 0, quadras = 0, pentas = 0
  let winStreak = 0, lossStreak = 0, longestWin = 0, longestLoss = 0
  let scoreSum = 0, scoreCount = 0
  let damageShareSum = 0, killParticipationSum = 0
  /** 只算对队友的治疗与护盾，用于「奶妈」人设；吸血、自回不算 */
  let allyHealing = 0
  let nightGames = 0
  let latestNight: { minutes: number; game: AnnualHighlightGame } | null = null

  const highlights: HexMayhemAnnualReport['highlights'] = {
    mostDamage: null,
    mostKills: null,
    mostHealing: null,
    mostDamageTaken: null,
    longestGame: null,
    bestHexScore: null,
  }

  for (const { game, me } of games) {
    const startedAt = getGameStartedAt(game)
    const date = new Date(startedAt)
    const durationSec = getDurationSec(game, me)
    const hexScore = calculateHexMayhemGameScore(game, puuid)?.score ?? null
    const myHealing = getHealing(me)
    const highlight: AnnualHighlightGame = {
      gameId: game.json.gameId,
      startedAt,
      championId: me.championId,
      win: me.win,
      kills: me.kills,
      deaths: me.deaths,
      assists: me.assists,
      damageToChampions: me.totalDamageDealtToChampions,
      healing: myHealing,
      damageTaken: me.totalDamageTaken,
      durationSec,
      hexScore,
    }

    // ---- 总量 ----
    if (me.win) wins++
    totalTime += durationSec
    kills += me.kills
    deaths += me.deaths
    assists += me.assists
    damage += me.totalDamageDealtToChampions
    healing += myHealing
    allyHealing += (me.totalHealsOnTeammates || 0) + (me.totalDamageShieldedOnTeammates || 0)
    damageTaken += me.totalDamageTaken
    gold += me.goldEarned
    doubles += me.doubleKills
    triples += me.tripleKills
    quadras += me.quadraKills
    pentas += me.pentaKills

    // ---- 人设用的比例 ----
    const team = game.json.participants.filter((p) => p.teamId === me.teamId)
    const teamDamage = team.reduce((sum, p) => sum + p.totalDamageDealtToChampions, 0)
    const teamKills = team.reduce((sum, p) => sum + p.kills, 0)
    damageShareSum += teamDamage > 0 ? me.totalDamageDealtToChampions / teamDamage : 0
    killParticipationSum += teamKills > 0 ? (me.kills + me.assists) / teamKills : 0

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
      const minutes = date.getHours() * 60 + date.getMinutes()
      if (!latestNight || minutes > latestNight.minutes) latestNight = { minutes, game: highlight }
    }

    // ---- 英雄 ----
    const champion = champions.get(me.championId) ?? {
      championId: me.championId, games: 0, wins: 0, winRate: 0, kills: 0, deaths: 0, assists: 0, kda: 0,
    }
    champion.games++
    if (me.win) champion.wins++
    champion.kills += me.kills
    champion.deaths += me.deaths
    champion.assists += me.assists
    champions.set(me.championId, champion)

    // ---- 海克斯强化 ----
    for (const augmentId of getAugmentIds(me)) {
      const augment = augments.get(augmentId) ?? { augmentId, picks: 0, wins: 0, winRate: 0 }
      augment.picks++
      if (me.win) augment.wins++
      augments.set(augmentId, augment)
    }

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
    highlights.mostDamage = pickMax(highlights.mostDamage, highlight, (g) => g.damageToChampions)
    highlights.mostKills = pickMax(highlights.mostKills, highlight, (g) => g.kills)
    highlights.mostHealing = pickMax(highlights.mostHealing, highlight, (g) => g.healing)
    highlights.mostDamageTaken = pickMax(highlights.mostDamageTaken, highlight, (g) => g.damageTaken)
    highlights.longestGame = pickMax(highlights.longestGame, highlight, (g) => g.durationSec)
    if (hexScore != null) {
      highlights.bestHexScore = pickMax(highlights.bestHexScore, highlight, (g) => g.hexScore ?? 0)
    }
  }

  monthly.forEach((month, index) => {
    month.avgHexScore = monthlyScoreCount[index] > 0 ? Math.round(monthlyScoreSum[index] / monthlyScoreCount[index]) : null
  })

  const championList = Array.from(champions.values()).map((c) => ({
    ...c,
    winRate: ratio(c.wins, c.games),
    kda: (c.kills + c.assists) / Math.max(c.deaths, 1),
  }))
  const augmentList = Array.from(augments.values()).map((a) => ({ ...a, winRate: ratio(a.wins, a.picks) }))
  const teammateList = Array.from(teammates.values())
    .filter((t) => t.games >= 3)
    .map((t) => ({ ...t, winRate: ratio(t.wins, t.games) }))

  const totalGames = games.length
  const busiest = Array.from(days.entries()).sort((a, b) => b[1] - a[1])[0]
  const topChampions = [...championList].sort((a, b) => b.games - a.games || b.winRate - a.winRate).slice(0, 10)

  const report: HexMayhemAnnualReport = {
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
    topTeammates: teammateList.sort((a, b) => b.games - a.games || b.winRate - a.winRate).slice(0, 5),
    highlights,
    monthly,
    persona: 'all-rounder',
  }

  report.persona = pickPersona(report, {
    avgDamageShare: totalGames > 0 ? damageShareSum / totalGames : 0,
    avgKillParticipation: totalGames > 0 ? killParticipationSum / totalGames : 0,
    avgAllyHealing: totalGames > 0 ? allyHealing / totalGames : 0,
  })
  return report
}

/**
 * 按「最突出」的那一项挑人设。各阈值是按海斗常见数据推定的，大致对应「明显高于普通玩家」。
 */
function pickPersona(
  report: HexMayhemAnnualReport,
  extra: { avgDamageShare: number; avgKillParticipation: number; avgAllyHealing: number },
): AnnualPersonaId {
  const games = report.totalGames
  if (games === 0) return 'all-rounder'

  const avgDeaths = report.totalDeaths / games
  const topShare = report.topChampions[0] ? report.topChampions[0].games / games : 0

  // 每项给一个「突出程度」，取最大的那个
  const candidates: Array<[AnnualPersonaId, number]> = [
    ['damage-dealer', extra.avgDamageShare / 0.28],
    ['teamfighter', extra.avgKillParticipation / 0.72],
    ['unkillable', avgDeaths > 0 ? 5.5 / avgDeaths : 2],
    // 场均对队友治疗 + 护盾达到 1.2 万，才算真正的奶妈
    ['healer', extra.avgAllyHealing / 12000],
    ['grinder', games / 400],
    ['night-owl', games >= 20 ? (report.nightGames / games) / 0.25 : 0],
    ['one-trick', games >= 20 ? topShare / 0.25 : 0],
  ]
  const [best, score] = candidates.sort((a, b) => b[1] - a[1])[0]
  return score >= 1 ? best : 'all-rounder'
}

// ==================== 工具 ====================

function getDurationSec(game: SgpGameSummaryLol, me: SgpParticipantLol): number {
  return me.timePlayed || game.json.gameDuration || 0
}

function getHealing(p: SgpParticipantLol): number {
  return (p.totalHeal || 0) + (p.totalHealsOnTeammates || 0) + (p.totalDamageShieldedOnTeammates || 0)
}

function getAugmentIds(p: SgpParticipantLol): number[] {
  return [p.playerAugment1, p.playerAugment2, p.playerAugment3, p.playerAugment4, p.playerAugment5, p.playerAugment6]
    .filter((id): id is number => typeof id === 'number' && id > 0)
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
