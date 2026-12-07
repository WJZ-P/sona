import { useCallback, useEffect, useRef, useState, type ReactNode, type SyntheticEvent } from 'react'
import '@/styles/HexAnnualPage.css'
import { SonaButton } from '@/components/ui/SonaButton'
import { useI18n, type SonaLocale, type TranslationKey } from '@/i18n'
import { getAugmentInfo, getChampIcon, getChampionById, getPuuid } from '@/lib/assets'
import {
  HEX_MAYHEM_AVERAGE_SCORE,
  loadHexMayhemAnnualReport,
  type AnnualAugmentStat,
  type AnnualChampionStat,
  type AnnualHighlightGame,
  type AnnualPersonaId,
  type AnnualReportProgress,
  type HexMayhemAnnualReport,
} from '@/lib/hex-mayhem-annual'

const ANNUAL_YEAR = 2026
const HEX_SCORE_MIN = 1000
const HEX_SCORE_MAX = 4000

type Translate = (key: TranslationKey, params?: Record<string, string | number>) => string

type Phase =
  | { kind: 'intro' }
  | { kind: 'loading' }
  | { kind: 'error'; message: string }
  | { kind: 'ready'; report: HexMayhemAnnualReport }

/** 本次客户端运行期间最近一次生成的报告：切到别的页面再回来时直接展示，不用重新点一次 */
let lastReport: HexMayhemAnnualReport | null = null

function getReusableReport(): HexMayhemAnnualReport | null {
  if (!lastReport) return null
  const puuid = getPuuid()
  return !puuid || puuid === lastReport.puuid ? lastReport : null
}

const PERSONA_KEYS: Record<AnnualPersonaId, { title: TranslationKey; desc: TranslationKey }> = {
  'damage-dealer': { title: 'annual.persona.damageDealer.title', desc: 'annual.persona.damageDealer.desc' },
  unkillable: { title: 'annual.persona.unkillable.title', desc: 'annual.persona.unkillable.desc' },
  teamfighter: { title: 'annual.persona.teamfighter.title', desc: 'annual.persona.teamfighter.desc' },
  healer: { title: 'annual.persona.healer.title', desc: 'annual.persona.healer.desc' },
  grinder: { title: 'annual.persona.grinder.title', desc: 'annual.persona.grinder.desc' },
  'night-owl': { title: 'annual.persona.nightOwl.title', desc: 'annual.persona.nightOwl.desc' },
  'one-trick': { title: 'annual.persona.oneTrick.title', desc: 'annual.persona.oneTrick.desc' },
  'all-rounder': { title: 'annual.persona.allRounder.title', desc: 'annual.persona.allRounder.desc' },
}

const EN_MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']

// ==================== 格式化 ====================

function safe(value: number | null | undefined): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : 0
}

function formatInt(value: number | null | undefined): string {
  return Math.round(safe(value)).toLocaleString('en-US')
}

function trimDecimal(value: number, digits: number): string {
  return value.toFixed(digits).replace(/\.?0+$/, '')
}

/** 大数字：中文用「万 / 亿」，英文用千分位（过百万用 M） */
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

/** 解析数据层给的 YYYY-MM-DD，解析失败时原样返回 */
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

// ==================== 小组件 ====================

/** 一次性的数字滚动动画，结束后不再占用帧 */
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

// ==================== 报告各分区 ====================

function HeroCard({ report, t }: { report: HexMayhemAnnualReport; t: Translate }) {
  const persona = PERSONA_KEYS[report.persona] ?? PERSONA_KEYS['all-rounder']
  const mainChampion = report.topChampions[0]
  const avgScore = report.avgHexScore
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
        <div className="sona-annual-hero-eyebrow">{t('annual.hero.eyebrow', { year: report.year })}</div>
        <div className="sona-annual-hero-label">{t('annual.hero.personaLabel')}</div>
        <h2 className="sona-annual-hero-title">{t(persona.title)}</h2>
        <p className="sona-annual-hero-desc">{t(persona.desc)}</p>
      </div>

      <div className="sona-annual-core">
        <div className="sona-annual-core-item">
          <span className="sona-annual-core-value">
            <CountUp value={report.totalGames} format={formatInt} />
          </span>
          <span className="sona-annual-core-label">{t('annual.core.games')}</span>
          <span className="sona-annual-core-sub">{t('annual.core.gamesSub', { wins: formatInt(report.wins), losses: formatInt(report.losses) })}</span>
        </div>
        <div className="sona-annual-core-item">
          <span className="sona-annual-core-value">
            <CountUp value={hours} format={(value) => (hours >= 100 ? formatInt(value) : value.toFixed(1))} />
          </span>
          <span className="sona-annual-core-label">{t('annual.core.hours')}</span>
          <span className="sona-annual-core-sub">{t('annual.core.hoursSub', { days: trimDecimal(hours / 24, 1) })}</span>
        </div>
        <div className="sona-annual-core-item">
          <span className="sona-annual-core-value">
            <CountUp value={safe(report.winRate) * 100} format={(value) => `${value.toFixed(1)}%`} />
          </span>
          <span className="sona-annual-core-label">{t('annual.core.winRate')}</span>
          <span className="sona-annual-core-sub">{t('annual.core.kdaSub', { kda: trimDecimal(safe(report.kda), 2) })}</span>
        </div>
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
              {t('annual.hex.average', { score: HEX_MAYHEM_AVERAGE_SCORE })}
            </span>
            <span>{HEX_SCORE_MAX}</span>
          </div>
          <div className="sona-annual-gauge-text">
            {scoreDiff >= 0
              ? t('annual.hex.above', { diff: formatInt(scoreDiff) })
              : t('annual.hex.below', { diff: formatInt(-scoreDiff) })}
          </div>
        </div>
      ) : null}
    </section>
  )
}

