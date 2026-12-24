import { useState, useEffect, useCallback, useRef, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { Modal } from '@/components/ui/Modal'
import { MatchHistoryModal } from '@/components/ui/MatchHistoryModal'
import { lcu, queueIdToTag } from '@/lib/lcu'
import { store } from '@/lib/store'
import { getChampIcon } from '@/lib/assets'
import { getRating } from '@/lib/features'
import { filterSonaStrengthGamesByQueue, shouldSkipSonaStrengthGame } from '@/lib/player-strength-score'
import { withTimeout } from '@/lib/utils'
import { useI18n } from '@/i18n'
import type { GameflowTeamPlayer, PlayerChampionSelection } from '@/types/lcu'
import '@/styles/GameAnalysisModal.css'

// ==================== Types ====================

interface RecentGame {
  championId: number
  win: boolean
  kills: number
  deaths: number
  assists: number
}

const POSITION_ORDER: Record<string, number> = {
  top: 1,
  jungle: 2,
  mid: 3,
  bot: 4,
  utility: 5,
}

const sortTeamByPosition = (team: PlayerAnalysis[]): PlayerAnalysis[] => {
  return [...team].sort((a, b) => {
    const aPos = POSITION_ORDER[a.selectedPosition] ?? 99
    const bPos = POSITION_ORDER[b.selectedPosition] ?? 99
    return aPos - bPos
  })
}

interface PlayerAnalysis {
  puuid: string
  summonerId: number
  summonerName: string
  championId: number
  teamParticipantId: number
  selectedPosition: string
  winRate: number | null
  wins: number
  total: number
  kdaNum: number
  avgK: number
  avgD: number
  avgA: number
  rankText: string
  rankColor: string
  rating: string
  premadeGroup: string | null
  recentGames: RecentGame[]
  /** Anonymous mode flag */
  isBroadcaster: boolean
}

interface GameInfo {
  queueName: string
  gameMode: string
  mapName: string
  isBlueTeam: boolean
  queueId: number
}

// ==================== Rank color mapping ====================

const RANK_COLORS: Record<string, string> = {
  CHALLENGER: '#f1c40f',
  GRANDMASTER: '#e74c3c',
  MASTER: '#9b59b6',
  DIAMOND: '#3498db',
  EMERALD: '#00d084',
  PLATINUM: '#b8c4cc',
  GOLD: '#c8aa6e',
  SILVER: '#a09b8c',
  BRONZE: '#cd7f32',
  IRON: '#7e7e7e',
  UNRANKED: '#5c5b57',
}

const RANK_NAMES: Record<string, string> = {
  CHALLENGER: 'Challenger',
  GRANDMASTER: 'Grandmaster',
  MASTER: 'Master',
  DIAMOND: 'Diamond',
  EMERALD: 'Emerald',
  PLATINUM: 'Platinum',
  GOLD: 'Gold',
  SILVER: 'Silver',
  BRONZE: 'Bronze',
  IRON: 'Iron',
}

const PREMADE_COLORS = ['#e8a424', '#4a9eff', '#5bbd72', '#e74c3c', '#c084fc']

/** Card background color for premade groups (semi-transparent) */
const PREMADE_BG_COLORS = [
  'rgba(232, 164, 36, 0.15)',
  'rgba(74, 158, 255, 0.15)',
  'rgba(91, 189, 114, 0.15)',
  'rgba(231, 76, 60, 0.15)',
  'rgba(192, 132, 252, 0.15)',
]

/**
 * Timeout protection
 *
 * Right as the client enters InProgress, LCU may be bogged down by the game-launch process, and SGP is an external request;
 * either can take a long time to return. fetch has no built-in timeout, and `.catch()` only catches rejections,
 * not Promises that never settle. Once a request hangs, Promise.all never resolves,
 * `setLoading(false)` never runs, and the UI stays stuck on the loading spinner forever.
 */
/** Timeout for a single local LCU request (gameflow / current summoner) */
const LCU_TIMEOUT_MS = 10_000
/** Timeout for one player's summoner / ranked / match history queries; on timeout the player falls back to placeholder data */
const PLAYER_TIMEOUT_MS = 15_000
/** Overall fallback timeout for the whole ten-player analysis */
const ANALYSIS_TIMEOUT_MS = 45_000

// ==================== Component ====================

export interface GameAnalysisModalProps {
  open: boolean
  onClose: () => void
  /** For debugging: pass mock data to render directly and skip LCU requests */
  mockData?: {
    blueTeam: PlayerAnalysis[]
    redTeam: PlayerAnalysis[]
    gameInfo: GameInfo
  }
}

export function GameAnalysisModal({ open, onClose, mockData }: GameAnalysisModalProps) {
  const { t } = useI18n()
  const [blueTeam, setBlueTeam] = useState<PlayerAnalysis[]>([])
  const [redTeam, setRedTeam] = useState<PlayerAnalysis[]>([])
  const [gameInfo, setGameInfo] = useState<GameInfo | null>(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const [premadeGroups, setPremadeGroups] = useState<Map<string, string>>(new Map())
  const loadTokenRef = useRef(0)

  const loadAnalysis = useCallback(async () => {
    const loadToken = ++loadTokenRef.current
    setLoading(true)
    setError('')
    setBlueTeam([])
    setRedTeam([])
    setGameInfo(null)
    setPremadeGroups(new Map())

    // Mock mode: use the provided mock data directly
    if (mockData) {
      if (loadToken !== loadTokenRef.current) return
      setBlueTeam(sortTeamByPosition(mockData.blueTeam))
      setRedTeam(sortTeamByPosition(mockData.redTeam))
      setGameInfo(mockData.gameInfo)
      setLoading(false)
      return
    }

    try {
      const session = await withTimeout(lcu.getGameflowSession(), LCU_TIMEOUT_MS, 'getGameflowSession')
      if (loadToken !== loadTokenRef.current) return
      const teamOne = session.gameData.teamOne ?? []
      const teamTwo = session.gameData.teamTwo ?? []
      const selections = session.gameData.playerChampionSelections ?? []

      // playerChampionSelections is the authoritative source of puuids and always contains all 10 players
      // Indexes 0-4 = teamOne (blue side), 5-9 = teamTwo (red side)
      // Anonymous mode players disappear from teamOne/teamTwo but remain in selections
      const teamSize = Math.ceil(selections.length / 2) || 5
      const selTeamOne = selections.slice(0, teamSize)
      const selTeamTwo = selections.slice(teamSize)

      // puuid → teamParticipantId map (only non-anonymous players are recorded in team)
      const puuidToTeamPlayer = new Map<string, GameflowTeamPlayer>()
      for (const p of [...teamOne, ...teamTwo]) {
        puuidToTeamPlayer.set(p.puuid, p)
      }

      // Determine the local player's team: match in team first, otherwise use the selections index
      const localPuuid = (await withTimeout(lcu.getSummonerInfo(), LCU_TIMEOUT_MS, 'getSummonerInfo')).puuid
      if (loadToken !== loadTokenRef.current) return
      const isInTeamOne = teamOne.some(p => p.puuid === localPuuid)
        || selTeamOne.some(s => s.puuid === localPuuid)

      setGameInfo({
        queueName: session.gameData.queue.name,
        gameMode: session.gameData.queue.gameMode,
        mapName: session.map.name,
        isBlueTeam: isInTeamOne,
        queueId: session.gameData.queue.id,
      })

      // Premade groups: aggregate by teamParticipantId (non-anonymous players only)
      const groupIdMap = new Map<string, string>()
      const participantGroups = new Map<number, string[]>()
      for (const p of [...teamOne, ...teamTwo]) {
        const tid = p.teamParticipantId
        if (tid && tid > 0) {
          if (!participantGroups.has(tid)) participantGroups.set(tid, [])
          participantGroups.get(tid)!.push(p.puuid)
        }
      }
      let colorIdx = 0
      participantGroups.forEach((puuids, tid) => {
        if (puuids.length >= 2) {
          const color = PREMADE_COLORS[colorIdx % PREMADE_COLORS.length]
          colorIdx++
          const groupLabel = String.fromCharCode(65 + ((colorIdx - 1) % 26)) // A, B, C...
          for (const puuid of puuids) {
            groupIdMap.set(puuid, groupLabel)
          }
        }
      })
      setPremadeGroups(new Map(groupIdMap))

      // Get the queue tag for match history filtering
      const queueId = session.gameData.queue.id
      const tag = queueIdToTag(queueId)

      // Resolved player info
      interface ResolvedPlayer {
        puuid: string
        championId: number
        teamParticipantId: number
        isBroadcaster: boolean
      }

      // Build ResolvedPlayer from selections; anonymous mode is determined by whether the puuid is in team
      const resolveSelections = (sels: PlayerChampionSelection[]): ResolvedPlayer[] =>
        sels.map(s => ({
          puuid: s.puuid,
          championId: s.championId,
          teamParticipantId: puuidToTeamPlayer.get(s.puuid)?.teamParticipantId ?? 0,
          isBroadcaster: !puuidToTeamPlayer.has(s.puuid),
        }))

      const resolvedTeamOne = resolveSelections(selTeamOne)
      const resolvedTeamTwo = resolveSelections(selTeamTwo)

      // Query all player data in parallel
      const analyzeTeam = async (players: ResolvedPlayer[]): Promise<PlayerAnalysis[]> => {
        return Promise.all(players.map(async (p) => {
          const isBroadcaster = p.isBroadcaster

          // Default placeholder
          const placeholder: PlayerAnalysis = {
            puuid: p.puuid,
            summonerId: 0,
            summonerName: isBroadcaster ? t('common.unknown') : '',
            championId: p.championId,
            teamParticipantId: p.teamParticipantId,
            selectedPosition: '',
            winRate: null,
            wins: 0,
            total: 0,
            kdaNum: 0,
            avgK: 0,
            avgD: 0,
            avgA: 0,
            rankText: t('gameAnalysis.unranked'),
            rankColor: RANK_COLORS.UNRANKED,
            rating: '',
            premadeGroup: groupIdMap.get(p.puuid) ?? null,
            recentGames: [],
            isBroadcaster,
          }

          // Anonymous mode: selections still provides the real PUUID, so backfill the Riot ID from the Summoner endpoint.
          // Non-anonymous mode uses the same path, avoiding a missing title when gameflow's name field is empty.
          try {
            // A timeout on any one request affects only this player, who falls back to placeholder data without holding up the other nine
            const [summoner, ranked, sgpResp] = await Promise.all([
              withTimeout(lcu.getSummonerByPuuid(p.puuid), PLAYER_TIMEOUT_MS, `getSummonerByPuuid(${p.puuid})`).catch(() => null),
              withTimeout(lcu.getRankedStats(p.puuid), PLAYER_TIMEOUT_MS, `getRankedStats(${p.puuid})`).catch(() => null),
              withTimeout(lcu.getSgpMatchHistory(p.puuid, {
                startIndex: 0,
                count: store.get('gameAnalysisFetchCount') || 50,
                tag: tag || undefined,
              }), PLAYER_TIMEOUT_MS, `getSgpMatchHistory(${p.puuid})`).catch(() => null),
            ])

            const summonerName = summoner?.gameName
              ? `${summoner.gameName} #${summoner.tagLine}`
              : t('common.unknown')

            // Parse ranked (take the highest tier)
            let rankText = t('gameAnalysis.unranked')
            let rankColor = RANK_COLORS.UNRANKED
            const TIER_ORDER = ['IRON', 'BRONZE', 'SILVER', 'GOLD', 'PLATINUM', 'EMERALD', 'DIAMOND', 'MASTER', 'GRANDMASTER', 'CHALLENGER']
            const DIV_ORDER: Record<string, number> = { IV: 1, III: 2, II: 3, I: 4 }
            if (ranked && typeof ranked === 'object') {
              const r = ranked as Record<string, unknown>
              const queues = r.queueMap as Record<string, Record<string, unknown>> | undefined
              if (queues) {
                type QueueKey = 'RANKED_SOLO_5x5' | 'RANKED_FLEX_SR'
                const candidates: { key: QueueKey; label: string; tier: string; division: string; leaguePoints: number | null }[] = []
                // One row must fit tier + LP + queue + rating, so use short queue names
                for (const [key, label] of [['RANKED_SOLO_5x5', t('rank.queueShort.RANKED_SOLO_5x5')], ['RANKED_FLEX_SR', t('rank.queueShort.RANKED_FLEX_SR')]] as [QueueKey, string][]) {
                  const q = queues[key]
                  if (!q) continue
                  const tier = (q.tier as string) ?? ''
                  const division = (q.division as string) ?? ''
                  const leaguePoints = typeof q.leaguePoints === 'number' ? q.leaguePoints : null
                  if (tier && tier !== 'UNRANKED') {
                    candidates.push({ key, label, tier, division, leaguePoints })
                  }
                }
                if (candidates.length > 0) {
                  // Pick the highest tier; when tier and division are equal, keep Solo/Duo first and do not compare LP
                  candidates.sort((a, b) => {
                    const ta = TIER_ORDER.indexOf(a.tier)
                    const tb = TIER_ORDER.indexOf(b.tier)
                    if (ta !== tb) return tb - ta
                    return (DIV_ORDER[b.division] ?? 0) - (DIV_ORDER[a.division] ?? 0)
                  })
                  const best = candidates[0]
                  rankText = t(`rank.${best.tier}` as Parameters<typeof t>[0])
                    + (best.division && best.division !== 'NA' ? ` ${best.division}` : '')
                    + (best.leaguePoints != null ? ` ${t('rank.leaguePoints', { lp: best.leaguePoints })}` : '')
                    + ` ${best.label}`
                  rankColor = RANK_COLORS[best.tier] ?? RANK_COLORS.UNRANKED
                }
              }
            }

            // Parse match history
            if (!sgpResp || !sgpResp.games?.length) {
              return { ...placeholder, summonerName, rankText, rankColor, rating: '' }
            }

            const games = filterSonaStrengthGamesByQueue(sgpResp.games, queueId)
            let total = 0, wins = 0, totalK = 0, totalD = 0, totalA = 0
            const recentGames: RecentGame[] = []
            for (const game of games) {
              const participant = game.json.participants.find(pt => pt.puuid === p.puuid)
              if (!participant) continue
              if (shouldSkipSonaStrengthGame(game, p.puuid)) continue
              total++
              if (participant.win) wins++
              totalK += participant.kills
              totalD += participant.deaths
              totalA += participant.assists
              if (recentGames.length < 5) {
                recentGames.push({
                  championId: participant.championId,
                  win: participant.win,
                  kills: participant.kills,
                  deaths: participant.deaths,
                  assists: participant.assists,
                })
              }
            }

            if (total === 0) {
              return { ...placeholder, summonerName, rankText, rankColor, rating: '' }
            }
            const winRate = total > 0 ? (wins / total) * 100 : 0
            const kdaNum = totalD === 0 ? totalK + totalA : (totalK + totalA) / totalD

            return {
              ...placeholder,
              summonerName,
              winRate,
              wins,
              total,
              kdaNum,
              avgK: total > 0 ? totalK / total : 0,
              avgD: total > 0 ? totalD / total : 0,
              avgA: total > 0 ? totalA / total : 0,
              rankText,
              rankColor,
              rating: getRating(winRate, kdaNum),
              recentGames,
            }
          } catch {
            return { ...placeholder, summonerName: t('common.unknown') }
          }
        }))
      }

      // Overall fallback: even if all the per-item timeouts fail, the UI never stays stuck on the loading spinner
      const [one, two] = await withTimeout(
        Promise.all([analyzeTeam(resolvedTeamOne), analyzeTeam(resolvedTeamTwo)]),
        ANALYSIS_TIMEOUT_MS,
        'analyzeTeams',
      )
      if (loadToken !== loadTokenRef.current) return

      setBlueTeam(sortTeamByPosition(isInTeamOne ? one : two))
      setRedTeam(sortTeamByPosition(isInTeamOne ? two : one))
    } catch (err) {
      if (loadToken !== loadTokenRef.current) return
      const isTimeout = err instanceof Error && err.message.startsWith('[Timeout]')
      setError(isTimeout ? t('gameAnalysis.timeout') : t('gameAnalysis.empty'))
      console.error('[GameAnalysis] Failed to load:', err)
    } finally {
      if (loadToken === loadTokenRef.current) setLoading(false)
    }
  }, [mockData, t])

  // Load when opened
  useEffect(() => {
    if (open) void loadAnalysis()
    return () => {
      loadTokenRef.current += 1
    }
  }, [open, loadAnalysis])

  // Compute team average win rate
  const avgWinRate = (team: PlayerAnalysis[]) => {
    const valid = team.filter(p => p.winRate != null)
    if (valid.length === 0) return null
    return Math.round(valid.reduce((sum, p) => sum + p.winRate!, 0) / valid.length)
  }

  const blueAvg = avgWinRate(blueTeam)
  const redAvg = avgWinRate(redTeam)

  return (
    <Modal open={open} onClose={onClose} width={1160} height={645} closable>
      <div className="sga-container">
        {/* Header */}
        <div className="sga-header">
          <div className="sga-header-left">
            <span className="sga-header-icon">❖</span>
            <span className="sga-header-title">{t('gameAnalysis.title')}<span className="sga-header-subtitle">({t('gameAnalysis.recentCount', { count: store.get('gameAnalysisFetchCount') || 50 })})</span></span>
          </div>
          {gameInfo && (
            <span className="sga-header-info">
              {gameInfo.mapName} · {gameInfo.queueName}
            </span>
          )}
        </div>

        {/* Body */}
        <div className="sga-body">
          {loading && (
            <div className="sga-loading">
              <div className="sga-loading-spinner" />
              <span>{t('gameAnalysis.loading')}</span>
            </div>
          )}
          {error && (
            <div className="sga-error">
              <span>{error}</span>
              <button type="button" className="sga-retry" onClick={() => void loadAnalysis()}>
                {t('gameAnalysis.retry')}
              </button>
            </div>
          )}
          {!loading && !error && (blueTeam.length > 0 || redTeam.length > 0) && (
            <div className="sga-teams">
              {/* Blue side */}
              <div className="sga-team">
                <div className="sga-team-header sga-team-header--blue">
                  <span className="sga-team-name">{t('gameAnalysis.blueTeam')}</span>
                  {blueAvg != null && (
                    <span className="sga-team-avg">
                      {t('gameAnalysis.avgWinRate')} <span className={`sga-team-avg-num ${blueAvg > 50 ? 'sga-avg-green' : 'sga-avg-red'}`}>{blueAvg}%</span>
                    </span>
                  )}
                </div>
                <div className="sga-team-players">
                  {blueTeam.map((p, i) => (
                    <PlayerRow key={p.puuid || i} player={p} isRed={false} queueId={gameInfo?.queueId} />
                  ))}
                </div>
              </div>

              {/* Red side */}
              <div className="sga-team">
                <div className="sga-team-header sga-team-header--red">
                  <span className="sga-team-name">{t('gameAnalysis.redTeam')}</span>
                  {redAvg != null && (
                    <span className="sga-team-avg">
                      {t('gameAnalysis.avgWinRate')} <span className={`sga-team-avg-num ${redAvg > 50 ? 'sga-avg-green' : 'sga-avg-red'}`}>{redAvg}%</span>
                    </span>
                  )}
                </div>
                <div className="sga-team-players">
                  {redTeam.map((p, i) => (
                    <PlayerRow key={p.puuid || i} player={p} isRed queueId={gameInfo?.queueId} />
                  ))}
                </div>
              </div>
            </div>
          )}
          {!loading && !error && blueTeam.length === 0 && redTeam.length === 0 && (
            <div className="sga-empty">{t('gameAnalysis.empty')}</div>
          )}
        </div>


      </div>
    </Modal>
  )
}

// ==================== Player row component ====================

function renderKdaValue(val: number, isMax: boolean) {
  const text = String(val)
  return isMax ? <span style={{ color: '#ff4444' }}>{text}</span> : text
}

function PlayerRow({ player, isRed, queueId }: { player: PlayerAnalysis; isRed: boolean; queueId?: number }) {
  const { t } = useI18n()
  const winRate = player.winRate
  // Win rate color
  const winColor = winRate != null
    ? (winRate >= 70 ? '#e8a424' : winRate >= 50 ? '#5bbd72' : winRate >= 30 ? '#e84057' : '#9b59b6')
    : '#5c5b57'
  const barColor = winRate != null
    ? (winRate >= 70 ? '#e8a424' : winRate >= 50 ? '#5bbd72' : winRate >= 30 ? '#e84057' : '#9b59b6')
    : '#3c2e16'
  const kdaStr = player.kdaNum >= 99 ? 'Perfect' : player.kdaNum.toFixed(1)
  const kdaColor = player.kdaNum >= 3 ? '#5bbd72' : '#e74c3c'

  // Premade badge
  const premadeGroup = player.premadeGroup
  const premadeIdx = premadeGroup ? premadeGroup.charCodeAt(0) - 65 : -1
  const premadeColor = premadeIdx >= 0 ? (PREMADE_COLORS[premadeIdx] ?? '#c8aa6e') : undefined
  const premadeBg = premadeIdx >= 0 ? (PREMADE_BG_COLORS[premadeIdx] ?? undefined) : undefined

  const handleClick = () => {
    if (!player.puuid) return
    showMatchHistoryModal(player.puuid, player.summonerName || '???', queueId)
  }

  return (
    <div
      className={`sga-player-wrapper ${isRed ? 'sga-player-wrapper--red' : ''} ${player.isBroadcaster ? 'sga-player-wrapper--broadcaster' : ''}`}
      style={{
        ...(premadeBg ? { background: premadeBg } : {}),
      }}
      onClick={handleClick}
    >
      <div
        className={`sga-player ${isRed ? 'sga-player--red' : 'sga-player--blue'}`}
      >
        {/* Champion avatar */}
        <div className="sga-player-champ">
          {player.championId > 0 ? (
            <img className="sga-player-champ-img" src={getChampIcon(player.championId)} alt="" />
          ) : (
            <div className="sga-player-champ-placeholder" />
          )}
        </div>

        {/* Player info */}
        <div className="sga-player-info">
          <div className="sga-player-name-row">
            <span className="sga-player-name">{player.summonerName || '???'}</span>
            {player.isBroadcaster && (
              <span className="sga-broadcaster-badge">{t('gameAnalysis.broadcaster')}</span>
            )}
            {premadeGroup && (
              <span className="sga-premade-badge" style={{ background: premadeColor }}>
                {t('gameAnalysis.premadeTeam', { group: premadeGroup })}
              </span>
            )}
          </div>
          <span className="sga-player-rank" style={{ color: player.rankColor || '#5c5b57' }}>
            {isRed && player.rating ? <span className="sga-player-rating">{player.rating} · </span> : null}
            {player.rankText || t('gameAnalysis.unranked')}
            {!isRed && player.rating ? <span className="sga-player-rating"> · {player.rating}</span> : null}
          </span>
        </div>

        {/* Win rate */}
        <div className="sga-player-winrate">
          {winRate != null ? (
            <>
              <div className="sga-winrate-text">
                <span style={{ color: winColor, fontWeight: 'bold' }}>{winRate.toFixed(0)}%</span>
                <span className="sga-winrate-wl">
                <span className="sga-wl-win">{t('gameAnalysis.winLoss', { wins: player.wins, losses: player.total - player.wins })}</span>
              </span>
              </div>
              <div className="sga-winrate-bar">
                <div className="sga-winrate-bar-fill" style={{ width: `${winRate}%`, background: barColor }} />
              </div>
            </>
          ) : (
            <span className="sga-no-data">{t('gameAnalysis.noData')}</span>
          )}
        </div>

        {/* KDA */}
        <div className="sga-player-kda">
          {winRate != null ? (
            <>
              <span style={{ color: kdaColor, fontWeight: 'bold' }}>{kdaStr}</span>
              <span className="sga-kda-label"> KDA</span>
            </>
          ) : (
            <span className="sga-no-data">—</span>
          )}
        </div>
      </div>

      {/* Recent matches */}
      {player.recentGames.length > 0 ? (
        <div className="sga-recent">
          {player.recentGames.map((g, i) => (
            <div key={i} className={`sga-recent-game ${g.win ? 'sga-recent-win' : 'sga-recent-loss'}`}>
              <img className="sga-recent-champ" src={getChampIcon(g.championId)} alt="" />
              <span className="sga-recent-kda">
                {renderKdaValue(g.kills, g.kills >= g.deaths && g.kills >= g.assists)}
                <span className="sga-kda-slash">/</span>
                {renderKdaValue(g.deaths, g.deaths >= g.kills && g.deaths >= g.assists)}
                <span className="sga-kda-slash">/</span>
                {renderKdaValue(g.assists, g.assists >= g.kills && g.assists >= g.deaths)}
              </span>
            </div>
          ))}
        </div>
      ) : null}
    </div>
  )
}

// ==================== Standalone match history modal rendering ====================

let matchModalRoot: Root | null = null
let matchModalContainer: HTMLDivElement | null = null

function showMatchHistoryModal(puuid: string, playerName: string, queueId?: number) {
  if (!matchModalContainer) {
    matchModalContainer = document.createElement('div')
    matchModalContainer.id = 'sona-game-analysis-match-modal-root'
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
