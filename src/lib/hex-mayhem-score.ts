/**
 * Hextech ARAM rating -- an exclusive player skill score for Hextech ARAM (gameMode = KIWI).
 *
 * Score range 1000 - 4000, with 2500 as the average.
 *
 * Design:
 * Hextech augments inflate absolute numbers like damage and healing heavily and vary wildly from game to game, so this **uses no absolute thresholds at all**;
 * every metric is compared only against the other players in the same game:
 *
 * 1. Within a single game, first compute a "composite performance" (0-1) for all 10 players; each metric is the ratio "self / team average";
 * 2. Then standardize the target player's composite performance among the 10 players (z-score), so in every game all players' z-scores average 0,
 *    and scores naturally center on 2500 without drifting as patches or augment strength change;
 * 3. Add a symmetric win/loss adjustment (win +, loss -, with the overall mean still 0);
 * 4. Average multiple games with time-decay weighting, then shrink toward 2500 based on sample size (few games won't let a couple of godlike/disastrous games carry you),
 *    and finally smooth-map with tanh onto 1000 - 4000.
 *
 * Composition of single-game composite performance (weights in COMPOSITE_WEIGHTS):
 * - Contribution: among the damage / tanking / utility channels, the strongest one dominates (no need to know champion roles:
 *   tanks aren't judged poorly for low damage, and healers aren't judged poorly for low damage taken);
 * - Participation: kills + assists relative to the team average;
 * - Survival: deaths relative to the team average (fewer is better);
 * - KDA: relative to the average of all 10 players, adding cross-team comparison;
 * - Push: damage to turrets relative to the team average.
 *
 * Note: the weights and mapping slope are inferred from the meaning of each metric and have not yet been statistically calibrated against a large sample of real games.
 */

import type { SgpGameSummaryLol, SgpParticipantLol } from '@/types/sgp'
import { shouldSkipSonaStrengthGame } from '@/lib/player-strength-score'

export const HEX_MAYHEM_GAME_MODE = 'KIWI'
export const HEX_MAYHEM_MIN_SCORE = 1000
export const HEX_MAYHEM_MAX_SCORE = 4000
export const HEX_MAYHEM_AVERAGE_SCORE = 2500

/** Each sub-score is 0-100, where 50 = on par with the team (or lobby) average. */
export interface HexMayhemBreakdown {
  /** Damage: damage to champions */
  damage: number
  /** Tanking: damage taken + self-mitigated damage, scaled by death count */
  tank: number
  /** Utility: healing/shielding to teammates + crowd control duration */
  utility: number
  /** Contribution: adaptive combination of the three channels above */
  contribution: number
  /** Participation */
  participation: number
  /** Survival */
  survival: number
  /** KDA (relative to the whole game) */
  kda: number
  /** Push */
  push: number
}

export interface HexMayhemGameScore {
  gameId: number
  championId: number
  win: boolean
  /** Single-game Hextech ARAM rating (1000 - 4000), reflecting only this game with no sample shrinkage. */
  score: number
  /** Z-score of composite performance among the 10 players in this game, including the win/loss adjustment. */
  performance: number
  breakdown: HexMayhemBreakdown
}

export interface HexMayhemScore {
  puuid: string
  /** Hextech ARAM rating, integer, 1000 - 4000. */
  score: number
  /** Raw score before sample-size shrinkage. */
  rawScore: number
  /** Sample confidence 0-1; approaches 1 as the number of games grows. */
  confidence: number
  validGames: number
  winRate: number
  breakdown: HexMayhemBreakdown
  games: HexMayhemGameScore[]
}

export interface HexMayhemScoreOptions {
  /** Time-decay half-life (in games); games must be ordered newest to oldest. */
  recencyHalfLife: number
  /** Sample shrinkage strength: equivalent to having this many "average performance" games in the prior. */
  priorGames: number
  /** Games shorter than this duration (seconds) are treated as invalid (remakes / early FF). */
  minGameDurationSeconds: number
}

