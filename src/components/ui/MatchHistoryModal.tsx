import { useState, useEffect, useRef, useCallback, type MouseEvent as ReactMouseEvent } from 'react'
import { Modal } from '@/components/ui/Modal'
import { MatchDetailModal } from '@/components/ui/MatchDetailModal'
import { lcu, queueIdToTag } from '@/lib/lcu'
import { getChampIcon, getItemIcon, getSpellIcon, getPerkIcon, getPerkStyleIcon, getQueueName, getMapName, getPlayableQueues } from '@/lib/assets'
import { translate, useI18n } from '@/i18n'
import type { SgpGameSummaryLol, SgpParticipantLol } from '@/types/sgp'
import '@/styles/MatchHistoryModal.css'

// ==================== Data parsing ====================

function formatK(value: number): string {
  return value >= 1000 ? `${(value / 1000).toFixed(1)}k` : String(value)
}

/** Format a UTC timestamp into a friendly local format: Today/Yesterday/Day before yesterday HH:MM, otherwise the date */
function formatDate(timestamp: number): string {
  const date = new Date(timestamp)
  const now = new Date()

  // Local midnight for comparing day differences
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate())
  const target = new Date(date.getFullYear(), date.getMonth(), date.getDate())
  const diffDays = Math.round((today.getTime() - target.getTime()) / (1000 * 60 * 60 * 24))

  const time = date.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit', hour12: false })

  if (diffDays === 0) return `${translate('common.today')} ${time}`
  if (diffDays === 1) return `${translate('common.yesterday')} ${time}`
  if (diffDays === 2) return `${translate('common.dayBeforeYesterday')} ${time}`
  return date.toLocaleDateString(undefined, { month: '2-digit', day: '2-digit' }) + ' ' + time
}

interface MatchRowData {
  gameId: number
  queueId: number
  win: boolean
  championId: number
  level: number
  kills: number
  deaths: number
  assists: number
  cs: number
  gold: number
  damage: number
  queueName: string
  mapName: string
  spell1Id: number
  spell2Id: number
  perk0: number
  perkSubStyle: number
  items: number[]
  gameCreation: number
}

/** Parse a match row for the given player from SGP match data */
function parseSgpMatch(game: SgpGameSummaryLol, puuid: string): MatchRowData | null {
  const json = game.json
  const participant = json.participants.find((p: SgpParticipantLol) => p.puuid === puuid)
  if (!participant) return null

  // The mapId=12 map has multiple skin variants, distinguished via gameModeMutators
  let mapName = getMapName(json.mapId)
  if (json.mapId === 12) {
    const mutator = json.gameModeMutators?.[0]
    if (mutator === 'mapskin_ha_bilgewater') mapName = 'Butcher\'s Bridge'
    else if (mutator === 'mapskin_map12_bloom') mapName = 'Lotus Bridge'
    else mapName = 'Howling Abyss'
  }

  // SGP rune structure: perks.styles[0] = primary tree, styles[1] = secondary tree
  const primaryStyle = participant.perks?.styles?.[0]
  const subStyle = participant.perks?.styles?.[1]
  const perk0 = primaryStyle?.selections?.[0]?.perk ?? 0
  const perkSubStyle = subStyle?.style ?? 0

  return {
    gameId: json.gameId,
    queueId: json.queueId,
    win: participant.win,
    championId: participant.championId,
    level: participant.champLevel,
    kills: participant.kills,
    deaths: participant.deaths,
    assists: participant.assists,
    cs: participant.totalMinionsKilled + participant.neutralMinionsKilled,
    gold: participant.goldEarned,
    damage: participant.totalDamageDealtToChampions,
    queueName: getQueueName(json.queueId),
    mapName,
    spell1Id: participant.spell1Id,
    spell2Id: participant.spell2Id,
    perk0,
    perkSubStyle,
    items: [participant.item0, participant.item1, participant.item2, participant.item3, participant.item4, participant.item5, participant.item6],
    gameCreation: json.gameCreation,
  }
}

// ==================== Component ====================

