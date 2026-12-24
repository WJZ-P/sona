import { useLayoutEffect, useRef, useState, type ReactNode, type RefObject } from 'react'
import { createPortal } from 'react-dom'
import { SonaSelect } from '@/components/ui/SonaSelect'
import tier1Icon from '@/../assets/tier/t1.svg'
import tier2Icon from '@/../assets/tier/t2.svg'
import tier3Icon from '@/../assets/tier/t3.svg'
import tier4Icon from '@/../assets/tier/t4.svg'
import tier5Icon from '@/../assets/tier/t5.svg'
import {
  getAugmentInfo,
  getChampionById,
  getItemInfo,
  getPerkIcon,
  getPerkInfo,
  getPerkName,
  getPerkStyleIcon,
  getPerkStyleName,
  getQueueName,
  getSpellIcon,
  getSpellInfo,
  getSpellName,
} from '@/lib/assets'
import { lcu } from '@/lib/lcu'
import { type OpggItemBuild, type OpggMode, type OpggPosition, type OpggRuneBuild, type OpggTier } from '@/lib/opgg-api'
import { translate, useI18n } from '@/i18n'
import '@/styles/OpggBuildRecommendationPanel.css'

const MAX_RECOMMENDATION_ROWS = 5
const RANKED_MINI_CREST_BASE = '/fe/lol-static-assets/images/ranked-mini-crests'
const OPGG_TIER_BASE_OPTIONS: Array<{ value: OpggTier; label: string }> = [
  { value: 'all', label: 'All Ranks' },
  { value: 'challenger', label: 'Challenger' },
  { value: 'grandmaster', label: 'Grandmaster' },
  { value: 'master_plus', label: 'Master+' },
  { value: 'master', label: 'Master' },
  { value: 'diamond_plus', label: 'Diamond+' },
  { value: 'diamond', label: 'Diamond' },
  { value: 'emerald_plus', label: 'Emerald+' },
  { value: 'emerald', label: 'Emerald' },
  { value: 'platinum_plus', label: 'Platinum+' },
  { value: 'platinum', label: 'Platinum' },
  { value: 'gold_plus', label: 'Gold+' },
  { value: 'gold', label: 'Gold' },
  { value: 'silver', label: 'Silver' },
  { value: 'bronze', label: 'Bronze' },
  { value: 'iron', label: 'Iron' },
]
const OPGG_TIER_OPTIONS: Array<{ value: OpggTier; label: string; icon?: string }> = OPGG_TIER_BASE_OPTIONS.map((option) => ({
  ...option,
  icon: getOpggTierIcon(option.value),
}))
const OPGG_POSITION_VALUES: OpggPosition[] = ['top', 'jungle', 'mid', 'adc', 'support']

function getOpggTierIcon(tier: OpggTier): string {
  if (tier === 'all' || tier === 'ibsg') return ''
  return `${RANKED_MINI_CREST_BASE}/${tier.replace('_plus', '')}.svg`
}

export interface RecommendationContext {
  championId: number
  queueId: number
  gameVersion: string
  gameMode: string
  position: OpggPosition
}

export interface BuildRecommendation {
  mode: OpggMode
  modeLabel: string
  version: string
  position: OpggPosition
  summary: string[]
  summonerSpells: OpggItemBuild[]
  starterItems: OpggItemBuild[]
  boots: OpggItemBuild[]
  coreItems: OpggItemBuild[]
  prismItems: OpggItemBuild[]
  lastItems: OpggItemBuild[]
  runePages: OpggRuneBuild[]
  matchups: Array<{
    championId: number
    play: number
    win: number
    winRate: number
  }>
  augments: Array<{
    rarity: number
    label?: string
    items: Array<{ id: number; pickRate: number; averagePlace?: number; firstPlace?: number; winRate?: number }>
  }>
  meta?: RecommendationMeta
  warning?: string
}

export interface RecommendationMeta {
  rank: number | null
  previousRank: number | null
  rankDelta: number | null
  totalRank: number | null
  matchCount: number | null
  version: string
  updatedAt: string
}

export interface OpggBuildRecommendationPanelProps {
  context: RecommendationContext
  recommendation: BuildRecommendation | null
  loadError: string
  isLoading: boolean
  selectedTier: OpggTier
  onTierChange: (tier: OpggTier) => void
  onPositionChange: (position: OpggPosition) => void
  onClose: () => void
}

/** Champion name font size range: shrink step by step when it does not fit, and only ellipsize if it still does not fit at the minimum */
const TITLE_NAME_MAX_FONT_SIZE = 18
const TITLE_NAME_MIN_FONT_SIZE = 12

