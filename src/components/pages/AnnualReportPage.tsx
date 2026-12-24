import { useCallback, useEffect, useRef, useState, type ReactNode, type SyntheticEvent } from 'react'
import '@/styles/AnnualReportPage.css'
import { SonaButton } from '@/components/ui/SonaButton'
import { useI18n, type SonaLocale, type TranslationKey } from '@/i18n'
import { getAugmentInfo, getChampIcon, getChampionById, getPuuid, getQueueName } from '@/lib/assets'
import {
  HEX_MAYHEM_AVERAGE_SCORE,
  loadAnnualReport,
  type AnnualAugmentStat,
  type AnnualChampionStat,
  type AnnualHighlightGame,
  type AnnualPersonaId,
  type AnnualPosition,
  type AnnualReport,
  type AnnualReportKind,
  type AnnualReportProgress,
} from '@/lib/annual-report'

const ANNUAL_YEAR = 2026
const HEX_SCORE_MIN = 1000
const HEX_SCORE_MAX = 4000
const KINDS: AnnualReportKind[] = ['all', 'rift', 'hex']

type Translate = (key: TranslationKey, params?: Record<string, string | number>) => string

type Phase =
  | { kind: 'intro' }
  | { kind: 'loading' }
  | { kind: 'error'; message: string }
  | { kind: 'ready'; report: AnnualReport }

// ==================== Copy by report scope ====================

type SuffixOf<K> = K extends `annual.all.${infer S}` ? S : never
/** Copy suffixes shared by all scopes (based on the "all" scope keys; the three scopes share the same key structure) */
type KindKeySuffix = SuffixOf<TranslationKey>

function kindKey(kind: AnnualReportKind, suffix: KindKeySuffix): TranslationKey {
  return `annual.${kind}.${suffix}` as TranslationKey
}

const TAB_KEYS: Record<AnnualReportKind, TranslationKey> = {
  all: 'annual.tab.all',
  rift: 'annual.tab.rift',
  hex: 'annual.tab.hex',
}

const PERSONA_SLUGS = {
  'damage-dealer': 'damageDealer',
  unkillable: 'unkillable',
  teamfighter: 'teamfighter',
  healer: 'healer',
  visionary: 'visionary',
  grinder: 'grinder',
  'night-owl': 'nightOwl',
  'one-trick': 'oneTrick',
  'all-rounder': 'allRounder',
} as const satisfies Record<AnnualPersonaId, string>

const POSITION_KEYS: Record<AnnualPosition, TranslationKey> = {
  TOP: 'annual.position.TOP',
  JUNGLE: 'annual.position.JUNGLE',
  MIDDLE: 'annual.position.MIDDLE',
  BOTTOM: 'annual.position.BOTTOM',
  UTILITY: 'annual.position.UTILITY',
}

// ==================== Page-level cache ====================

/** Most recently generated report per scope during this client session: shown directly when switching scopes / returning from another page */
const lastReports: Partial<Record<AnnualReportKind, AnnualReport>> = {}
/** Remember the last scope viewed; defaults to "Year in Review" */
let lastKind: AnnualReportKind = 'all'

function getReusableReport(kind: AnnualReportKind): AnnualReport | null {
  const report = lastReports[kind]
  if (!report) return null
  const puuid = getPuuid()
  return !puuid || puuid === report.puuid ? report : null
}

/**
 * Once the data layer has fetched "all match history", any scope can be aggregated straight from the cache, almost instantly.
 * If the all-year / Rift report exists, all match history has already been fetched, so switching scopes does not need to stop at the intro page waiting for a button click.
 */
function canGenerateInstantly(): boolean {
  return Boolean(getReusableReport('all') || getReusableReport('rift'))
}

function getInitialPhase(kind: AnnualReportKind): Phase {
  const report = getReusableReport(kind)
  return report ? { kind: 'ready', report } : { kind: 'intro' }
}

const EN_MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']

// ==================== Formatting ====================

function safe(value: number | null | undefined): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : 0
}

function formatInt(value: number | null | undefined): string {
  return Math.round(safe(value)).toLocaleString('en-US')
}

function trimDecimal(value: number, digits: number): string {
  return value.toFixed(digits).replace(/\.?0+$/, '')
}

/** Large numbers: zh-CN uses ten-thousand / hundred-million units, English uses thousands separators (M above one million) */
function formatBig(value: number | null | undefined, locale: SonaLocale): string {
  const n = safe(value)
  if (locale === 'zh-CN') {
    if (n >= 1e8) return `${trimDecimal(n / 1e8, 2)}亿`
    if (n >= 1e4) return `${trimDecimal(n / 1e4, 1)}万`
    return formatInt(n)
  }
  if (n >= 1e6) return `${trimDecimal(n / 1e6, 2)}M`
  return formatInt(n)
}

function formatPercent(rate: number | null | undefined): string {
  return `${trimDecimal(safe(rate) * 100, 1)}%`
}

function formatHours(sec: number): string {
  const hours = safe(sec) / 3600
  return hours >= 100 ? formatInt(hours) : trimDecimal(hours, 1)
}

function formatMonthDay(month: number, day: number, locale: SonaLocale): string {
  return locale === 'zh-CN' ? `${month}月${day}日` : `${EN_MONTHS[month - 1] ?? ''} ${day}`
}

function formatDate(timestamp: number, locale: SonaLocale): string {
  const date = new Date(timestamp)
  return formatMonthDay(date.getMonth() + 1, date.getDate(), locale)
}

function formatClock(timestamp: number): string {
  const date = new Date(timestamp)
  return `${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`
}