const DEFAULT_OPTIONS: HexMayhemScoreOptions = {
  recencyHalfLife: 12,
  priorGames: 5,
  minGameDurationSeconds: 300,
}

const COMPOSITE_WEIGHTS = {
  contribution: 0.42,
  participation: 0.22,
  survival: 0.2,
  kda: 0.1,
  push: 0.06,
} as const

/** Weights for contribution channels sorted strongest first: the strongest one dominates. */
const CONTRIBUTION_CHANNEL_WEIGHTS = [0.6, 0.28, 0.12] as const
/** Within the utility channel: healing/shield / crowd control. */
const UTILITY_HEAL_SHIELD_WEIGHT = 0.7
/** When heal+shield reaches this ratio of "team average damage", it counts as equal to an average damage dealer's contribution. */
const HEAL_SHIELD_PARITY_RATIO = 0.4
/** Steepness of the log-logistic curve mapping ratio -> 0-1: ratio 2 -> 0.75, ratio 0.5 -> 0.25. */
const RATIO_CURVE_EXPONENT = 1.6
/** Lower bound on the standard deviation of composite performance across the 10 players in a game, to avoid amplifying tiny gaps when everyone performs similarly. */
const MIN_GAME_SPREAD = 0.04
const MAX_GAME_Z = 2.5
/** Win/loss adjustment (in z-score units), added on wins and subtracted on losses. */
const WIN_BONUS = 0.3
/** Tanh scale for z-score -> score: a shrunk average z of ±1 corresponds to about 3640 / 1360 points. */
const SCORE_Z_SCALE = 1
const MIN_PARTICIPANTS = 6

export function isHexMayhemGameMode(gameMode: string | null | undefined): boolean {
  return (gameMode ?? '').toUpperCase() === HEX_MAYHEM_GAME_MODE
}

export function isHexMayhemGame(game: SgpGameSummaryLol): boolean {
  return isHexMayhemGameMode(game.json.gameMode)
}

/**
 * Compute a player's Hextech ARAM rating.
 *
 * @param games Match history list (newest to oldest); non-Hextech ARAM games are ignored automatically
 * @returns null when there are no valid Hextech ARAM games
 */
export function calculateHexMayhemScore(
  games: SgpGameSummaryLol[],
  puuid: string,
  options: Partial<HexMayhemScoreOptions> = {},
): HexMayhemScore | null {
  const resolvedOptions = { ...DEFAULT_OPTIONS, ...options }
  const gameScores = games
    .map((game) => calculateHexMayhemGameScore(game, puuid, resolvedOptions))
    .filter((score): score is HexMayhemGameScore => score !== null)

  if (gameScores.length === 0) return null

  const weights = gameScores.map((_, index) => Math.pow(0.5, index / Math.max(resolvedOptions.recencyHalfLife, 1)))
  const averagePerformance = weightedAverage(gameScores.map((game) => game.performance), weights)
  const confidence = gameScores.length / (gameScores.length + Math.max(resolvedOptions.priorGames, 0))

  return {
    puuid,
    score: Math.round(performanceToScore(averagePerformance * confidence)),
    rawScore: Math.round(performanceToScore(averagePerformance)),
    confidence,
    validGames: gameScores.length,
    winRate: weightedAverage(gameScores.map((game) => (game.win ? 1 : 0)), weights),
    breakdown: averageBreakdown(gameScores, weights),
    games: gameScores,
  }
}