/**
 * Fit the champion name font size to the available width of the title area
 *
 * Observes .sobp-title-text: its width is determined by the title bar flex layout and is unaffected by font size, so it will not cause a
 * ResizeObserver loop; .sobp-title is an absolutely positioned element that shrinks to its content, so it cannot be the observation target.
 */
function useFitTitleFontSize(
  containerRef: RefObject<HTMLElement | null>,
  textRef: RefObject<HTMLElement | null>,
  text: string,
) {
  useLayoutEffect(() => {
    const container = containerRef.current
    const textElement = textRef.current
    if (!container || !textElement) return

    const fit = () => {
      let fontSize = TITLE_NAME_MAX_FONT_SIZE
      textElement.style.fontSize = `${fontSize}px`
      while (fontSize > TITLE_NAME_MIN_FONT_SIZE && textElement.scrollWidth > textElement.clientWidth) {
        fontSize -= 1
        textElement.style.fontSize = `${fontSize}px`
      }
    }

    fit()
    const observer = new ResizeObserver(fit)
    observer.observe(container)
    return () => observer.disconnect()
  }, [containerRef, textRef, text])
}

export function OpggBuildRecommendationPanel({
  context,
  recommendation,
  loadError,
  isLoading,
  selectedTier,
  onTierChange,
  onPositionChange,
  onClose,
}: OpggBuildRecommendationPanelProps) {
  const { t } = useI18n()
  const champion = getChampionById(context.championId)
  const championName = champion ? `${champion.title} ${champion.name}` : t('opgg.unrecognizedChampion')
  const queueText = recommendation?.modeLabel || (context.queueId > 0 ? getQueueName(context.queueId) : t('opgg.unknownQueue'))
  const positionText = recommendation?.position ?? context.position
  const modeTags = [queueText, formatPositionText(positionText)].filter(Boolean).join(' · ')
  const showAugments = isKiwiMode(context) || recommendation?.mode === 'arena'
  const showPositionFilter = supportsPositionFilter(context, recommendation)
  const titleTextRef = useRef<HTMLDivElement>(null)
  const titleNameRef = useRef<HTMLSpanElement>(null)
  useFitTitleFontSize(titleTextRef, titleNameRef, championName)

  return (
    <div className="sobp">
      <div className="sobp-ambient" />

      <header className="sobp-titlebar">
        <div className="sobp-title-main">
          <div className="sobp-champion-ring">
            <img src={`/lol-game-data/assets/v1/champion-icons/${context.championId}.png`} alt="" />
          </div>
          <div className="sobp-title-text" ref={titleTextRef}>
            <div className="sobp-title">
              <span className="sobp-title-mark">❖</span>
              <span className="sobp-title-name" ref={titleNameRef} title={championName}>{championName}</span>
            </div>
            {modeTags && <div className="sobp-mode-tag">{modeTags}</div>}
          </div>
        </div>
        <div className="sobp-title-actions">
          {showPositionFilter && (
            <PositionFilterSelect value={context.position} onChange={onPositionChange} />
          )}
          <TierFilterSelect value={selectedTier} onChange={onTierChange} />
          <TrendMeta meta={recommendation?.meta} />
          <SummaryCards values={recommendation?.summary ?? []} />
        </div>
        <button type="button" className="sobp-close" onClick={onClose} aria-label={t('opgg.close')}>
          ×
        </button>
      </header>

      <main className="sobp-body">
        <div className="sobp-grid">
          <ItemSection title={t('opgg.section.core')} builds={recommendation?.coreItems} itemLimit={3} />
          <RuneSection title={t('opgg.section.runes')} runes={recommendation?.runePages} championName={championName} modeLabel={recommendation?.modeLabel || queueText} />
          <SpellSection title={t('opgg.section.spells')} builds={recommendation?.summonerSpells} limit={MAX_RECOMMENDATION_ROWS} />
        </div>

        <div className="sobp-trend-wrap">
          <LastItemTrendSection title={t('opgg.section.trends')} builds={recommendation?.lastItems} />
        </div>

        <MatchupSection title={t('opgg.section.matchups')} matchups={recommendation?.matchups} />

        {showAugments && <AugmentSection title={t('opgg.section.augments')} groups={recommendation?.augments} winRateFirst={isKiwiMode(context)} />}

        {isLoading && <PanelMessage>{t('opgg.loading')}</PanelMessage>}
        {loadError && <PanelMessage warning>{t('opgg.loadFailed', { error: loadError })}</PanelMessage>}
        {recommendation?.warning && <PanelMessage warning>{recommendation.warning}</PanelMessage>}
        {!isLoading && !loadError && !recommendation && <PanelMessage>{t('opgg.noData')}</PanelMessage>}
      </main>
    </div>
  )
}