function formatDuration(sec: number): string {
  const total = Math.max(0, Math.round(safe(sec)))
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, '0')}`
}

/** Parse the YYYY-MM-DD from the data layer; return as-is if parsing fails */
function formatDayKey(dayKey: string, locale: SonaLocale): string {
  const [, month, day] = dayKey.split('-').map(Number)
  if (!month || !day) return dayKey
  return formatMonthDay(month, day, locale)
}

function getChampionName(championId: number, t: Translate): string {
  return getChampionById(championId)?.name || t('annual.unknownChampion')
}

function hideBrokenImage(event: SyntheticEvent<HTMLImageElement>) {
  event.currentTarget.style.visibility = 'hidden'
}

// ==================== Small components ====================

/** One-shot number roll-up animation; stops occupying frames once done */
function CountUp({ value, format, duration = 1200 }: { value: number; format: (value: number) => string; duration?: number }) {
  const target = safe(value)
  const [display, setDisplay] = useState(0)

  useEffect(() => {
    if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) {
      setDisplay(target)
      return
    }
    let frame = 0
    const startedAt = performance.now()
    const tick = (now: number) => {
      const progress = Math.min(1, (now - startedAt) / duration)
      setDisplay(target * (1 - Math.pow(1 - progress, 3)))
      if (progress < 1) frame = requestAnimationFrame(tick)
    }
    frame = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(frame)
  }, [target, duration])

  return <>{format(display)}</>
}

function ChampionAvatar({ championId, size, className = '' }: { championId: number; size: number; className?: string }) {
  return (
    <span className={`sona-annual-avatar ${className}`} style={{ width: size, height: size }}>
      <img src={getChampIcon(championId)} alt="" draggable={false} onError={hideBrokenImage} />
    </span>
  )
}

function AugmentIcon({ augmentId, size }: { augmentId: number; size: number }) {
  const info = getAugmentInfo(augmentId)
  const rarity = info?.rarity === 'kPrismatic' ? 'prismatic' : info?.rarity === 'kGold' ? 'gold' : info?.rarity === 'kSilver' ? 'silver' : 'none'
  return (
    <span className={`sona-annual-augment-icon sona-annual-augment-icon--${rarity}`} style={{ width: size, height: size }}>
      {info?.iconPath ? <img src={info.iconPath} alt="" draggable={false} onError={hideBrokenImage} /> : <span>?</span>}
    </span>
  )
}

function Section({ title, hint, children, delay = 0 }: { title: string; hint?: string; children: ReactNode; delay?: number }) {
  return (
    <section className="sona-annual-section" style={{ animationDelay: `${delay}ms` }}>
      <div className="sona-annual-section-head">
        <h3 className="sona-annual-section-title">{title}</h3>
        {hint ? <span className="sona-annual-section-hint">{hint}</span> : null}
      </div>
      {children}
    </section>
  )
}

function ResultTag({ win, t }: { win: boolean; t: Translate }) {
  return (
    <span className={`sona-annual-result sona-annual-result--${win ? 'win' : 'loss'}`}>
      {t(win ? 'common.win' : 'common.loss')}
    </span>
  )
}

// ==================== Report sections ====================

function HeroCard({ report, t }: { report: AnnualReport; t: Translate }) {
  const kind = report.kind
  const personaSlug = PERSONA_SLUGS[report.persona] ?? PERSONA_SLUGS['all-rounder']
  const games = Math.max(1, report.totalGames)
  const mainChampion = report.topChampions[0]
  const avgScore = kind === 'hex' ? report.avgHexScore : null
  const scorePosition = avgScore == null
    ? 0
    : Math.min(1, Math.max(0, (avgScore - HEX_SCORE_MIN) / (HEX_SCORE_MAX - HEX_SCORE_MIN)))
  const averagePosition = (HEX_MAYHEM_AVERAGE_SCORE - HEX_SCORE_MIN) / (HEX_SCORE_MAX - HEX_SCORE_MIN)
  const scoreDiff = avgScore == null ? 0 : Math.round(avgScore - HEX_MAYHEM_AVERAGE_SCORE)
  const hours = safe(report.totalTimePlayedSec) / 3600

  return (
    <section className={`sona-annual-hero sona-annual-hero--${report.persona}`}>
      {mainChampion ? (
        <img
          className="sona-annual-hero-bg"
          src={`/lol-game-data/assets/v1/champion-splashes/${mainChampion.championId}/${mainChampion.championId}000.jpg`}
          alt=""
          draggable={false}
          onError={hideBrokenImage}
        />
      ) : null}
      <div className="sona-annual-hero-shade" />

      <div className="sona-annual-hero-body">
        <div className="sona-annual-hero-eyebrow">{t(kindKey(kind, 'hero.eyebrow'), { year: report.year })}</div>
        <div className="sona-annual-hero-label">{t('annual.hero.personaLabel')}</div>
        <h2 className="sona-annual-hero-title">{t(kindKey(kind, `persona.${personaSlug}.title`))}</h2>
        <p className="sona-annual-hero-desc">{t(kindKey(kind, `persona.${personaSlug}.desc`))}</p>
      </div>

      <div className="sona-annual-core">
        <div className="sona-annual-core-item">
          <span className="sona-annual-core-value">
            <CountUp value={report.totalGames} format={formatInt} />
          </span>
          <span className="sona-annual-core-label">{t(kindKey(kind, 'core.games'))}</span>
          <span className="sona-annual-core-sub">{t('annual.core.gamesSub', { wins: formatInt(report.wins), losses: formatInt(report.losses) })}</span>
        </div>
        <div className="sona-annual-core-item">
          <span className="sona-annual-core-value">
            <CountUp value={hours} format={(value) => (hours >= 100 ? formatInt(value) : value.toFixed(1))} />
          </span>
          <span className="sona-annual-core-label">{t(kindKey(kind, 'core.hours'))}</span>
          <span className="sona-annual-core-sub">{t('annual.core.hoursSub', { days: trimDecimal(hours / 24, 1) })}</span>
        </div>
        <div className="sona-annual-core-item">
          <span className="sona-annual-core-value">
            <CountUp value={safe(report.winRate) * 100} format={(value) => `${value.toFixed(1)}%`} />
          </span>
          <span className="sona-annual-core-label">{t('annual.core.winRate')}</span>
          <span className="sona-annual-core-sub">
            {kind === 'all'
              ? t('annual.core.rankedSub', { games: formatInt(report.rankedGames) })
              : t('annual.core.kdaSub', { kda: trimDecimal(safe(report.kda), 2) })}
          </span>
        </div>
        {/* The fourth tile varies by scope: Hextech ARAM = average rating, Rift = CS/min, all year = KDA */}
        {kind === 'hex' ? (
          <div className="sona-annual-core-item sona-annual-core-item--hex">
            <span className="sona-annual-core-value">
              {avgScore == null ? '—' : <CountUp value={avgScore} format={formatInt} />}
            </span>
            <span className="sona-annual-core-label">{t('annual.core.hexScore')}</span>
            <span className="sona-annual-core-sub">
              {report.bestHexScore == null
                ? t('annual.core.hexScoreNone')
                : t('annual.core.hexScoreBest', { score: formatInt(report.bestHexScore) })}
            </span>
          </div>
        ) : kind === 'rift' ? (
          <div className="sona-annual-core-item sona-annual-core-item--hex">
            <span className="sona-annual-core-value">
              <CountUp value={safe(report.avgCsPerMinute)} format={(value) => value.toFixed(1)} />
            </span>
            <span className="sona-annual-core-label">{t('annual.core.csPerMinute')}</span>
            <span className="sona-annual-core-sub">{t('annual.core.rankedSub', { games: formatInt(report.rankedGames) })}</span>
          </div>
        ) : (
          <div className="sona-annual-core-item sona-annual-core-item--hex">
            <span className="sona-annual-core-value">
              <CountUp value={safe(report.kda)} format={(value) => value.toFixed(2)} />
            </span>
            <span className="sona-annual-core-label">{t('annual.core.kda')}</span>
            <span className="sona-annual-core-sub">
              {t('annual.core.kdaAvgSub', {
                kills: trimDecimal(safe(report.totalKills) / games, 1),
                deaths: trimDecimal(safe(report.totalDeaths) / games, 1),
                assists: trimDecimal(safe(report.totalAssists) / games, 1),
              })}
            </span>
          </div>
        )}
      </div>

      {avgScore != null ? (
        <div className="sona-annual-gauge">
          <div className="sona-annual-gauge-track">
            <div className="sona-annual-gauge-fill" style={{ width: `${scorePosition * 100}%` }} />
            <div className="sona-annual-gauge-average" style={{ left: `${averagePosition * 100}%` }} />
            <div className="sona-annual-gauge-dot" style={{ left: `${scorePosition * 100}%` }} />
          </div>
          <div className="sona-annual-gauge-scale">
            <span>{HEX_SCORE_MIN}</span>
            <span className="sona-annual-gauge-scale-mid" style={{ left: `${averagePosition * 100}%` }}>
              {t('annual.gauge.average', { score: HEX_MAYHEM_AVERAGE_SCORE })}
            </span>
            <span>{HEX_SCORE_MAX}</span>
          </div>
          <div className="sona-annual-gauge-text">
            {scoreDiff >= 0
              ? t('annual.gauge.above', { diff: formatInt(scoreDiff) })
              : t('annual.gauge.below', { diff: formatInt(-scoreDiff) })}
          </div>
        </div>
      ) : null}
    </section>
  )
}

function TotalsSection({ report, t, locale }: { report: AnnualReport; t: Translate; locale: SonaLocale }) {
  const games = Math.max(1, report.totalGames)
  const items: Array<{ label: string; value: string; sub: string }> = [
    {
      label: t('annual.totals.kills'),
      value: formatBig(report.totalKills, locale),
      sub: t('annual.totals.kdaLine', {
        kills: formatInt(report.totalKills),
        deaths: formatInt(report.totalDeaths),
        assists: formatInt(report.totalAssists),
      }),
    },
    {
      label: t('annual.totals.damage'),
      value: formatBig(report.totalDamageToChampions, locale),
      sub: t('annual.totals.perGame', { value: formatBig(report.totalDamageToChampions / games, locale) }),
    },
    {
      label: t('annual.totals.damageTaken'),
      value: formatBig(report.totalDamageTaken, locale),
      sub: t('annual.totals.perGame', { value: formatBig(report.totalDamageTaken / games, locale) }),
    },
    {
      label: t('annual.totals.healing'),
      value: formatBig(report.totalHealing, locale),
      sub: t('annual.totals.perGame', { value: formatBig(report.totalHealing / games, locale) }),
    },
    {
      label: t('annual.totals.gold'),
      value: formatBig(report.totalGold, locale),
      sub: t('annual.totals.perGame', { value: formatBig(report.totalGold / games, locale) }),
    },
    {
      label: t('annual.totals.deaths'),
      value: formatBig(report.totalDeaths, locale),
      sub: t('annual.totals.perGame', { value: trimDecimal(report.totalDeaths / games, 1) }),
    },
  ]
  // CS and vision only make sense in the Rift scope (ARAM-style modes skew the numbers)
  if (report.kind === 'rift') {
    items.push(
      {
        label: t('annual.totals.cs'),
        value: formatBig(report.totalCs, locale),
        sub: t('annual.totals.csSub', { value: trimDecimal(safe(report.avgCsPerMinute), 1) }),
      },
      {
        label: t('annual.totals.vision'),
        value: trimDecimal(safe(report.avgVisionScore), 1),
        sub: t('annual.totals.visionSub'),
      },
    )
  }

  return (
    <Section title={t('annual.section.totals')} hint={t('annual.section.totalsHint')} delay={80}>
      <div className={`sona-annual-tiles sona-annual-tiles--${items.length % 4 === 0 ? 4 : 3}`}>
        {items.map((item) => (
          <div className="sona-annual-tile" key={item.label}>
            <span className="sona-annual-tile-label">{item.label}</span>
            <span className="sona-annual-tile-value">{item.value}</span>
            <span className="sona-annual-tile-sub">{item.sub}</span>
          </div>
        ))}
      </div>
    </Section>
  )
}

function MonthlySection({ report, t, locale }: { report: AnnualReport; t: Translate; locale: SonaLocale }) {
  const months = report.monthly
  if (months.length === 0) return null
  const maxGames = Math.max(1, ...months.map((month) => safe(month.games)))
  const peak = months.reduce((best, month) => (month.games > best.games ? month : best), months[0])
  const monthLabel = (month: number) => (locale === 'zh-CN' ? `${month}月` : EN_MONTHS[month - 1] ?? String(month))
  // The monthly average Hextech ARAM rating only exists in the Hextech ARAM scope
  const showScore = report.kind === 'hex' && months.some((month) => month.avgHexScore != null)

  return (
    <Section
      title={t('annual.section.monthly')}
      hint={peak.games > 0 ? t('annual.monthly.peak', { month: monthLabel(peak.month), games: formatInt(peak.games) }) : undefined}
      delay={140}
    >
      <div className="sona-annual-card">
        <div className="sona-annual-chart">
          {months.map((month) => {
            const games = safe(month.games)
            const winRate = games > 0 ? safe(month.wins) / games : 0
            const height = games > 0 ? Math.max(4, (games / maxGames) * 100) : 0
            const score = month.avgHexScore
            const tooltip = games > 0
              ? t(showScore ? 'annual.monthly.tooltipScore' : 'annual.monthly.tooltip', {
                month: monthLabel(month.month),
                games: formatInt(games),
                winRate: formatPercent(winRate),
                score: score == null ? '—' : formatInt(score),
              })
              : t('annual.monthly.tooltipEmpty', { month: monthLabel(month.month) })
            return (
              <div
                className={`sona-annual-chart-col${month.month === peak.month && games > 0 ? ' sona-annual-chart-col--peak' : ''}`}
                key={month.month}
                title={tooltip}
              >
                <span className="sona-annual-chart-count">{games > 0 ? formatInt(games) : ''}</span>
                <div className="sona-annual-chart-track">
                  {games > 0 ? (
                    <div className="sona-annual-chart-bar" style={{ height: `${height}%` }}>
                      <div className="sona-annual-chart-bar-win" style={{ height: `${winRate * 100}%` }} />
                    </div>
                  ) : (
                    <div className="sona-annual-chart-bar sona-annual-chart-bar--empty" />
                  )}
                </div>
                <span className="sona-annual-chart-month">{monthLabel(month.month)}</span>
                {showScore ? (
                  <span
                    className={`sona-annual-chart-score${score != null && score >= HEX_MAYHEM_AVERAGE_SCORE ? ' sona-annual-chart-score--high' : ''}`}
                  >
                    {score == null ? '·' : formatInt(score)}
                  </span>
                ) : null}
              </div>
            )
          })}
        </div>
        <div className="sona-annual-legend">
          <span><i className="sona-annual-legend-swatch sona-annual-legend-swatch--win" />{t('annual.monthly.legendWin')}</span>
          <span><i className="sona-annual-legend-swatch sona-annual-legend-swatch--loss" />{t('annual.monthly.legendLoss')}</span>
          {showScore ? (
            <span><i className="sona-annual-legend-swatch sona-annual-legend-swatch--score" />{t('annual.monthly.legendScore')}</span>
          ) : null}
        </div>
      </div>
    </Section>
  )
}

/** Horizontal bar distribution: shared by the all-year "mode distribution" and the Rift "position distribution" */
function DistributionSection({ title, hint, rows, total, t, delay }: {
  title: string
  hint?: string
  rows: Array<{ key: string; name: string; games: number; winRate: number }>
  total: number
  t: Translate
  delay: number
}) {
  if (rows.length === 0) return null
  const maxGames = Math.max(1, ...rows.map((row) => safe(row.games)))
  const totalGames = Math.max(1, safe(total))

  return (
    <Section title={title} hint={hint} delay={delay}>
      <div className="sona-annual-card sona-annual-dist">
        {rows.map((row, index) => (
          <div className={`sona-annual-dist-row${index === 0 ? ' sona-annual-dist-row--top' : ''}`} key={row.key}>
            <span className="sona-annual-dist-name" title={row.name}>{row.name}</span>
            <div className="sona-annual-dist-track">
              {/* Bar length = relative to the largest row, gold segment = share of wins */}
              <div className="sona-annual-dist-bar" style={{ width: `${Math.max(2, (safe(row.games) / maxGames) * 100)}%` }}>
                <div className="sona-annual-dist-bar-win" style={{ width: `${Math.min(1, Math.max(0, safe(row.winRate))) * 100}%` }} />
              </div>
            </div>
            <span className="sona-annual-dist-meta">
              {t('annual.dist.meta', { games: formatInt(row.games), share: formatPercent(safe(row.games) / totalGames) })}
            </span>
            <span className="sona-annual-dist-rate">{t('annual.dist.winRate', { winRate: formatPercent(row.winRate) })}</span>
          </div>
        ))}
      </div>
    </Section>
  )
}

function QueuesSection({ report, t }: { report: AnnualReport; t: Translate }) {
  if (report.kind !== 'all') return null
  return (
    <DistributionSection
      title={t('annual.section.queues')}
      hint={t('annual.section.queuesHint', { count: report.queues.length })}
      rows={report.queues.map((queue) => ({
        key: String(queue.queueId),
        name: getQueueName(queue.queueId) || queue.gameMode || String(queue.queueId),
        games: queue.games,
        winRate: queue.winRate,
      }))}
      total={report.totalGames}
      t={t}
      delay={110}
    />
  )
}

function PositionsSection({ report, t }: { report: AnnualReport; t: Translate }) {
  if (report.kind !== 'rift' || report.positions.length === 0) return null
  const positionName = (position: AnnualPosition) => (POSITION_KEYS[position] ? t(POSITION_KEYS[position]) : position)
  return (
    <DistributionSection
      title={t('annual.section.positions')}
      hint={t('annual.section.positionsHint', { position: positionName(report.positions[0].position) })}
      rows={report.positions.map((item) => ({
        key: item.position,
        name: positionName(item.position),
        games: item.games,
        winRate: item.winRate,
      }))}
      // Shares are computed over games with a detected position, since a few games have no position info
      total={report.positions.reduce((sum, item) => sum + safe(item.games), 0)}
      t={t}
      delay={110}
    />
  )
}

function ChampionMeta({ champion, t }: { champion: AnnualChampionStat; t: Translate }) {
  return (
    <>
      {t('annual.champions.meta', {
        games: formatInt(champion.games),
        winRate: formatPercent(champion.winRate),
        kda: trimDecimal(safe(champion.kda), 2),
      })}
    </>
  )
}

function ChampionsSection({ report, t }: { report: AnnualReport; t: Translate }) {
  const [first, ...others] = report.topChampions
  if (!first) return null
  const runnersUp = others.slice(0, 4)
  const rest = others.slice(4)
  const best = report.bestWinRateChampion
  const firstGames = Math.max(1, first.games)

  return (
    <Section
      title={t('annual.section.champions')}
      hint={t('annual.champions.unique', { count: formatInt(report.uniqueChampions) })}
      delay={200}
    >
      <div className="sona-annual-champions">
        <div className="sona-annual-champion-main">
          <span className="sona-annual-champion-crown">{t('annual.champions.mainLabel')}</span>
          <ChampionAvatar championId={first.championId} size={76} className="sona-annual-avatar--main" />
          <span className="sona-annual-champion-main-name">{getChampionName(first.championId, t)}</span>
          <span className="sona-annual-champion-main-games">
            {t('annual.champions.mainGames', { games: formatInt(first.games) })}
          </span>
          <span className="sona-annual-champion-main-meta">
            {t('annual.champions.mainMeta', { winRate: formatPercent(first.winRate), kda: trimDecimal(safe(first.kda), 2) })}
          </span>
        </div>

        <div className="sona-annual-champion-side">
          {runnersUp.map((champion, index) => (
            <div className="sona-annual-champion-row" key={champion.championId}>
              <span className="sona-annual-rank">{index + 2}</span>
              <ChampionAvatar championId={champion.championId} size={34} />
              <div className="sona-annual-champion-row-body">
                <div className="sona-annual-champion-row-top">
                  <span className="sona-annual-champion-row-name">{getChampionName(champion.championId, t)}</span>
                  <span className="sona-annual-champion-row-meta"><ChampionMeta champion={champion} t={t} /></span>
                </div>
                <div className="sona-annual-meter">
                  <div className="sona-annual-meter-fill" style={{ width: `${Math.min(100, (champion.games / firstGames) * 100)}%` }} />
                </div>
              </div>
            </div>
          ))}
          {runnersUp.length === 0 ? (
            <div className="sona-annual-champion-solo">{t('annual.champions.onlyOne')}</div>
          ) : null}
        </div>
      </div>

      {rest.length > 0 ? (
        <div className="sona-annual-champion-rest">
          {rest.map((champion) => (
            <div
              className="sona-annual-champion-chip"
              key={champion.championId}
              title={`${getChampionName(champion.championId, t)} · ${t('annual.champions.meta', {
                games: formatInt(champion.games),
                winRate: formatPercent(champion.winRate),
                kda: trimDecimal(safe(champion.kda), 2),
              })}`}
            >
              <ChampionAvatar championId={champion.championId} size={26} />
              <span className="sona-annual-champion-chip-name">{getChampionName(champion.championId, t)}</span>
              <span className="sona-annual-champion-chip-games">{formatInt(champion.games)}</span>
            </div>
          ))}
        </div>
      ) : null}

      {best ? (
        <div className="sona-annual-callout">
          <ChampionAvatar championId={best.championId} size={36} />
          <div className="sona-annual-callout-body">
            <span className="sona-annual-callout-label">{t('annual.champions.bestLabel')}</span>
            <span className="sona-annual-callout-text">
              {t('annual.champions.bestText', {
                name: getChampionName(best.championId, t),
                games: formatInt(best.games),
                wins: formatInt(best.wins),
              })}
            </span>
          </div>
          <span className="sona-annual-callout-value">{formatPercent(best.winRate)}</span>
        </div>
      ) : null}
    </Section>
  )
}

function getAugmentName(augment: AnnualAugmentStat, t: Translate): string {
  return getAugmentInfo(augment.augmentId)?.name || t('annual.augments.unknown', { id: augment.augmentId })
}

function AugmentsSection({ report, t }: { report: AnnualReport; t: Translate }) {
  if (report.topAugments.length === 0) return null
  const best = report.bestWinRateAugment

  return (
    <Section title={t('annual.section.augments')} hint={t('annual.section.augmentsHint')} delay={260}>
      <div className="sona-annual-augments">
        {report.topAugments.map((augment, index) => (
          <div className="sona-annual-augment" key={augment.augmentId} title={getAugmentInfo(augment.augmentId)?.description || undefined}>
            <span className="sona-annual-rank">{index + 1}</span>
            <AugmentIcon augmentId={augment.augmentId} size={34} />
            <div className="sona-annual-augment-body">
              <span className="sona-annual-augment-name">{getAugmentName(augment, t)}</span>
              <span className="sona-annual-augment-meta">
                {t('annual.augments.meta', { picks: formatInt(augment.picks), winRate: formatPercent(augment.winRate) })}
              </span>
            </div>
          </div>
        ))}
      </div>

      {best ? (
        <div className="sona-annual-callout sona-annual-callout--hex">
          <AugmentIcon augmentId={best.augmentId} size={36} />
          <div className="sona-annual-callout-body">
            <span className="sona-annual-callout-label">{t('annual.augments.bestLabel')}</span>
            <span className="sona-annual-callout-text">
              {t('annual.augments.bestText', {
                name: getAugmentName(best, t),
                picks: formatInt(best.picks),
                wins: formatInt(best.wins),
              })}
            </span>
          </div>
          <span className="sona-annual-callout-value">{formatPercent(best.winRate)}</span>
        </div>
      ) : null}
    </Section>
  )
}

function HighlightsSection({ report, t, locale }: { report: AnnualReport; t: Translate; locale: SonaLocale }) {
  const { highlights } = report
  const cards: Array<{ key: string; label: string; game: AnnualHighlightGame | null; value: string; unit: string }> = [
    {
      key: 'damage',
      label: t('annual.highlight.mostDamage'),
      game: highlights.mostDamage,
      value: formatInt(highlights.mostDamage?.damageToChampions),
      unit: t('annual.highlight.unitDamage'),
    },
    {
      key: 'kills',
      label: t('annual.highlight.mostKills'),
      game: highlights.mostKills,
      value: formatInt(highlights.mostKills?.kills),
      unit: t('annual.highlight.unitKills'),
    },
    {
      key: 'healing',
      label: t('annual.highlight.mostHealing'),
      game: highlights.mostHealing,
      value: formatInt(highlights.mostHealing?.healing),
      unit: t('annual.highlight.unitHealing'),
    },
    {
      key: 'tank',
      label: t('annual.highlight.mostDamageTaken'),
      game: highlights.mostDamageTaken,
      value: formatInt(highlights.mostDamageTaken?.damageTaken),
      unit: t('annual.highlight.unitDamageTaken'),
    },
    {
      key: 'long',
      label: t('annual.highlight.longestGame'),
      game: highlights.longestGame,
      value: formatDuration(highlights.longestGame?.durationSec ?? 0),
      unit: t('annual.highlight.unitDuration'),
    },
    {
      key: 'score',
      label: t('annual.highlight.bestHexScore'),
      game: highlights.bestHexScore,
      value: formatInt(highlights.bestHexScore?.hexScore),
      unit: t('annual.highlight.unitHexScore'),
    },
    {
      key: 'cs',
      label: t('annual.highlight.mostCs'),
      game: highlights.mostCs,
      value: formatInt(highlights.mostCs?.cs),
      unit: t('annual.highlight.unitCs'),
    },
    {
      key: 'vision',
      label: t('annual.highlight.mostVision'),
      game: highlights.mostVision,
      value: formatInt(highlights.mostVision?.visionScore),
      unit: t('annual.highlight.unitVision'),
    },
  ]
  // Scope-specific cards (Hextech ARAM rating / CS / vision) are null in other scopes; filter them out
  const visible = cards.filter((card): card is typeof card & { game: AnnualHighlightGame } => card.game != null)
  if (visible.length === 0) return null

  return (
    <Section title={t('annual.section.highlights')} hint={t('annual.section.highlightsHint')} delay={320}>
      {/* When three columns are not filled, stretch the 1 / 2 cards in the last row to fill the gap */}
      <div className={`sona-annual-highlights sona-annual-highlights--rem${visible.length % 3}`}>
        {visible.map((card) => (
          <div className={`sona-annual-highlight sona-annual-highlight--${card.key}`} key={card.key}>
            <div className="sona-annual-highlight-head">
              <span className="sona-annual-highlight-label">{card.label}</span>
              <ResultTag win={card.game.win} t={t} />
            </div>
            <div className="sona-annual-highlight-value">
              {card.value}
              <small>{card.unit}</small>
            </div>
            <div className="sona-annual-highlight-foot">
              <ChampionAvatar championId={card.game.championId} size={34} />
              <div className="sona-annual-highlight-info">
                <span className="sona-annual-highlight-champion">{getChampionName(card.game.championId, t)}</span>
                <span className="sona-annual-highlight-kda">
                  {safe(card.game.kills)} / {safe(card.game.deaths)} / {safe(card.game.assists)}
                  <em>{formatDate(card.game.startedAt, locale)}</em>
                </span>
              </div>
            </div>
          </div>
        ))}
      </div>
    </Section>
  )
}

function FunSection({ report, t, locale }: { report: AnnualReport; t: Translate; locale: SonaLocale }) {
  const night = report.latestNightGame
  const tiles: Array<{ key: string; label: string; value: string; sub: string; accent?: boolean }> = []

  if (night) {
    tiles.push({
      key: 'latest-night',
      label: t('annual.fun.latestNight'),
      value: formatClock(night.startedAt),
      sub: t('annual.fun.latestNightSub', {
        date: formatDate(night.startedAt, locale),
        champion: getChampionName(night.championId, t),
        result: t(night.win ? 'common.win' : 'common.loss'),
      }),
      accent: true,
    })
  }
  tiles.push({
    key: 'night-games',
    label: t('annual.fun.nightGames'),
    value: formatInt(report.nightGames),
    sub: report.nightGames > 0
      ? t('annual.fun.nightGamesSub', { rate: formatPercent(report.totalGames > 0 ? report.nightGames / report.totalGames : 0) })
      : t('annual.fun.nightGamesNone'),
  })
  if (report.busiestDay) {
    tiles.push({
      key: 'busiest',
      label: t('annual.fun.busiestDay'),
      value: formatDayKey(report.busiestDay.date, locale),
      sub: t('annual.fun.busiestDaySub', { games: formatInt(report.busiestDay.games) }),
    })
  }
  tiles.push(
    {
      key: 'win-streak',
      label: t('annual.fun.winStreak'),
      value: formatInt(report.longestWinStreak),
      sub: t(kindKey(report.kind, 'fun.winStreakSub')),
    },
    {
      key: 'loss-streak',
      label: t('annual.fun.lossStreak'),
      value: formatInt(report.longestLossStreak),
      sub: t(kindKey(report.kind, 'fun.lossStreakSub')),
    },
    {
      key: 'penta',
      label: t('annual.fun.pentaKills'),
      value: formatInt(report.pentaKills),
      sub: t('annual.fun.multiKillSub', {
        quadra: formatInt(report.quadraKills),
        triple: formatInt(report.tripleKills),
        double: formatInt(report.doubleKills),
      }),
      accent: report.pentaKills > 0,
    },
    {
      key: 'quadra',
      label: t('annual.fun.quadraKills'),
      value: formatInt(report.quadraKills),
      sub: report.pentaKills > 0 ? t('annual.fun.quadraSubHasPenta') : t('annual.fun.quadraSubNoPenta'),
    },
    {
      key: 'unique',
      label: t('annual.fun.uniqueChampions'),
      value: formatInt(report.uniqueChampions),
      sub: t(kindKey(report.kind, 'fun.uniqueChampionsSub')),
    },
  )

  return (
    <Section title={t('annual.section.fun')} delay={380}>
      <div className="sona-annual-tiles sona-annual-tiles--4">
        {tiles.map((tile) => (
          <div className={`sona-annual-tile${tile.accent ? ' sona-annual-tile--accent' : ''}`} key={tile.key}>
            <span className="sona-annual-tile-label">{tile.label}</span>
            <span className="sona-annual-tile-value">{tile.value}</span>
            <span className="sona-annual-tile-sub">{tile.sub}</span>
          </div>
        ))}
      </div>

      {report.firstGameAt != null && report.lastGameAt != null ? (
        <div className="sona-annual-timeline">
          <div className="sona-annual-timeline-end">
            <span className="sona-annual-timeline-label">{t('annual.fun.firstGame')}</span>
            <span className="sona-annual-timeline-date">{formatDate(report.firstGameAt, locale)}</span>
          </div>
          <div className="sona-annual-timeline-line">
            <span>{t(kindKey(report.kind, 'fun.timelineSpan'), { games: formatInt(report.totalGames) })}</span>
          </div>
          <div className="sona-annual-timeline-end sona-annual-timeline-end--last">
            <span className="sona-annual-timeline-label">{t('annual.fun.lastGame')}</span>
            <span className="sona-annual-timeline-date">{formatDate(report.lastGameAt, locale)}</span>
          </div>
        </div>
      ) : null}
    </Section>
  )
}

function TeammatesSection({ report, t }: { report: AnnualReport; t: Translate }) {
  if (report.topTeammates.length === 0) return null
  const maxGames = Math.max(1, ...report.topTeammates.map((mate) => safe(mate.games)))

  return (
    <Section title={t('annual.section.teammates')} hint={t('annual.section.teammatesHint')} delay={440}>
      <div className="sona-annual-card sona-annual-teammates">
        {report.topTeammates.map((mate, index) => (
          <div className="sona-annual-teammate" key={mate.puuid}>
            <span className="sona-annual-rank">{index + 1}</span>
            <div className="sona-annual-teammate-name">
              <span>{mate.gameName || t('annual.teammates.unknown')}</span>
              {mate.tagLine ? <em>#{mate.tagLine}</em> : null}
            </div>
            <div className="sona-annual-meter sona-annual-teammate-meter">
              <div className="sona-annual-meter-fill" style={{ width: `${Math.min(100, (safe(mate.games) / maxGames) * 100)}%` }} />
            </div>
            <span className="sona-annual-teammate-games">{t('annual.teammates.games', { games: formatInt(mate.games) })}</span>
            <span className="sona-annual-teammate-rate">{formatPercent(mate.winRate)}</span>
          </div>
        ))}
      </div>
    </Section>
  )
}

function Report({ report, t, locale, onRegenerate }: {
  report: AnnualReport
  t: Translate
  locale: SonaLocale
  onRegenerate: () => void
}) {
  const generatedAt = new Date(report.generatedAt)
  const generatedText = `${formatDate(report.generatedAt, locale)} ${formatClock(report.generatedAt)}`

  return (
    <div className="sona-annual-report">
      <HeroCard report={report} t={t} />
      <QueuesSection report={report} t={t} />
      <PositionsSection report={report} t={t} />
      <TotalsSection report={report} t={t} locale={locale} />
      <MonthlySection report={report} t={t} locale={locale} />
      <ChampionsSection report={report} t={t} />
      <AugmentsSection report={report} t={t} />
      <HighlightsSection report={report} t={t} locale={locale} />
      <FunSection report={report} t={t} locale={locale} />
      <TeammatesSection report={report} t={t} />

      <footer className="sona-annual-footer">
        <div className="sona-annual-footer-text">
          <span className="sona-annual-footer-sign">{t(kindKey(report.kind, 'footer.sign'), { year: report.year })}</span>
          <span>
            {Number.isNaN(generatedAt.getTime()) ? '' : t('annual.footer.generatedAt', { time: generatedText })}
            {t('annual.footer.note')}
          </span>
        </div>
        <SonaButton variant="secondary" onClick={onRegenerate}>{t('annual.action.regenerate')}</SonaButton>
      </footer>
    </div>
  )
}

// ==================== Page ====================

export function AnnualReportPage() {
  const { t, locale } = useI18n()
  const [kind, setKind] = useState<AnnualReportKind>(() => lastKind)
  const [phase, setPhase] = useState<Phase>(() => getInitialPhase(lastKind))
  const [progress, setProgress] = useState<AnnualReportProgress | null>(null)
  const abortRef = useRef<AbortController | null>(null)
  const scrollRef = useRef<HTMLDivElement>(null)

  // Abort any in-flight fetch when leaving the page
  useEffect(() => {
    return () => {
      abortRef.current?.abort()
      abortRef.current = null
    }
  }, [])

  const generate = useCallback(async (target: AnnualReportKind, force: boolean) => {
    abortRef.current?.abort()
    const controller = new AbortController()
    abortRef.current = controller
    setProgress(null)
    setPhase({ kind: 'loading' })

    try {
      const report = await loadAnnualReport(target, ANNUAL_YEAR, {
        force,
        signal: controller.signal,
        onProgress: (next) => {
          if (!controller.signal.aborted) setProgress(next)
        },
      })
      if (controller.signal.aborted) return
      if (force) {
        // force in the data layer clears this year's cache for all scopes, so old reports for other scopes are invalidated too and will be re-aggregated with fresh data next time
        for (const other of KINDS) {
          if (other !== target) delete lastReports[other]
        }
      }
      lastReports[target] = report
      setPhase({ kind: 'ready', report })
    } catch (error) {
      if (controller.signal.aborted) return
      setPhase({ kind: 'error', message: error instanceof Error ? error.message : String(error) })
    } finally {
      if (abortRef.current === controller) abortRef.current = null
    }
  }, [])

  const selectKind = useCallback((next: AnnualReportKind) => {
    if (next === lastKind) return
    // Switching scope while loading: abort the current request first
    abortRef.current?.abort()
    abortRef.current = null
    lastKind = next
    setKind(next)
    setProgress(null)
    scrollRef.current?.scrollTo({ top: 0 })

    const report = getReusableReport(next)
    if (report) {
      setPhase({ kind: 'ready', report })
    } else if (canGenerateInstantly()) {
      // All match history is already cached in the data layer; aggregate directly without going through the intro page
      void generate(next, false)
    } else {
      setPhase({ kind: 'intro' })
    }
  }, [generate])

  const cancel = useCallback(() => {
    abortRef.current?.abort()
    abortRef.current = null
    // Canceling "Regenerate" returns to the previous report; otherwise return to the intro
    setPhase(getInitialPhase(lastKind))
  }, [])

  const hasReport = phase.kind === 'ready' && phase.report.totalGames > 0

  let body: ReactNode
  if (phase.kind === 'intro') {
    body = (
      <div className="sona-annual-stage" key={`intro-${kind}`}>
        <div className="sona-annual-emblem" aria-hidden="true">
          <span className="sona-annual-emblem-year">{ANNUAL_YEAR}</span>
        </div>
        <h2 className="sona-annual-stage-title">{t(kindKey(kind, 'intro.title'), { year: ANNUAL_YEAR })}</h2>
        <p className="sona-annual-stage-text">{t(kindKey(kind, 'intro.text'))}</p>
        <SonaButton onClick={() => void generate(kind, false)}>
          {t(kindKey(kind, 'action.generate'), { year: ANNUAL_YEAR })}
        </SonaButton>
        <p className="sona-annual-stage-note">{t(kindKey(kind, 'intro.note'))}</p>
      </div>
    )
  } else if (phase.kind === 'loading') {
    body = (
      <div className="sona-annual-stage" key={`loading-${kind}`}>
        <div className="sona-annual-emblem sona-annual-emblem--loading" aria-hidden="true">
          <span className="sona-annual-emblem-year">{ANNUAL_YEAR}</span>
        </div>
        <h2 className="sona-annual-stage-title">{t('annual.loading.title', { year: ANNUAL_YEAR })}</h2>
        <div className="sona-annual-progress">
          <div className="sona-annual-progress-bar"><span /></div>
          <div className="sona-annual-progress-stats">
            <div>
              <strong>{formatInt(progress?.scannedGames)}</strong>
              <span>{t('annual.loading.scanned')}</span>
            </div>
            <div className="sona-annual-progress-stat--hex">
              <strong>{formatInt(progress?.matchedGames)}</strong>
              <span>{t(kindKey(kind, 'loading.matched'))}</span>
            </div>
            <div>
              <strong>{formatInt(progress?.pages)}</strong>
              <span>{t('annual.loading.pages')}</span>
            </div>
          </div>
        </div>
        <p className="sona-annual-stage-note">{t(kindKey(kind, 'loading.note'))}</p>
        <SonaButton variant="secondary" onClick={cancel}>{t('common.cancel')}</SonaButton>
      </div>
    )
  } else if (phase.kind === 'error') {
    body = (
      <div className="sona-annual-stage" key={`error-${kind}`}>
        <div className="sona-annual-emblem sona-annual-emblem--error" aria-hidden="true">
          <span className="sona-annual-emblem-year">!</span>
        </div>
        <h2 className="sona-annual-stage-title">{t('annual.error.title')}</h2>
        <p className="sona-annual-stage-text">{t('annual.error.text')}</p>
        {phase.message ? <pre className="sona-annual-error-detail">{phase.message}</pre> : null}
        {/* Retry does not use force: other scopes' already-fetched caches need not be invalidated */}
        <SonaButton onClick={() => void generate(kind, false)}>{t('annual.action.retry')}</SonaButton>
      </div>
    )
  } else if (phase.report.totalGames <= 0) {
    body = (
      <div className="sona-annual-stage" key={`empty-${kind}`}>
        <div className="sona-annual-emblem sona-annual-emblem--empty" aria-hidden="true">
          <span className="sona-annual-emblem-year">0</span>
        </div>
        <h2 className="sona-annual-stage-title">{t(kindKey(kind, 'empty.title'), { year: phase.report.year })}</h2>
        <p className="sona-annual-stage-text">{t(kindKey(kind, 'empty.text'))}</p>
        <SonaButton variant="secondary" onClick={() => void generate(kind, true)}>{t('annual.action.regenerate')}</SonaButton>
      </div>
    )
  } else {
    // Include scope and generation time in the key so the enter animation and number roll-up replay after switching scopes / regenerating
    body = (
      <Report
        key={`${phase.report.kind}-${phase.report.generatedAt}`}
        report={phase.report}
        t={t}
        locale={locale}
        onRegenerate={() => void generate(kind, true)}
      />
    )
  }

  return (
    <div className="sona-annual" ref={scrollRef}>
      {/* Scope switcher bar: sticky, so you can switch even when scrolled to the middle of the report */}
      <div className="sona-annual-bar">
        <div className="sona-annual-tabs" role="tablist">
          {KINDS.map((item) => (
            <button
              key={item}
              type="button"
              role="tab"
              aria-selected={item === kind}
              className={`sona-annual-tab${item === kind ? ' sona-annual-tab--active' : ''}`}
              onClick={() => selectKind(item)}
            >
              {t(TAB_KEYS[item])}
            </button>
          ))}
        </div>
        {hasReport ? (
          <button type="button" className="sona-annual-bar-action" onClick={() => void generate(kind, true)}>
            {t('annual.action.regenerate')}
          </button>
        ) : (
          <span className="sona-annual-bar-year">{ANNUAL_YEAR}</span>
        )}
      </div>
      {body}
    </div>
  )
}