function TotalsSection({ report, t, locale }: { report: HexMayhemAnnualReport; t: Translate; locale: SonaLocale }) {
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

  return (
    <Section title={t('annual.section.totals')} hint={t('annual.section.totalsHint')} delay={80}>
      <div className="sona-annual-tiles sona-annual-tiles--3">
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

function MonthlySection({ report, t, locale }: { report: HexMayhemAnnualReport; t: Translate; locale: SonaLocale }) {
  const months = report.monthly
  if (months.length === 0) return null
  const maxGames = Math.max(1, ...months.map((month) => safe(month.games)))
  const peak = months.reduce((best, month) => (month.games > best.games ? month : best), months[0])
  const monthLabel = (month: number) => (locale === 'zh-CN' ? `${month}月` : EN_MONTHS[month - 1] ?? String(month))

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
              ? t('annual.monthly.tooltip', {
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
                <span
                  className={`sona-annual-chart-score${score != null && score >= HEX_MAYHEM_AVERAGE_SCORE ? ' sona-annual-chart-score--high' : ''}`}
                >
                  {score == null ? '·' : formatInt(score)}
                </span>
              </div>
            )
          })}
        </div>
        <div className="sona-annual-legend">
          <span><i className="sona-annual-legend-swatch sona-annual-legend-swatch--win" />{t('annual.monthly.legendWin')}</span>
          <span><i className="sona-annual-legend-swatch sona-annual-legend-swatch--loss" />{t('annual.monthly.legendLoss')}</span>
          <span><i className="sona-annual-legend-swatch sona-annual-legend-swatch--score" />{t('annual.monthly.legendScore')}</span>
        </div>
      </div>
    </Section>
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

function ChampionsSection({ report, t }: { report: HexMayhemAnnualReport; t: Translate }) {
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

function AugmentsSection({ report, t }: { report: HexMayhemAnnualReport; t: Translate }) {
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

function HighlightsSection({ report, t, locale }: { report: HexMayhemAnnualReport; t: Translate; locale: SonaLocale }) {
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
  ]
  const visible = cards.filter((card): card is typeof card & { game: AnnualHighlightGame } => card.game != null)
  if (visible.length === 0) return null

  return (
    <Section title={t('annual.section.highlights')} hint={t('annual.section.highlightsHint')} delay={320}>
      <div className="sona-annual-highlights">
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

function FunSection({ report, t, locale }: { report: HexMayhemAnnualReport; t: Translate; locale: SonaLocale }) {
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
      sub: t('annual.fun.winStreakSub'),
    },
    {
      key: 'loss-streak',
      label: t('annual.fun.lossStreak'),
      value: formatInt(report.longestLossStreak),
      sub: t('annual.fun.lossStreakSub'),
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
      sub: t('annual.fun.uniqueChampionsSub'),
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
            <span>{t('annual.fun.timelineSpan', { games: formatInt(report.totalGames) })}</span>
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

function TeammatesSection({ report, t }: { report: HexMayhemAnnualReport; t: Translate }) {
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
  report: HexMayhemAnnualReport
  t: Translate
  locale: SonaLocale
  onRegenerate: () => void
}) {
  const generatedAt = new Date(report.generatedAt)
  const generatedText = `${formatDate(report.generatedAt, locale)} ${formatClock(report.generatedAt)}`

  return (
    <div className="sona-annual-report">
      <HeroCard report={report} t={t} />
      <TotalsSection report={report} t={t} locale={locale} />
      <MonthlySection report={report} t={t} locale={locale} />
      <ChampionsSection report={report} t={t} />
      <AugmentsSection report={report} t={t} />
      <HighlightsSection report={report} t={t} locale={locale} />
      <FunSection report={report} t={t} locale={locale} />
      <TeammatesSection report={report} t={t} />

      <footer className="sona-annual-footer">
        <div className="sona-annual-footer-text">
          <span className="sona-annual-footer-sign">{t('annual.footer.sign', { year: report.year })}</span>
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

// ==================== 页面 ====================

export function HexAnnualPage() {
  const { t, locale } = useI18n()
  const [phase, setPhase] = useState<Phase>(() => {
    const report = getReusableReport()
    return report ? { kind: 'ready', report } : { kind: 'intro' }
  })
  const [progress, setProgress] = useState<AnnualReportProgress | null>(null)
  const abortRef = useRef<AbortController | null>(null)

  // 离开页面时中止还在进行的拉取
  useEffect(() => {
    return () => {
      abortRef.current?.abort()
      abortRef.current = null
    }
  }, [])

  const generate = useCallback(async (force: boolean) => {
    abortRef.current?.abort()
    const controller = new AbortController()
    abortRef.current = controller
    setProgress(null)
    setPhase({ kind: 'loading' })

    try {
      const report = await loadHexMayhemAnnualReport(ANNUAL_YEAR, {
        force,
        signal: controller.signal,
        onProgress: (next) => {
          if (!controller.signal.aborted) setProgress(next)
        },
      })
      if (controller.signal.aborted) return
      lastReport = report
      setPhase({ kind: 'ready', report })
    } catch (error) {
      if (controller.signal.aborted) return
      setPhase({ kind: 'error', message: error instanceof Error ? error.message : String(error) })
    } finally {
      if (abortRef.current === controller) abortRef.current = null
    }
  }, [])

  const cancel = useCallback(() => {
    abortRef.current?.abort()
    abortRef.current = null
    // 取消「重新生成」时回到上一份报告，否则回到开场
    const report = getReusableReport()
    setPhase(report ? { kind: 'ready', report } : { kind: 'intro' })
  }, [])

  let body: ReactNode
  if (phase.kind === 'intro') {
    body = (
      <div className="sona-annual-stage">
        <div className="sona-annual-emblem" aria-hidden="true">
          <span className="sona-annual-emblem-year">{ANNUAL_YEAR}</span>
        </div>
        <h2 className="sona-annual-stage-title">{t('annual.intro.title', { year: ANNUAL_YEAR })}</h2>
        <p className="sona-annual-stage-text">{t('annual.intro.text')}</p>
        <SonaButton onClick={() => void generate(false)}>{t('annual.action.generate', { year: ANNUAL_YEAR })}</SonaButton>
        <p className="sona-annual-stage-note">{t('annual.intro.note')}</p>
      </div>
    )
  } else if (phase.kind === 'loading') {
    body = (
      <div className="sona-annual-stage">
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
              <span>{t('annual.loading.matched')}</span>
            </div>
            <div>
              <strong>{formatInt(progress?.pages)}</strong>
              <span>{t('annual.loading.pages')}</span>
            </div>
          </div>
        </div>
        <p className="sona-annual-stage-note">{t('annual.loading.note')}</p>
        <SonaButton variant="secondary" onClick={cancel}>{t('common.cancel')}</SonaButton>
      </div>
    )
  } else if (phase.kind === 'error') {
    body = (
      <div className="sona-annual-stage">
        <div className="sona-annual-emblem sona-annual-emblem--error" aria-hidden="true">
          <span className="sona-annual-emblem-year">!</span>
        </div>
        <h2 className="sona-annual-stage-title">{t('annual.error.title')}</h2>
        <p className="sona-annual-stage-text">{t('annual.error.text')}</p>
        {phase.message ? <pre className="sona-annual-error-detail">{phase.message}</pre> : null}
        <SonaButton onClick={() => void generate(true)}>{t('annual.action.retry')}</SonaButton>
      </div>
    )
  } else if (phase.report.totalGames <= 0) {
    body = (
      <div className="sona-annual-stage">
        <div className="sona-annual-emblem sona-annual-emblem--empty" aria-hidden="true">
          <span className="sona-annual-emblem-year">0</span>
        </div>
        <h2 className="sona-annual-stage-title">{t('annual.empty.title', { year: phase.report.year })}</h2>
        <p className="sona-annual-stage-text">{t('annual.empty.text')}</p>
        <SonaButton variant="secondary" onClick={() => void generate(true)}>{t('annual.action.regenerate')}</SonaButton>
      </div>
    )
  } else {
    body = <Report report={phase.report} t={t} locale={locale} onRegenerate={() => void generate(true)} />
  }

  return <div className="sona-annual">{body}</div>
}