function PositionFilterSelect({ value, onChange }: { value: OpggPosition; onChange: (position: OpggPosition) => void }) {
  const { t } = useI18n()
  const normalizedValue = OPGG_POSITION_VALUES.includes(value) ? value : 'mid'

  return (
    <div className="sobp-position-filter" title={t('opgg.position.select')}>
      <SonaSelect
        value={normalizedValue}
        onChange={(nextValue) => onChange(nextValue as OpggPosition)}
        options={OPGG_POSITION_VALUES.map((position) => ({
          value: position,
          label: formatPositionText(position),
        }))}
      />
    </div>
  )
}

function TierFilterSelect({ value, onChange }: { value: OpggTier; onChange: (tier: OpggTier) => void }) {
  return (
    <div className="sobp-tier-filter">
      <SonaSelect
        value={value}
        onChange={(nextValue) => onChange(nextValue as OpggTier)}
        options={OPGG_TIER_OPTIONS}
      />
    </div>
  )
}

function isKiwiMode(context: RecommendationContext): boolean {
  return context.gameMode.toLowerCase() === 'kiwi'
}

function supportsPositionFilter(context: RecommendationContext, recommendation: BuildRecommendation | null): boolean {
  if (recommendation) return recommendation.mode === 'ranked'

  const mode = context.gameMode.toLowerCase()
  return !['aram', 'kiwi', 'cherry', 'arena', 'nexusblitz', 'nexus_blitz', 'urf', 'arurf'].includes(mode)
}

function formatPositionText(position: OpggPosition): string {
  switch (position) {
    case 'top':
      return translate('opgg.position.top')
    case 'jungle':
      return translate('opgg.position.jungle')
    case 'mid':
      return translate('opgg.position.mid')
    case 'adc':
      return translate('opgg.position.adc')
    case 'support':
      return translate('opgg.position.support')
    default:
      return ''
  }
}

function SummaryCards({ values }: { values: string[] }) {
  if (values.length === 0) return null

  return (
    <div className="sobp-summary">
      {values.map((value) => {
        const metric = splitSummaryMetric(value)
        return (
          <div className={`sobp-summary-card sobp-summary-card--${metric.kind}`} key={value}>
            {metric.kind === 'tier'
              ? <TierBadge value={metric.metric} />
              : (
                <>
                  {metric.label && <span className="sobp-summary-label">{metric.label}</span>}
                  <span className="sobp-summary-value">{metric.metric}</span>
                </>
              )}
          </div>
        )
      })}
    </div>
  )
}

function TrendMeta({ meta }: { meta?: RecommendationMeta }) {
  const { t } = useI18n()
  if (!meta) return null

  const trend = getRankTrend(meta.rankDelta)
  const rankText = meta.rank && meta.totalRank ? `${meta.rank}/${meta.totalRank}` : meta.rank ? `#${meta.rank}` : ''
  if (trend.kind === 'unknown' && rankText) {
    return (
      <div className="sobp-meta">
        <div className="sobp-meta-trend sobp-meta-trend--flat">
          <span className="sobp-meta-rank">{rankText}</span>
        </div>
      </div>
    )
  }

  return (
    <div className="sobp-meta">
      <div className={`sobp-meta-trend sobp-meta-trend--${trend.kind}`}>
        <span className="sobp-meta-label">{t('opgg.trend')}</span>
        <span className="sobp-meta-value">{trend.text}</span>
        {rankText && <span className="sobp-meta-rank">{rankText}</span>}
      </div>
    </div>
  )
}

function getRankTrend(delta: number | null): { kind: 'up' | 'down' | 'flat' | 'unknown'; text: string } {
  if (delta == null) return { kind: 'unknown', text: 'N/A' }
  if (delta > 0) return { kind: 'up', text: `↑ ${delta}` }
  if (delta < 0) return { kind: 'down', text: `↓ ${Math.abs(delta)}` }
  return { kind: 'flat', text: 'Unchanged' }
}

function TierBadge({ value }: { value: string }) {
  const tier = Number.parseInt(value.replace(/\D/g, ''), 10)
  const icon = getTierIcon(tier)
  if (!icon) return <span className="sobp-summary-value">{value}</span>

  return <img className="sobp-tier-icon" src={icon} alt={value} title={value} />
}