function MatchRow({ match, onOpenDetail }: { match: MatchRowData; onOpenDetail: (gameId: number) => void }) {
  const statusClass = match.win ? 'smh-win' : 'smh-loss'
  const statusText = match.win ? translate('common.win') : translate('common.loss')
  const [copied, setCopied] = useState(false)

  const handleCopyGameId = (e: ReactMouseEvent) => {
    e.stopPropagation()
    navigator.clipboard.writeText(String(match.gameId)).then(() => {
      setCopied(true)
      setTimeout(() => setCopied(false), 1500)
    })
  }

  return (
    <div
      className={`smh-row ${statusClass}`}
      role="button"
      tabIndex={0}
      onClick={() => onOpenDetail(match.gameId)}
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault()
          onOpenDetail(match.gameId)
        }
      }}
      title={translate('matchHistory.clickDetail')}
    >
      <div className="smh-row-left">
        <div className="smh-champion">
          <div className="smh-champion-mask">
            <img className="smh-champion-icon" src={getChampIcon(match.championId)} alt="" />
          </div>
          <span className="smh-champion-level">{match.level}</span>
        </div>
        <div className="smh-row-info">
          <span className={`smh-status ${statusClass}`}>{statusText}</span>
          <span className="smh-gamemode">{match.queueName}</span>
          <div className="smh-spells">
            <img className="smh-spell" src={getSpellIcon(match.spell1Id)} alt="" />
            <img className="smh-spell" src={getSpellIcon(match.spell2Id)} alt="" />
            {match.perk0 > 0 && getPerkIcon(match.perk0) && (
              <>
                <img className="smh-perk smh-perk-primary" src={getPerkIcon(match.perk0)} alt="" />
                {match.perkSubStyle > 0 && getPerkStyleIcon(match.perkSubStyle) && (
                  <img className="smh-perk smh-perk-sub" src={getPerkStyleIcon(match.perkSubStyle)} alt="" />
                )}
              </>
            )}
          </div>
        </div>
      </div>

      <div className="smh-row-center">
        <div className="smh-items">
          {match.items.map((id, idx) => (
            <div key={idx} className="smh-item-slot">
              {id > 0 && <img className="smh-item-icon" src={getItemIcon(id)} alt="" />}
            </div>
          ))}
        </div>
        <div className="smh-stats-line">
          <span className="smh-kda">
            <span className="smh-sprite-icon" style={{ WebkitMaskImage: 'url(/fe/lol-match-history/icons.png)', WebkitMaskPositionY: '0%', width: '22px', height: '22px' }} />
            <span className={`smh-kda-num${match.kills >= match.deaths && match.kills >= match.assists ? ' smh-kda-highlight' : ''}`}>{match.kills}</span>
            {' / '}
            <span className={`smh-kda-num${match.deaths > match.kills && match.deaths > match.assists ? ' smh-kda-highlight' : ''}`}>{match.deaths}</span>
            {' / '}
            <span className={`smh-kda-num${match.assists > match.kills && match.assists > match.deaths ? ' smh-kda-highlight' : ''}`}>{match.assists}</span>
          </span>
          <span className="smh-cs">
            <span className="smh-stat-icon" style={{ WebkitMaskImage: 'url(/fe/lol-match-history/icon_minions.png)' }} />
            {match.cs}
          </span>
          <span className="smh-gold">
            <span className="smh-stat-icon" style={{ WebkitMaskImage: 'url(/fe/lol-match-history/icon_gold.png)' }} />
            {formatK(match.gold)}
          </span>
          <span className="smh-damage">
            🗡️ {formatK(match.damage)}
          </span>
        </div>
      </div>

      <div className="smh-row-right">
        <span className="smh-mapname">{match.mapName}</span>
        <span className="smh-date">{formatDate(match.gameCreation)}</span>
        <span className="smh-gameid" onClick={handleCopyGameId}>
          ID:{match.gameId}
          <span className={`smh-copy-icon ${copied ? 'smh-copied' : ''}`} style={{ WebkitMaskImage: 'url(/fe/lol-static-assets/images/game-id-clipboard-copy.svg)' }} />
        </span>
      </div>
    </div>
  )
}

export interface MatchHistoryModalProps {
  open: boolean
  onClose: () => void
  puuid: string
  playerName: string
  /** Optional: default queue ID to filter by; when omitted, query all modes */
  queueId?: number
}

/**
 * Match history modal
 *
 * Queries match history via the SGP API, supporting server-side filtering by queue mode through the tag parameter.
 * Switching modes in the dropdown re-requests SGP rather than filtering client-side.
 */