export function calculateHexMayhemGameScore(
  game: SgpGameSummaryLol,
  puuid: string,
  options: Partial<HexMayhemScoreOptions> = {},
): HexMayhemGameScore | null {
  const resolvedOptions = { ...DEFAULT_OPTIONS, ...options }
  if (!isHexMayhemGame(game)) return null

  const participants = game.json.participants ?? []
  const participant = participants.find((item) => item.puuid === puuid)
  if (!participant) return null
  if (participants.length < MIN_PARTICIPANTS) return null

  const duration = participant.timePlayed || game.json.gameDuration || 0
  if (duration < resolvedOptions.minGameDurationSeconds) return null
  // Early FF games and games with AFK teammates have distorted data; use the same skip rules as the general rating score.
  if (shouldSkipSonaStrengthGame(game, puuid)) return null

  const gameContext = buildGameContext(participants)
  const teamContexts = new Map<number, TeamContext>()
  const getTeamContext = (teamId: number): TeamContext => {
    let context = teamContexts.get(teamId)
    if (!context) {
      context = buildTeamContext(participants.filter((item) => item.teamId === teamId))
      teamContexts.set(teamId, context)
    }
    return context
  }

  const breakdowns = participants.map((item) => calculateBreakdown(item, getTeamContext(item.teamId), gameContext))
  const composites = breakdowns.map(calculateComposite)
  const index = participants.indexOf(participant)

  const spread = Math.max(standardDeviation(composites), MIN_GAME_SPREAD)
  const relative = clamp((composites[index] - average(composites)) / spread, -MAX_GAME_Z, MAX_GAME_Z)
  const performance = relative + (participant.win ? WIN_BONUS : -WIN_BONUS)

  return {
    gameId: game.json.gameId,
    championId: participant.championId,
    win: participant.win,
    score: Math.round(performanceToScore(performance)),
    performance,
    breakdown: toPercentBreakdown(breakdowns[index]),
  }
}

export function formatHexMayhemScore(score: HexMayhemScore | null | undefined): string {
  return score ? String(score.score) : '--'
}

// ==================== Per-game calculation ====================

interface TeamContext {
  meanDamage: number
  meanTank: number
  meanTakedowns: number
  meanDeaths: number
  meanTurretDamage: number
}

interface GameContext {
  meanKda: number
  meanCrowdControl: number
}

function buildTeamContext(team: SgpParticipantLol[]): TeamContext {
  return {
    meanDamage: average(team.map((item) => safeNumber(item.totalDamageDealtToChampions))),
    meanTank: average(team.map(getTankValue)),
    meanTakedowns: average(team.map(getTakedowns)),
    meanDeaths: average(team.map((item) => safeNumber(item.deaths))),
    meanTurretDamage: average(team.map((item) => safeNumber(item.damageDealtToTurrets))),
  }
}

function buildGameContext(participants: SgpParticipantLol[]): GameContext {
  return {
    meanKda: average(participants.map(getKda)),
    meanCrowdControl: average(participants.map((item) => safeNumber(item.timeCCingOthers))),
  }
}

/** Each sub-score is 0-1, where 0.5 = on par with the reference group's average. */
function calculateBreakdown(
  participant: SgpParticipantLol,
  team: TeamContext,
  game: GameContext,
): HexMayhemBreakdown {
  const damage = ratioScore(safeNumber(participant.totalDamageDealtToChampions), team.meanDamage)
  const tank = ratioScore(getTankValue(participant), team.meanTank)

  const healShield =
    safeNumber(participant.totalHealsOnTeammates) + safeNumber(participant.totalDamageShieldedOnTeammates)
  const healShieldScore = ratioScore(healShield, team.meanDamage * HEAL_SHIELD_PARITY_RATIO)
  const crowdControlScore = ratioScore(safeNumber(participant.timeCCingOthers), game.meanCrowdControl)
  const utility =
    healShieldScore * UTILITY_HEAL_SHIELD_WEIGHT + crowdControlScore * (1 - UTILITY_HEAL_SHIELD_WEIGHT)

  const channels = [damage, tank, utility].sort((a, b) => b - a)
  const contribution = channels.reduce(
    (total, value, index) => total + value * CONTRIBUTION_CHANNEL_WEIGHTS[index],
    0,
  )

  return {
    damage,
    tank,
    utility,
    contribution,
    participation: ratioScore(getTakedowns(participant), team.meanTakedowns),
    // Add +1 to numerator and denominator for smoothing, so the ratio doesn't diverge at 0 deaths and 1 extra death doesn't make a huge difference in low-death games.
    survival: ratioScore(team.meanDeaths + 1, safeNumber(participant.deaths) + 1),
    kda: ratioScore(getKda(participant), game.meanKda),
    push: ratioScore(safeNumber(participant.damageDealtToTurrets), team.meanTurretDamage),
  }
}