function getTierIcon(tier: number): string {
  switch (tier) {
    case 1:
      return tier1Icon
    case 2:
      return tier2Icon
    case 3:
      return tier3Icon
    case 4:
      return tier4Icon
    case 5:
      return tier5Icon
    default:
      return ''
  }
}

type SummaryKind = 'win-high' | 'win-low' | 'win-even' | 'pick' | 'tier' | 'rank' | 'default'

function splitSummaryMetric(value: string): { label: string; metric: string; kind: SummaryKind } {
  const parts = value.trim().split(/\s+/)
  if (parts.length < 2) return { label: '', metric: value, kind: getSummaryKind(value) }

  const label = parts.slice(0, -1).join(' ')
  const metric = parts[parts.length - 1]
  if (label.toLowerCase() === 'tier') {
    return { label: '', metric: normalizeTierText(metric), kind: 'tier' }
  }

  return {
    label,
    metric,
    kind: getSummaryKind(value),
  }
}

function normalizeTierText(value: string): string {
  const tier = value.trim().replace(/^tier\s*/i, '')
  return tier ? `T${tier}` : 'T-'
}

function getSummaryKind(value: string): SummaryKind {
  const text = value.toLowerCase()
  if (text.includes('win rate')) {
    const winRate = Number.parseFloat(value.replace(/[^\d.]/g, ''))
    return Number.isFinite(winRate) && winRate > 50 ? 'win-high' : 'win-low'
  }
  if (text.includes('pick rate')) return 'pick'
  if (text.includes('tier')) return 'tier'
  if (text.includes('rank')) return 'rank'
  return 'default'
}

function Section({ title, children, empty = false, emptyText }: { title: string; children: ReactNode; empty?: boolean; emptyText?: string }) {
  const { t } = useI18n()
  return (
    <section className="sobp-section">
      <h3 className="sobp-section-title">
        <span />
        {title}
      </h3>
      <div className="sobp-section-card">
      {empty ? <div className="sobp-empty">{emptyText ?? t('common.noData')}</div> : children}
      </div>
    </section>
  )
}

function ItemSection({ title, builds, itemLimit }: { title: string; builds?: OpggItemBuild[]; itemLimit: number }) {
  const visibleBuilds = builds?.slice(0, MAX_RECOMMENDATION_ROWS) ?? []
  const maxRate = getMaxPickRate(visibleBuilds, 0.15)

  return (
    <Section title={title} empty={visibleBuilds.length === 0}>
      {visibleBuilds.map((build, index) => (
        <div className="sobp-row" key={`${index}-${build.ids.join('-')}`}>
          <div className="sobp-row-main">
            <RankBadge rank={index + 1} />
            <div className="sobp-icons sobp-icons--items">
              {build.ids.slice(0, itemLimit).map((id, itemIndex, ids) => {
                const item = getItemInfo(id)
                return (
                  <span className="sobp-icon-step" key={`${id}-${itemIndex}`}>
                    <BuildIcon src={item.iconPath} title={item.name} description={item.description} price={item.price} size={32} />
                    {itemIndex < ids.length - 1 && <span className="sobp-arrow">▶</span>}
                  </span>
                )
              })}
            </div>
          </div>
          <StatBar value={build.pick_rate} maxRate={maxRate} />
        </div>
      ))}
    </Section>
  )
}

function LastItemTrendSection({ title, builds }: { title: string; builds?: OpggItemBuild[] }) {
  const visibleItems = (builds ?? [])
    .flatMap((build, buildIndex) => build.ids.map((id, itemIndex) => ({
      id,
      key: `${buildIndex}-${itemIndex}-${id}`,
      pickRate: build.pick_rate,
    })))
    .slice(0, 18)

  return (
    <Section title={title} empty={visibleItems.length === 0}>
      <div className="sobp-last-items">
        {visibleItems.map((entry) => {
          const item = getItemInfo(entry.id)
          return (
            <div className="sobp-last-item" key={entry.key}>
              <div className="sobp-last-item-rate">{formatPercent(entry.pickRate)}</div>
              <BuildIcon src={item.iconPath} title={item.name} description={item.description} price={item.price} size={34} />
            </div>
          )
        })}
      </div>
    </Section>
  )
}