export function MatchHistoryModal({ open, onClose, puuid, playerName, queueId: defaultQueueId }: MatchHistoryModalProps) {
  const { t } = useI18n()
  const [resolvedPlayerName, setResolvedPlayerName] = useState(playerName)
  const [matches, setMatches] = useState<MatchRowData[]>([])
  const [loading, setLoading] = useState(false)
  const [loadingMore, setLoadingMore] = useState(false)
  const [error, setError] = useState('')
  const [hasMore, setHasMore] = useState(true)
  const [filterQueueId, setFilterQueueId] = useState<number>(defaultQueueId ?? 0)
  const [filterOpen, setFilterOpen] = useState(false)
  const [detailGameId, setDetailGameId] = useState<number | null>(null)
  const loadedKey = useRef('')
  const listRef = useRef<HTMLDivElement>(null)
  const filterRef = useRef<HTMLDivElement>(null)
  const nextStartIndex = useRef(0)
  const cleanupScroll = useRef<(() => void) | null>(null)
  const INITIAL_FETCH = 20
  const MORE_FETCH = 20

  // Callers may only have a PUUID restored from an anonymous session, passing an empty string or just "#" as the name.
  // The modal adds its own fallback so every entry point can backfill the Riot ID from the real PUUID.
  useEffect(() => {
    const providedName = playerName.trim()
    const hasUsableProvidedName = Boolean(providedName.replace(/#/g, '').trim())
    setResolvedPlayerName(hasUsableProvidedName ? providedName : t('common.unknown'))

    if (!open || !puuid || hasUsableProvidedName) return

    let cancelled = false
    void lcu.getSummonerByPuuid(puuid)
      .then((summoner) => {
        if (cancelled) return
        const riotId = summoner.gameName
          ? `${summoner.gameName}${summoner.tagLine ? `#${summoner.tagLine}` : ''}`
          : summoner.displayName
        if (riotId) setResolvedPlayerName(riotId)
      })
      .catch(() => {
        // Match history lookup does not depend on the name; keep "Unknown" if backfill fails, without affecting the main flow.
      })

    return () => {
      cancelled = true
    }
  }, [open, playerName, puuid, t])

  // Playable queues cache
  const [queueOptions, setQueueOptions] = useState<{ id: number; name: string }[]>([])
  useEffect(() => {
    const all = getPlayableQueues()
    setQueueOptions(all)
  }, [])

  // Close the dropdown on outside click
  useEffect(() => {
    const handler = (e: MouseEvent) => {
      if (filterRef.current && !filterRef.current.contains(e.target as Node)) setFilterOpen(false)
    }
    document.addEventListener('mousedown', handler)
    return () => document.removeEventListener('mousedown', handler)
  }, [])

  // Initial match history fetch (SGP server-side filtering)
  const loadMatches = useCallback(async (queueId: number) => {
    setLoading(true)
    setError('')
    setMatches([])
    setHasMore(true)
    nextStartIndex.current = 0

    try {
      const tag = queueIdToTag(queueId)
      const resp = await lcu.getSgpMatchHistory(puuid, {
        startIndex: 0,
        count: INITIAL_FETCH,
        tag: tag || undefined,
      })
      const games = resp.games ?? []
      const parsed = games
        .map((g) => parseSgpMatch(g, puuid))
        .filter((m): m is MatchRowData => m !== null)
      setMatches(parsed)
      nextStartIndex.current = INITIAL_FETCH
      // Fewer results than requested means there are no more
      if (games.length < INITIAL_FETCH) setHasMore(false)
    } catch {
      setError(t('matchHistory.error', { error: '' }).trim())
    } finally {
      setLoading(false)
    }
  }, [puuid, t])

  // Load more
  const loadMore = useCallback(async () => {
    if (loadingMore || !hasMore) return
    setLoadingMore(true)

    try {
      const tag = queueIdToTag(filterQueueId)
      const resp = await lcu.getSgpMatchHistory(puuid, {
        startIndex: nextStartIndex.current,
        count: MORE_FETCH,
        tag: tag || undefined,
      })
      const games = resp.games ?? []
      const parsed = games
        .map((g) => parseSgpMatch(g, puuid))
        .filter((m): m is MatchRowData => m !== null)
      setMatches((prev) => [...prev, ...parsed])
      nextStartIndex.current += games.length
      if (games.length < MORE_FETCH) setHasMore(false)
    } catch {
      // Fail silently on load more; already displayed data is unaffected
    } finally {
      setLoadingMore(false)
    }
  }, [puuid, filterQueueId, loadingMore, hasMore])

  // Stabilize the callback with a ref so changes to loadMore do not repeatedly rebind the scroll listener
  const loadMoreRef = useRef(loadMore)
  loadMoreRef.current = loadMore

  // Trigger load more when scrolled to the bottom
  useEffect(() => {
    if (!open) return
    // Wait for the Modal DOM to render before binding
    const raf = requestAnimationFrame(() => {
      const el = listRef.current
      if (!el) return
      const handleScroll = () => {
        const { scrollTop, scrollHeight, clientHeight } = el
        if (scrollHeight - scrollTop - clientHeight < 60) {
          loadMoreRef.current()
        }
      }
      el.addEventListener('scroll', handleScroll, { passive: true })
      // Store the cleanup function in the closure
      cleanupScroll.current = () => el.removeEventListener('scroll', handleScroll)
    })

    return () => {
      cancelAnimationFrame(raf)
      cleanupScroll.current?.()
      cleanupScroll.current = null
    }
  }, [open])

  // Initial load / reload when puuid or defaultQueueId changes
  useEffect(() => {
    if (!open || !puuid) return
    const key = `${puuid}-${defaultQueueId ?? 0}`
    if (key === loadedKey.current) return
    loadedKey.current = key
    setFilterQueueId(defaultQueueId ?? 0)
    loadMatches(defaultQueueId ?? 0)
  }, [open, puuid, defaultQueueId, loadMatches])

  // Dropdown mode switch → re-request SGP
  const handleFilterChange = (queueId: number) => {
    setFilterQueueId(queueId)
    setFilterOpen(false)
    loadedKey.current = `${puuid}-${queueId}`
    loadMatches(queueId)
  }

  useEffect(() => {
    if (!open) loadedKey.current = ''
  }, [open])

  const currentFilterLabel = filterQueueId > 0
    ? (queueOptions.find(q => q.id === filterQueueId)?.name ?? getQueueName(filterQueueId))
    : t('matchHistory.filter.all')

  return (
    <Modal open={open} onClose={onClose} width={860} height={620}>
      <div className="smh-container">
        <div className="smh-header">
          <span className="smh-title">{t('matchHistory.title', { playerName: resolvedPlayerName })}</span>
          <div className="smh-filter" ref={filterRef}>
            <button
              className={`smh-filter-trigger${filterOpen ? ' smh-filter-trigger--open' : ''}`}
              onClick={() => setFilterOpen(!filterOpen)}
              type="button"
            >
              <span>{currentFilterLabel}</span>
              <svg className={`smh-filter-arrow${filterOpen ? ' smh-filter-arrow--open' : ''}`} width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                <polyline points="6 9 12 15 18 9" />
              </svg>
            </button>
            {filterOpen && (
              <div className="smh-filter-dropdown">
                <button
                  className={`smh-filter-option${filterQueueId === 0 ? ' smh-filter-option--active' : ''}`}
                  onClick={() => handleFilterChange(0)}
                  type="button"
                >
                  {t('matchHistory.filter.all')}
                </button>
                {queueOptions.map((q) => (
                  <button
                    key={q.id}
                    className={`smh-filter-option${filterQueueId === q.id ? ' smh-filter-option--active' : ''}`}
                    onClick={() => handleFilterChange(q.id)}
                    type="button"
                  >
                    {q.name}
                  </button>
                ))}
              </div>
            )}
          </div>
        </div>
        <div className="smh-list" ref={listRef}>
          {loading && <div className="smh-empty">{t('matchHistory.loading')}</div>}
          {error && <div className="smh-empty smh-error">{error}</div>}
          {!loading && !error && matches.length === 0 && (
            <div className="smh-empty">{t('matchHistory.empty')}</div>
          )}
          {matches.map((m) => (
            <MatchRow key={m.gameId} match={m} onOpenDetail={setDetailGameId} />
          ))}
          {loadingMore && <div className="smh-empty">{t('matchHistory.loadingMore')}</div>}
          {!loading && !error && matches.length > 0 && (
            <div className="smh-empty smh-no-more">
              {hasMore ? t('matchHistory.loadMore') : t('matchHistory.noMore', { count: matches.length })}
            </div>
          )}
        </div>
        <MatchDetailModal
          open={detailGameId != null}
          onClose={() => setDetailGameId(null)}
          gameId={detailGameId}
          focusPuuid={puuid}
        />
      </div>
    </Modal>
  )
}