function calculateComposite(breakdown: HexMayhemBreakdown): number {
  return (
    breakdown.contribution * COMPOSITE_WEIGHTS.contribution +
    breakdown.participation * COMPOSITE_WEIGHTS.participation +
    breakdown.survival * COMPOSITE_WEIGHTS.survival +
    breakdown.kda * COMPOSITE_WEIGHTS.kda +
    breakdown.push * COMPOSITE_WEIGHTS.push
  )
}

/**
 * Tanking value: damage taken + self-mitigated damage, scaled by the square root of deaths.
 * Without scaling, players who die constantly would be misjudged as great frontliners for "taking a lot of damage".
 */
function getTankValue(participant: SgpParticipantLol): number {
  const absorbed = safeNumber(participant.totalDamageTaken) + safeNumber(participant.damageSelfMitigated)
  return absorbed / Math.sqrt(safeNumber(participant.deaths) + 1)
}

function getTakedowns(participant: SgpParticipantLol): number {
  return safeNumber(participant.kills) + safeNumber(participant.assists)
}

function getKda(participant: SgpParticipantLol): number {
  return getTakedowns(participant) / Math.max(safeNumber(participant.deaths), 1)
}

/**
 * Map the "self / reference" ratio onto 0-1: ratio 1 -> 0.5, log-symmetric (2x and 1/2x are equidistant from center),
 * smoothly saturating at both ends so an extreme single metric can't pull the score infinitely. When the reference is 0 (the whole team is 0 on that metric), treat it as no information and return 0.5.
 */
function ratioScore(value: number, reference: number): number {
  if (!(reference > 0)) return 0.5
  if (!(value > 0)) return 0

  const powered = Math.pow(value / reference, RATIO_CURVE_EXPONENT)
  return powered / (1 + powered)
}

// ==================== Aggregation and mapping ====================

function performanceToScore(performance: number): number {
  const halfRange = (HEX_MAYHEM_MAX_SCORE - HEX_MAYHEM_MIN_SCORE) / 2
  return clamp(
    HEX_MAYHEM_AVERAGE_SCORE + halfRange * Math.tanh(performance / SCORE_Z_SCALE),
    HEX_MAYHEM_MIN_SCORE,
    HEX_MAYHEM_MAX_SCORE,
  )
}

function toPercentBreakdown(breakdown: HexMayhemBreakdown): HexMayhemBreakdown {
  return mapBreakdown((key) => breakdown[key] * 100)
}

function averageBreakdown(games: HexMayhemGameScore[], weights: number[]): HexMayhemBreakdown {
  return mapBreakdown((key) => weightedAverage(games.map((game) => game.breakdown[key]), weights))
}

function mapBreakdown(mapper: (key: keyof HexMayhemBreakdown) => number): HexMayhemBreakdown {
  return {
    damage: mapper('damage'),
    tank: mapper('tank'),
    utility: mapper('utility'),
    contribution: mapper('contribution'),
    participation: mapper('participation'),
    survival: mapper('survival'),
    kda: mapper('kda'),
    push: mapper('push'),
  }
}

function weightedAverage(values: number[], weights: number[]): number {
  const totalWeight = weights.reduce((total, weight) => total + weight, 0)
  if (values.length === 0 || totalWeight <= 0) return 0
  return values.reduce((total, value, index) => total + value * (weights[index] ?? 0), 0) / totalWeight
}

function average(values: number[]): number {
  if (values.length === 0) return 0
  return values.reduce((total, value) => total + value, 0) / values.length
}

function standardDeviation(values: number[]): number {
  if (values.length === 0) return 0
  const mean = average(values)
  return Math.sqrt(average(values.map((value) => Math.pow(value - mean, 2))))
}

function safeNumber(value: number | null | undefined): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : 0
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value))
}