function SpellSection({ title, builds, limit }: { title: string; builds?: OpggItemBuild[]; limit: number }) {
  const visibleBuilds = builds?.slice(0, limit) ?? []
  const maxRate = getMaxPickRate(visibleBuilds, 1)

  return (
    <Section title={title} empty={visibleBuilds.length === 0}>
      {visibleBuilds.map((build, index) => (
        <div className="sobp-row" key={`${index}-${build.ids.join('-')}`}>
          <div className="sobp-row-main">
            <RankBadge rank={index + 1} />
            <div className="sobp-icons">
              {[...build.ids].reverse().map((id) => {
                const spell = getSpellInfo(id)
                return <BuildIcon key={id} src={spell.iconPath || getSpellIcon(id)} title={spell.name || getSpellName(id)} description={spell.description} size={32} />
              })}
            </div>
          </div>
          <StatBar value={build.pick_rate} maxRate={maxRate} />
        </div>
      ))}
    </Section>
  )
}

function MatchupSection({ title, matchups }: { title: string; matchups?: BuildRecommendation['matchups'] }) {
  const { t } = useI18n()
  const items = matchups ?? []
  const advantages = [...items]
    .sort((a, b) => b.winRate - a.winRate || b.play - a.play)
    .slice(0, 9)
  const disadvantages = [...items]
    .sort((a, b) => a.winRate - b.winRate || b.play - a.play)
    .slice(0, 9)
  const hasData = advantages.length > 0 || disadvantages.length > 0

  return (
    <div className="sobp-matchup-wrap">
      <Section title={title} empty={!hasData} emptyText={t('opgg.noMatchups')}>
        <div className="sobp-matchup-columns">
          <MatchupGroup title={t('opgg.matchup.advantage')} items={advantages} tone="good" />
          <MatchupGroup title={t('opgg.matchup.disadvantage')} items={disadvantages} tone="bad" />
        </div>
      </Section>
    </div>
  )
}

function MatchupGroup({ title, items, tone }: { title: string; items: BuildRecommendation['matchups']; tone: 'good' | 'bad' }) {
  return (
    <div className="sobp-matchup-group">
      <div className={`sobp-matchup-heading sobp-matchup-heading--${tone}`}>{title}</div>
      <div className="sobp-matchup-list">
        {items.map((item) => {
          const champion = getChampionById(item.championId)
          const championName = champion ? `${champion.title} ${champion.name}` : `Champion ${item.championId}`
          return (
            <div className="sobp-matchup" key={`${tone}-${item.championId}`}>
              <img className="sobp-matchup-icon" src={`/lol-game-data/assets/v1/champion-icons/${item.championId}.png`} alt="" />
              <div className="sobp-matchup-info">
                <span className="sobp-matchup-name" title={championName}>{championName}</span>
                <span className="sobp-matchup-detail">
                  <span className={`sobp-matchup-rate sobp-matchup-rate--${tone}`}>{formatPercent(item.winRate)}</span>
                  <span className="sobp-matchup-play">{item.play.toLocaleString()} matches</span>
                </span>
              </div>
            </div>
          )
        })}
      </div>
    </div>
  )
}

function RuneSection({ title, runes, championName, modeLabel }: { title: string; runes?: OpggRuneBuild[]; championName: string; modeLabel: string }) {
  const { t } = useI18n()
  const visibleRunes = runes?.slice(0, MAX_RECOMMENDATION_ROWS) ?? []
  const maxRate = getMaxRunePickRate(visibleRunes, 0.15)
  const [applyingKey, setApplyingKey] = useState('')
  const [appliedKey, setAppliedKey] = useState('')
  const [applyErrorKey, setApplyErrorKey] = useState('')

  const applyRune = async (rune: OpggRuneBuild, index: number) => {
    const key = `${index}-${rune.id}`
    setApplyingKey(key)
    setAppliedKey('')
    setApplyErrorKey('')

    try {
      const pageName = `${championName} ${modeLabel} - Sona`
      await lcu.applyRunePage({
        name: pageName,
        primaryStyleId: rune.primary_page_id,
        subStyleId: rune.secondary_page_id,
        selectedPerkIds: [
          ...rune.primary_rune_ids,
          ...rune.secondary_rune_ids,
          ...rune.stat_mod_ids,
        ],
      })
      setAppliedKey(key)
      try {
        await lcu.sendChampSelectMessage(t('opgg.chat.runesApplied', { championName, modeLabel }), 'celebration')
      } catch {
        // Ignore when not in champion select or the chat room is not ready
      }
    } catch {
      setApplyErrorKey(key)
    } finally {
      setApplyingKey('')
    }
  }

  return (
    <Section title={title} empty={visibleRunes.length === 0} emptyText={t('opgg.noCustomRunes')}>
      {visibleRunes.map((rune, index) => {
        const applyKey = `${index}-${rune.id}`
        const keystoneId = rune.primary_rune_ids[0] ?? 0
        const keystone = getPerkInfo(keystoneId)
        return (
          <div className="sobp-row" key={`${index}-${rune.primary_rune_ids.join('-')}-${rune.secondary_rune_ids.join('-')}`}>
            <div className="sobp-row-main">
              <RankBadge rank={index + 1} />
              <div className="sobp-runes">
                <div className="sobp-rune-group">
                  <BuildIcon src={keystone.iconPath || getPerkIcon(keystoneId)} title={keystone.name || getPerkName(keystoneId)} description={keystone.description} size={32} border="#c8aa6e" round />
                  <div className="sobp-small-runes">
                    {rune.primary_rune_ids.slice(1, 4).map((id) => {
                      const perk = getPerkInfo(id)
                      return <BuildIcon key={id} src={perk.iconPath || getPerkIcon(id)} title={perk.name || getPerkName(id)} description={perk.description} size={24} round />
                    })}
                  </div>
                </div>
                <span className="sobp-rune-divider" />
                <div className="sobp-rune-group">
                  <BuildIcon src={getPerkStyleIcon(rune.secondary_page_id)} title={getPerkStyleName(rune.secondary_page_id)} size={24} round />
                  {rune.secondary_rune_ids.slice(0, 2).map((id) => {
                    const perk = getPerkInfo(id)
                    return <BuildIcon key={id} src={perk.iconPath || getPerkIcon(id)} title={perk.name || getPerkName(id)} description={perk.description} size={24} round />
                  })}
                </div>
              </div>
            </div>
            <div className="sobp-rune-actions">
              <StatBar value={rune.pick_rate} maxRate={maxRate} />
              <button
                type="button"
                className={`sobp-apply-rune${appliedKey === applyKey ? ' sobp-apply-rune--done' : ''}${applyErrorKey === applyKey ? ' sobp-apply-rune--error' : ''}`}
                disabled={applyingKey === applyKey}
                onClick={(event) => {
                  event.stopPropagation()
                  void applyRune(rune, index)
                }}
              >
                {applyingKey === applyKey ? t('opgg.applying') : appliedKey === applyKey ? t('opgg.applied') : applyErrorKey === applyKey ? t('common.failed') : t('common.apply')}
              </button>
            </div>
          </div>
        )
      })}
    </Section>
  )
}

function AugmentSection({ title, groups, winRateFirst = false }: { title: string; groups?: BuildRecommendation['augments']; winRateFirst?: boolean }) {
  const visibleGroups = groups ?? []

  return (
    <div className="sobp-augment-wrap">
      <Section title={title} empty={visibleGroups.length === 0}>
        {visibleGroups.map((group) => (
          <div className="sobp-augment-group" key={group.rarity}>
            <div className="sobp-augment-rarity">{group.label ?? getAugmentRarityLabel(group.rarity)}</div>
            <div className="sobp-augment-grid">
              {group.items.map((augment) => {
                const info = getAugmentInfo(augment.id)
                const detailText = Number.isFinite(augment.winRate)
                  ? formatAugmentWinRateText(augment, winRateFirst)
                  : `Pick Rate ${formatPercent(augment.pickRate)} · Avg Place ${formatPlace(augment.averagePlace)}`
                return (
                  <div className="sobp-augment" key={augment.id}>
                    <BuildIcon
                      src={info?.iconPath ?? ''}
                      title={info?.name ?? String(augment.id)}
                      description={info?.description ?? ''}
                      subtitle={group.label ?? getAugmentRarityLabel(group.rarity)}
                      size={40}
                      border={getAugmentBorder(info?.rarity)}
                    />
                    <div className="sobp-augment-info">
                      <div className="sobp-augment-name">{info?.name ?? String(augment.id)}</div>
                      <div className="sobp-augment-meta">{detailText}</div>
                    </div>
                  </div>
                )
              })}
            </div>
          </div>
        ))}
      </Section>
    </div>
  )
}

function formatAugmentWinRateText(augment: { pickRate: number; winRate?: number }, winRateFirst: boolean): string {
  const winRateText = `Win Rate ${formatPercent(augment.winRate)}`
  const pickRateText = `Pick Rate ${formatPercent(augment.pickRate)}`
  return winRateFirst ? `${winRateText} · ${pickRateText}` : `${pickRateText} · ${winRateText}`
}

function RankBadge({ rank }: { rank: number }) {
  return <div className={`sobp-rank${rank === 1 ? ' sobp-rank--first' : ''}`}>#{rank}</div>
}

function StatBar({ value, maxRate }: { value?: number; maxRate: number }) {
  const safeValue = Number.isFinite(value) ? (value ?? 0) : 0
  const safeMax = maxRate > 0 ? maxRate : 1
  const width = Math.max(0, Math.min(100, (safeValue / safeMax) * 100))

  return (
    <div className="sobp-stat">
      <span>{formatPercent(value)}</span>
      <div className="sobp-stat-track">
        <div className="sobp-stat-fill" style={{ width: `${width.toFixed(1)}%` }} />
      </div>
    </div>
  )
}

function BuildIcon({
  src,
  title,
  description = '',
  subtitle = '',
  price = 0,
  size,
  border = '#3c2e16',
  round = false,
}: {
  src: string
  title: string
  description?: string
  subtitle?: string
  price?: number
  size: number
  border?: string
  round?: boolean
}) {
  const style = {
    width: size,
    height: size,
    borderColor: border,
    borderRadius: round ? '50%' : 3,
  }

  if (!src) {
    return (
      <IconTooltip title={title} description={description} subtitle={subtitle} price={price} iconSrc={src} border={border}>
        <span className="sobp-icon sobp-icon--missing" style={style}>
          ?
        </span>
      </IconTooltip>
    )
  }

  return (
    <IconTooltip title={title} description={description} subtitle={subtitle} price={price} iconSrc={src} border={border}>
      <img className="sobp-icon" src={src} alt="" style={style} />
    </IconTooltip>
  )
}

interface TooltipPosition {
  left: number
  top: number
  arrowLeft: number
  placement: 'top' | 'bottom'
  ready: boolean
}

function IconTooltip({
  title,
  description,
  subtitle,
  price = 0,
  iconSrc,
  border,
  children,
}: {
  title: string
  description?: string
  subtitle?: string
  price?: number
  iconSrc: string
  border: string
  children: ReactNode
}) {
  const anchorRef = useRef<HTMLSpanElement>(null)
  const tooltipRef = useRef<HTMLDivElement>(null)
  const closeTimerRef = useRef<number | null>(null)
  const [mounted, setMounted] = useState(false)
  const [visible, setVisible] = useState(false)
  const [position, setPosition] = useState<TooltipPosition>({ left: 0, top: 0, arrowLeft: 0, placement: 'top', ready: false })
  const parsedDescription = parseTooltipDescription(description)

  useLayoutEffect(() => {
    if (!mounted || !anchorRef.current || !tooltipRef.current) return

    const margin = 8
    const gap = 10
    const anchor = anchorRef.current.getBoundingClientRect()
    const tooltip = tooltipRef.current.getBoundingClientRect()
    const center = anchor.left + anchor.width / 2
    let left = center - tooltip.width / 2
    left = Math.max(margin, Math.min(left, window.innerWidth - tooltip.width - margin))

    let placement: TooltipPosition['placement'] = 'top'
    let top = anchor.top - tooltip.height - gap
    if (top < margin) {
      placement = 'bottom'
      top = anchor.bottom + gap
    }
    if (top + tooltip.height > window.innerHeight - margin) {
      top = Math.max(margin, window.innerHeight - tooltip.height - margin)
    }

    const arrowLeft = Math.max(14, Math.min(center - left, tooltip.width - 14))
    setPosition({ left, top, arrowLeft, placement, ready: true })

    const frame = requestAnimationFrame(() => setVisible(true))
    return () => cancelAnimationFrame(frame)
  }, [mounted, title, description, subtitle, price])

  const showTooltip = () => {
    if (closeTimerRef.current != null) {
      window.clearTimeout(closeTimerRef.current)
      closeTimerRef.current = null
    }
    setMounted(true)
  }

  const hideTooltip = () => {
    setVisible(false)
    closeTimerRef.current = window.setTimeout(() => {
      setMounted(false)
      closeTimerRef.current = null
    }, 140)
  }

  return (
    <span
      ref={anchorRef}
      className="sobp-icon-tooltip-wrap"
      onMouseEnter={showTooltip}
      onMouseLeave={hideTooltip}
    >
      {children}
      {mounted && createPortal(
        <div
          ref={tooltipRef}
          className={`sobp-official-tooltip sobp-official-tooltip--${position.placement}${position.ready && visible ? ' sobp-official-tooltip--ready' : ''}`}
          style={{
            left: position.left,
            top: position.top,
            ['--sobp-tooltip-arrow-left' as string]: `${position.arrowLeft}px`,
          }}
        >
          <div className="sobp-official-tooltip-head">
            <span className="sobp-official-tooltip-icon" style={{ borderColor: border }}>
              {iconSrc ? <img src={iconSrc} alt="" /> : '?'}
            </span>
            <div className="sobp-official-tooltip-titlebox">
              <div className="sobp-official-tooltip-title">{title}</div>
              {price > 0
                ? (
                  <div className="sobp-official-tooltip-price">
                    <span className="sobp-gold-icon" aria-hidden="true" />
                    <span>{price}</span>
                  </div>
                )
                : subtitle && <div className="sobp-official-tooltip-subtitle">{subtitle}</div>}
            </div>
          </div>
          {(parsedDescription.stats.length > 0 || parsedDescription.effectTitle || parsedDescription.effectBody) && (
            <div className="sobp-official-tooltip-desc">
              {parsedDescription.stats.length > 0 && (
                <div className="sobp-official-tooltip-stats">
                  {parsedDescription.stats.map((line) => <div key={line}>{line}</div>)}
                </div>
              )}
              {(parsedDescription.stats.length > 0 && (parsedDescription.effectTitle || parsedDescription.effectBody)) && (
                <div className="sobp-official-tooltip-separator" />
              )}
              {parsedDescription.effectTitle && <div className="sobp-official-tooltip-effect-title">{parsedDescription.effectTitle}</div>}
              {parsedDescription.effectBody && <div className="sobp-official-tooltip-effect-body">{parsedDescription.effectBody}</div>}
            </div>
          )}
        </div>,
        document.body,
      )}
    </span>
  )
}

function parseTooltipDescription(description = ''): { stats: string[]; effectTitle: string; effectBody: string } {
  const normalized = description.trim()
  if (!normalized) return { stats: [], effectTitle: '', effectBody: '' }

  const blocks = normalized
    .split(/\n\s*\n/)
    .map((block) => block.trim())
    .filter(Boolean)

  if (blocks.length >= 2) {
    const stats = blocks[0].split('\n').map((line) => line.trim()).filter(Boolean)
    const effectLines = blocks.slice(1).join('\n\n').split('\n').map((line) => line.trim()).filter(Boolean)
    return {
      stats,
      effectTitle: effectLines[0] ?? '',
      effectBody: effectLines.slice(1).join('\n'),
    }
  }

  const lines = normalized.split('\n').map((line) => line.trim()).filter(Boolean)
  if (lines.length >= 2 && lines.slice(0, -1).every(isStatLine)) {
    return { stats: lines, effectTitle: '', effectBody: '' }
  }

  return {
    stats: [],
    effectTitle: lines.length > 1 ? lines[0] : '',
    effectBody: lines.length > 1 ? lines.slice(1).join('\n') : lines[0] ?? '',
  }
}

function isStatLine(line: string): boolean {
  return /^[+\d]/.test(line)
}

function PanelMessage({ children, warning = false }: { children: ReactNode; warning?: boolean }) {
  return <div className={`sobp-message${warning ? ' sobp-message--warning' : ''}`}>{children}</div>
}

function getMaxPickRate(builds: OpggItemBuild[], fallback: number): number {
  return Math.max(fallback, ...builds.map((build) => Number.isFinite(build.pick_rate) ? build.pick_rate : 0))
}

function getMaxRunePickRate(runes: OpggRuneBuild[], fallback: number): number {
  return Math.max(fallback, ...runes.map((rune) => Number.isFinite(rune.pick_rate) ? rune.pick_rate : 0))
}

function formatPercent(value: number | undefined): string {
  if (!Number.isFinite(value)) return '-'
  return `${((value ?? 0) * 100).toFixed(1)}%`
}

function formatPlace(value: number | undefined): string {
  if (!Number.isFinite(value)) return '-'
  return `${(value ?? 0).toFixed(2)}`
}

function getAugmentRarityLabel(rarity: number): string {
  if (rarity === 1) return 'Silver'
  if (rarity === 4) return 'Gold'
  if (rarity === 8) return 'Prismatic'
  return `Rarity ${rarity}`
}

function getAugmentBorder(rarity: string | undefined): string {
  if (rarity === 'kPrismatic') return '#b788ff'
  if (rarity === 'kGold') return '#c8aa6e'
  if (rarity === 'kSilver') return '#a09b8c'
  return '#3c2e16'
}
