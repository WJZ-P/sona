/**
 * OP.GG build recommendation core framework
 *
 * Goals:
 * - Only active during ChampSelect
 * - Take over the click event on `.champion-select-ability-previews-show` that appears once a champion is picked
 * - Fetch OP.GG recommendation data based on champion / queue / version context
 */

import { logger } from '@/index'
import { injector } from '@/lib/InjectorManager'
import { createElement } from 'react'
import { flushSync } from 'react-dom'
import { createRoot, type Root } from 'react-dom/client'
import { Modal } from '@/components/ui/Modal'
import { getAllChampions, getAugmentInfo, getChampionById, getItemPrice, getQueue, getQueueName } from '@/lib/assets'
import { OpggBuildRecommendationPanel, type BuildRecommendation, type RecommendationContext } from '@/components/ui/OpggBuildRecommendationPanel'
import { lcu, LcuEventUri, type ChampSelectSession, type ItemSet, type ItemSetBlock, type LCUEventMessage, type RunePage, type RunePagePayload } from '@/lib/lcu'
import { store } from '@/lib/store'
import { aramggApi, type AramggChampionRecommendation, type AramggChampionStatEntry, type AramggCoreItemBuild, type AramggMayhemAugments } from '@/lib/aramgg-api'
import {
  opggApi,
  type OpggAugmentGroup,
  type OpggArenaModeChampion,
  type OpggChampion,
  type OpggMode,
  type OpggNormalModeChampion,
  type OpggPosition,
  type OpggRankedPosition,
  type OpggTier,
  type OpggItemBuild,
} from '@/lib/opgg-api'
import type { GameflowPhase } from '@/types/lcu'
import { translate } from '@/i18n'

const TARGET_SELECTOR = '.toggle-ability-previews-button'
const HIJACK_ATTR = 'data-sona-opgg-build-hijacked'
const PANEL_ID = 'sona-opgg-build-panel'
const IN_GAME_BUILD_BUTTON_ATTR = 'data-sona-opgg-ingame-build'
const DEFAULT_OPGG_TIER: OpggTier = 'master_plus'
const SONA_ITEM_SET_TITLE_PREFIX = '[Sona]'
const HEALTH_POTION_ID = 2003
const ITEM_SET_ASSOCIATED_MAPS = [11, 12, 30]
// Rune pages are read via a 1-second poll (WS events often don't fire, polling is more reliable).
const RUNE_PAGE_POLL_INTERVAL_MS = 1000
const RUNE_APPLY_SUPPRESS_MS = 1500
const SPELL_APPLY_SUPPRESS_MS = 1500
const SMART_LOADOUT_RESTORE_DEBOUNCE_MS = 500
const RUNE_SAVE_CHAT_DEDUPE_MS = 2000
const SELECTABLE_OPGG_TIERS: OpggTier[] = [
  'all',
  'challenger',
  'grandmaster',
  'master_plus',
  'master',
  'diamond_plus',
  'diamond',
  'emerald_plus',
  'emerald',
  'platinum_plus',
  'platinum',
  'gold_plus',
  'gold',
  'silver',
  'bronze',
  'iron',
]
// When the role can't be identified in Normal/Ranked, write all roles in the order "top, mid, jungle, bot, support"
const RANKED_ALL_POSITIONS: OpggPosition[] = ['top', 'mid', 'jungle', 'adc', 'support']
const FALLBACK_OPGG_POSITION: OpggPosition = 'mid'

interface RecommendationCacheEntry {
  key: string
  context: RecommendationContext
  promise: Promise<BuildRecommendation | null>
  data?: BuildRecommendation | null
  error?: string
  updatedAt: number
}

type SmartRuneSnapshot = Pick<RunePagePayload, 'primaryStyleId' | 'subStyleId' | 'selectedPerkIds'>
type SmartSpellSnapshot = { spell1Id: number; spell2Id: number }

interface ObservedSmartRuneSnapshot {
  key: string
  page: SmartRuneSnapshot
}

interface ObservedSmartSpellSnapshot {
  key: string
  spells: SmartSpellSnapshot
}

const MAX_RECOMMENDATION_CACHE_SIZE = 8

let phaseUnsub: (() => void) | null = null
let champSelectUnsub: (() => void) | null = null
let runePagePollTimer: number | null = null
let lastPolledRuneKey = ''
let lastPolledRuneSignature = ''
let lastObservedRuneSnapshot: ObservedSmartRuneSnapshot | null = null
let contextRefreshToken = 0
let championLockPollTimer: number | null = null
let championLockPollAttempts = 0
let injectRegistered = false
let inGameBuildButtonRegistered = false
let currentContext: RecommendationContext = {
  championId: 0,
  queueId: 0,
  gameVersion: '',
  gameMode: '',
  position: 'none',
}
let currentChampionLocked = false
const boundElements: Array<{ el: HTMLElement; handler: EventListener; originalText: string }> = []
const recommendationCache = new Map<string, RecommendationCacheEntry>()
const commonPositionMapCache = new Map<OpggTier, Promise<Map<number, OpggPosition>>>()
let outsideCloseHandler: ((event: MouseEvent) => void) | null = null
let activePanelKey = ''
let panelReactRoot: Root | null = null
let inGameModalRoot: Root | null = null
let inGameModalContainer: HTMLDivElement | null = null
let inGameModalRenderToken = 0
let lastAppliedItemSetKey = ''
let lastAppliedRuneKey = ''
let lastAppliedSpellKey = ''
let suppressRuneSaveUntil = 0
let suppressSpellSaveUntil = 0
let lastAutoAppliedRuneSignature = ''
let smartLoadoutRestoreTimer: number | null = null
let pendingSmartLoadoutContext: RecommendationContext | null = null
let lastObservedSpellKey = ''
let lastObservedSpellSignature = ''
let lastObservedSpellSnapshot: ObservedSmartSpellSnapshot | null = null
let lastRuneSaveChatSignature = ''
let lastRuneSaveChatAt = 0
const itemSetSyncInFlightKeys = new Set<string>()
const runeApplyInFlightKeys = new Set<string>()
const spellApplyInFlightKeys = new Set<string>()
const smartLoadoutFinalSaveInFlightKeys = new Set<string>()
const smartLoadoutFirstSavedRuneKeys = new Set<string>()
const smartLoadoutFirstSavedSpellKeys = new Set<string>()

function getLocalChampionId(session: ChampSelectSession): number {
  const localPlayer = session.myTeam.find((player) => player.cellId === session.localPlayerCellId)
  return localPlayer?.championId ?? 0
}

function getLocalPlayer(session: ChampSelectSession) {
  return session.myTeam.find((player) => player.cellId === session.localPlayerCellId)
}

function isLocalChampionLocked(session: ChampSelectSession): boolean {
  const localPlayer = getLocalPlayer(session)
  if (!localPlayer || localPlayer.championId <= 0) return false

  const localPickActions = session.actions
    .flat(2)
    .filter((action) => action.actorCellId === session.localPlayerCellId && action.type === 'pick')

  if (localPickActions.length === 0) {
    return true
  }

  // ARAM/KIWI can swap champions after the pick action is completed. In that case
  // the completed action may still point to the originally locked champion, while
  // localPlayer.championId has already changed to the swapped champion.
  return localPickActions.some((action) => action.completed)
}

function mapAssignedPosition(position: string | undefined): OpggPosition {
  switch (position?.trim().toLowerCase()) {
    case 'top':
      return 'top'
    case 'jungle':
      return 'jungle'
    case 'middle':
    case 'mid':
      return 'mid'
    case 'bottom':
    case 'bot':
    case 'adc':
      return 'adc'
    case 'utility':
    case 'support':
      return 'support'
    default:
      return 'none'
  }
}

function isRankedQueue(queueId: number): boolean {
  const queue = getQueue(queueId)
  if (typeof queue?.isRanked === 'boolean') return queue.isRanked
  return queueId === 420 || queueId === 440
}

function getPositionPopularity(position: OpggRankedPosition): number {
  const roleRate = Number(position.stats?.role_rate)
  if (Number.isFinite(roleRate)) return roleRate
  const pickRate = Number(position.stats?.pick_rate)
  return Number.isFinite(pickRate) ? pickRate : 0
}

function ensureCommonPositionMap(tier: OpggTier): Promise<Map<number, OpggPosition>> {
  const cached = commonPositionMapCache.get(tier)
  if (cached) return cached

  const promise = opggApi.getChampionsTier({
    region: 'global',
    mode: 'ranked',
    tier,
  }).then((summary) => {
    const positionsByChampion = new Map<number, OpggPosition>()

    for (const champion of summary.data) {
      const rawPositions = (champion as { positions?: unknown }).positions
      if (!Array.isArray(rawPositions)) continue

      const mostCommon = (rawPositions as OpggRankedPosition[])
        .map((position) => ({
          position: mapAssignedPosition(position.name),
          popularity: getPositionPopularity(position),
        }))
        .filter((entry) => entry.position !== 'none')
        .sort((left, right) => right.popularity - left.popularity)[0]

      if (mostCommon) positionsByChampion.set(champion.id, mostCommon.position)
    }

    logger.info('[OPGG] Champion common position table cached → tier=%s, champions=%d', tier, positionsByChampion.size)
    return positionsByChampion
  }).catch((err) => {
    commonPositionMapCache.delete(tier)
    throw err
  })

  commonPositionMapCache.set(tier, promise)
  return promise
}

async function resolveMostCommonPosition(championId: number, tier = getSelectedOpggTier()): Promise<OpggPosition | null> {
  if (championId <= 0) return null

  try {
    const positionsByChampion = await ensureCommonPositionMap(tier)
    return positionsByChampion.get(championId) ?? null
  } catch (err) {
    logger.warn('[OPGG] Failed to fetch common champion positions:', err)
    return null
  }
}

async function resolveInitialRecommendationPosition(options: {
  championId: number
  queueId: number
  gameMode: string
  assignedPosition: OpggPosition
}): Promise<OpggPosition> {
  const probeContext: RecommendationContext = {
    championId: options.championId,
    queueId: options.queueId,
    gameVersion: '',
    gameMode: options.gameMode,
    position: options.assignedPosition,
  }

  if (resolveOpggMode(probeContext) !== 'ranked') return 'none'

  if (isRankedQueue(options.queueId) && options.assignedPosition !== 'none') {
    logger.info('[OPGG] Using ranked assigned position for recommended role → %s', options.assignedPosition)
    return options.assignedPosition
  }

  const mostCommonPosition = await resolveMostCommonPosition(options.championId)
  if (mostCommonPosition) {
    logger.info(
      '[OPGG] Using champion most common position for recommended role → championId=%d, position=%s, queueId=%d',
      options.championId,
      mostCommonPosition,
      options.queueId,
    )
    return mostCommonPosition
  }

  if (options.assignedPosition !== 'none') return options.assignedPosition
  logger.warn('[OPGG] Unable to determine recommended role, falling back to mid → championId=%d', options.championId)
  return FALLBACK_OPGG_POSITION
}

async function resolveGameMode(queueId: number): Promise<string> {
  const queueMode = getQueue(queueId)?.gameMode
  if (queueMode) return queueMode

  const session = await lcu.getGameflowSession().catch(() => null)
  return session?.gameData?.queue?.gameMode || session?.map?.gameMode || ''
}

function resolveOpggMode(context: RecommendationContext): OpggMode {
  const mode = context.gameMode.toLowerCase()
  if (mode === 'aram' || mode === 'kiwi') return 'aram'
  if (mode === 'cherry' || mode === 'arena') return 'arena'
  if (mode === 'nexusblitz' || mode === 'nexus_blitz') return 'nexus_blitz'
  if (mode === 'urf' || mode === 'arurf') return 'urf'
  return 'ranked'
}

function isKiwiMode(context: RecommendationContext): boolean {
  return context.gameMode.toLowerCase() === 'kiwi'
}

/** In Normal/Ranked (opgg ranked) when the role can't be identified, expand into all five roles and write each separately */
function shouldExpandAllPositions(context: RecommendationContext): boolean {
  return resolveOpggMode(context) === 'ranked' && context.position === 'none'
}

function isArenaChampion(data: OpggChampion): data is OpggArenaModeChampion {
  return 'synergies' in data.data
}

function isNormalChampion(data: OpggChampion): data is OpggNormalModeChampion {
  return 'rune_pages' in data.data
}

function getAugmentGroups(data: OpggChampion): OpggAugmentGroup[] {
  return 'augment_group' in data.data && Array.isArray(data.data.augment_group)
    ? data.data.augment_group
    : []
}

function getRecommendationCacheKey(context: RecommendationContext): string {
  const mode = resolveOpggMode(context)
  const position = mode === 'ranked'
    ? (context.position === 'none' ? FALLBACK_OPGG_POSITION : context.position)
    : 'none'
  const tier = getEffectiveOpggTier(context)

  return [
    context.championId,
    context.queueId,
    context.gameMode || 'unknown',
    mode,
    position,
    tier,
    'latest',
  ].join('|')
}

function normalizeOpggTier(value: string): OpggTier {
  return SELECTABLE_OPGG_TIERS.includes(value as OpggTier) ? value as OpggTier : DEFAULT_OPGG_TIER
}

function getSelectedOpggTier(): OpggTier {
  return normalizeOpggTier(store.get('opggBuildRecommendationTier'))
}

function getEffectiveOpggTier(context: RecommendationContext): OpggTier {
  if (isKiwiMode(context)) return 'all'
  return resolveOpggMode(context) === 'arena' ? 'all' : getSelectedOpggTier()
}

function getSmartRuneModeKey(context: RecommendationContext): string | null {
  const rawMode = context.gameMode.toLowerCase()
  const opggMode = resolveOpggMode(context)
  if (rawMode === 'kiwi' || opggMode === 'arena') return null
  return opggMode
}

function getSmartRuneKey(context: RecommendationContext): string | null {
  const modeKey = getSmartRuneModeKey(context)
  if (!modeKey || context.championId <= 0) return null
  return `${context.championId}:${modeKey}`
}

function getSmartSpellModeKey(context: RecommendationContext): string | null {
  const rawMode = context.gameMode.toLowerCase()
  if (rawMode === 'kiwi') return 'kiwi'

  return resolveOpggMode(context)
}

function getSmartSpellKey(context: RecommendationContext): string | null {
  const modeKey = getSmartSpellModeKey(context)
  if (!modeKey || context.championId <= 0) return null
  return `${context.championId}:${modeKey}`
}

function isValidRunePage(page: Pick<RunePagePayload, 'primaryStyleId' | 'subStyleId' | 'selectedPerkIds'>): boolean {
  return page.primaryStyleId > 0
    && page.subStyleId > 0
    && Array.isArray(page.selectedPerkIds)
    && page.selectedPerkIds.length >= 6
}

function isValidSummonerSpells(spells: { spell1Id: number; spell2Id: number }): boolean {
  return spells.spell1Id > 0
    && spells.spell2Id > 0
    && spells.spell1Id !== spells.spell2Id
}

function getSummonerSpellSignature(spells: { spell1Id: number; spell2Id: number }): string {
  return `${spells.spell1Id}:${spells.spell2Id}`
}

function getRunePageSignature(page: Pick<RunePagePayload, 'primaryStyleId' | 'subStyleId' | 'selectedPerkIds'>): string {
  return `${page.primaryStyleId}:${page.subStyleId}:${page.selectedPerkIds.join(',')}`
}

function notifySmartRuneSaved(context: RecommendationContext, runeKey: string, signature: string): void {
  const chatSignature = `${runeKey}|${signature}`
  const now = Date.now()
  if (chatSignature === lastRuneSaveChatSignature && now - lastRuneSaveChatAt < RUNE_SAVE_CHAT_DEDUPE_MS) {
    return
  }

  lastRuneSaveChatSignature = chatSignature
  lastRuneSaveChatAt = now

  const championName = getChampionName(context.championId)
  const modeLabel = getContextModeLabel(context)
  lcu.sendChampSelectMessage(translate('opgg.chat.runesSaved', { championName, modeLabel }), 'celebration').catch((err) => {
    logger.warn('[OPGG] Failed to send smart rune saved chat notice:', err)
  })
}

function rememberSmartRuneSnapshot(runeKey: string, page: SmartRuneSnapshot): void {
  lastObservedRuneSnapshot = {
    key: runeKey,
    page: {
      primaryStyleId: page.primaryStyleId,
      subStyleId: page.subStyleId,
      selectedPerkIds: [...page.selectedPerkIds],
    },
  }
}

function rememberSmartSpellSnapshot(spellKey: string, spells: SmartSpellSnapshot): void {
  lastObservedSpellSnapshot = {
    key: spellKey,
    spells: { ...spells },
  }
}

/**
 * Save the final runes on the first time playing a given "champion + mode".
 * If a valid record already exists, keep the original "update only on user change" policy to avoid overwriting auto-restored content.
 */
function persistMissingSmartRuneSnapshot(
  context: RecommendationContext,
  page: SmartRuneSnapshot,
  reason: string,
): boolean {
  if (!store.get('smartBuildRecommendation') || !isValidRunePage(page)) return false

  const runeKey = getSmartRuneKey(context)
  if (!runeKey) return false

  const pages = { ...store.get('smartRunePages') }
  const existing = pages[runeKey]
  const hasValidExisting = Boolean(existing && isValidRunePage(existing))
  if (hasValidExisting && !smartLoadoutFirstSavedRuneKeys.has(runeKey)) return false

  const previousSignature = hasValidExisting ? getRunePageSignature(existing) : ''
  const signature = getRunePageSignature(page)
  if (previousSignature === signature) return false

  pages[runeKey] = {
    primaryStyleId: page.primaryStyleId,
    subStyleId: page.subStyleId,
    selectedPerkIds: [...page.selectedPerkIds],
    updatedAt: Date.now(),
  }
  store.set('smartRunePages', pages)
  smartLoadoutFirstSavedRuneKeys.add(runeKey)
  lastAppliedRuneKey = runeKey
  logger.info('[OPGG] Saved first smart rune final snapshot → key=%s, reason=%s, signature=%s', runeKey, reason, signature)
  notifySmartRuneSaved(context, runeKey, signature)
  return true
}

/** Save the final summoner spells on the first time playing a given "champion + mode". */
function persistMissingSmartSpellSnapshot(
  context: RecommendationContext,
  spells: SmartSpellSnapshot,
  reason: string,
): boolean {
  if (!store.get('smartBuildRecommendation') || !isValidSummonerSpells(spells)) return false

  const spellKey = getSmartSpellKey(context)
  if (!spellKey) return false

  const allSpells = { ...store.get('smartSummonerSpells') }
  const existing = allSpells[spellKey]
  const hasValidExisting = Boolean(existing && isValidSummonerSpells(existing))
  if (hasValidExisting && !smartLoadoutFirstSavedSpellKeys.has(spellKey)) return false

  const previousSignature = hasValidExisting ? getSummonerSpellSignature(existing) : ''
  const signature = getSummonerSpellSignature(spells)
  if (previousSignature === signature) return false

  allSpells[spellKey] = {
    ...spells,
    updatedAt: Date.now(),
  }
  store.set('smartSummonerSpells', allSpells)
  smartLoadoutFirstSavedSpellKeys.add(spellKey)
  lastAppliedSpellKey = spellKey
  logger.info('[OPGG] Saved first summoner spells final snapshot → key=%s, reason=%s, spells=%s', spellKey, reason, signature)
  return true
}

/** On phase change, persist the last observed snapshot as a sync fallback in case the ChampSelect endpoint is torn down first. */
function persistObservedSmartLoadoutSnapshot(context: RecommendationContext, reason: string): void {
  const runeKey = getSmartRuneKey(context)
  const spellKey = getSmartSpellKey(context)
  let runeSaved = false
  let spellsSaved = false

  if (runeKey && lastObservedRuneSnapshot?.key === runeKey) {
    runeSaved = persistMissingSmartRuneSnapshot(context, lastObservedRuneSnapshot.page, reason)
  }
  if (spellKey && lastObservedSpellSnapshot?.key === spellKey) {
    spellsSaved = persistMissingSmartSpellSnapshot(context, lastObservedSpellSnapshot.spells, reason)
  }

  if (runeSaved || spellsSaved) {
    logger.info('[OPGG] Smart loadout final snapshot persisted → reason=%s, rune=%s, spells=%s', reason, runeSaved, spellsSaved)
  }
}

/**
 * On FINALIZATION / GAME_STARTING, actively read the last valid loadout.
 * Only fills in missing records; existing records continue to be updated by the regular change watcher.
 */
async function persistFinalSmartLoadoutSnapshot(
  session: ChampSelectSession,
  context: RecommendationContext,
  reason: string,
): Promise<void> {
  if (!store.get('smartBuildRecommendation')) return
  if (context.championId <= 0 || !isLocalChampionLocked(session)) return

  const runeKey = getSmartRuneKey(context)
  const spellKey = getSmartSpellKey(context)
  const finalSaveKey = `${runeKey ?? '-'}|${spellKey ?? '-'}`
  if (smartLoadoutFinalSaveInFlightKeys.has(finalSaveKey)) return

  const savedRunes = store.get('smartRunePages')
  const savedSpells = store.get('smartSummonerSpells')
  const needsRune = Boolean(runeKey && (
    smartLoadoutFirstSavedRuneKeys.has(runeKey)
    || !savedRunes[runeKey]
    || !isValidRunePage(savedRunes[runeKey])
  ))
  const needsSpells = Boolean(spellKey && (
    smartLoadoutFirstSavedSpellKeys.has(spellKey)
    || !savedSpells[spellKey]
    || !isValidSummonerSpells(savedSpells[spellKey])
  ))
  if (!needsRune && !needsSpells) return

  smartLoadoutFinalSaveInFlightKeys.add(finalSaveKey)
  try {
    let runeSaved = false
    let spellsSaved = false

    const localPlayer = getLocalPlayer(session)
    if (needsSpells && spellKey && localPlayer) {
      const spells = { spell1Id: localPlayer.spell1Id, spell2Id: localPlayer.spell2Id }
      if (isValidSummonerSpells(spells)) {
        rememberSmartSpellSnapshot(spellKey, spells)
        spellsSaved = persistMissingSmartSpellSnapshot(context, spells, reason)
      }
    }

    if (needsRune && runeKey) {
      let runePage = lastObservedRuneSnapshot?.key === runeKey
        ? lastObservedRuneSnapshot.page
        : null

      if (!runePage) {
        const pages = await lcu.getRunePages()
        const active = getActiveRunePage(pages)
        if (active && isValidRunePage(active)) {
          runePage = {
            primaryStyleId: active.primaryStyleId,
            subStyleId: active.subStyleId,
            selectedPerkIds: [...active.selectedPerkIds],
          }
          rememberSmartRuneSnapshot(runeKey, runePage)
        }
      }

      if (runePage) {
        runeSaved = persistMissingSmartRuneSnapshot(context, runePage, reason)
      }
    }

    if (runeSaved || spellsSaved) {
      logger.info('[OPGG] Smart loadout first final snapshot saved → reason=%s, rune=%s, spells=%s', reason, runeSaved, spellsSaved)
    }
  } catch (err) {
    logger.warn('[OPGG] Failed to save smart loadout final snapshot → reason=%s:', reason, err)
  } finally {
    smartLoadoutFinalSaveInFlightKeys.delete(finalSaveKey)
  }
}

function ensureRecommendationPrefetch(context: RecommendationContext): RecommendationCacheEntry | null {
  if (context.championId <= 0) return null

  const snapshot = { ...context }
  const key = getRecommendationCacheKey(snapshot)
  const cached = recommendationCache.get(key)
  if (cached) return cached

  const entry: RecommendationCacheEntry = {
    key,
    context: snapshot,
    updatedAt: Date.now(),
    promise: Promise.resolve(null),
  }

  entry.promise = loadRecommendation(snapshot)
    .then((data) => {
      entry.data = data
      entry.updatedAt = Date.now()
      logger.info('[OPGG] Build recommendation cache complete → %s', key)
      return data
    })
    .catch((err) => {
      entry.error = err instanceof Error ? err.message : String(err)
      entry.data = null
      entry.updatedAt = Date.now()
      logger.warn('[OPGG] Build recommendation prefetch failed:', err)
      return null
    })

  recommendationCache.set(key, entry)
  trimRecommendationCache()
  logger.info('[OPGG] Starting background build recommendation prefetch → %s', key)
  return entry
}

function trimRecommendationCache() {
  if (recommendationCache.size <= MAX_RECOMMENDATION_CACHE_SIZE) return

  const entries = Array.from(recommendationCache.values())
    .sort((a, b) => a.updatedAt - b.updatedAt)
  for (const entry of entries.slice(0, recommendationCache.size - MAX_RECOMMENDATION_CACHE_SIZE)) {
    recommendationCache.delete(entry.key)
  }
}

function toItemSetEntry(id: number) {
  return {
    id: String(id),
    count: id === HEALTH_POTION_ID ? 2 : 1,
  }
}

function normalizeItemIds(ids: number[]): number[] {
  const seen = new Set<number>()
  const normalized: number[] = []

  for (const id of ids) {
    const itemId = Number(id)
    if (!Number.isFinite(itemId) || itemId <= 0 || seen.has(itemId)) continue
    seen.add(itemId)
    normalized.push(itemId)
  }

  return normalized
}

function flattenItemBuilds(builds: OpggItemBuild[]): number[] {
  return normalizeItemIds(builds.flatMap((build) => build.ids))
}

/** Sort items by total price descending (keep original order for equal prices) */
function sortItemIdsByPriceDesc(itemIds: number[]): number[] {
  return itemIds
    .map((id, index) => ({ id, index, price: getItemPrice(id) }))
    .sort((a, b) => b.price - a.price || a.index - b.index)
    .map((entry) => entry.id)
}

function getItemBuildWinRate(build: OpggItemBuild): number {
  return build.play > 0 ? build.win / build.play : 0
}

function sortItemBuildsByWinRate(builds: OpggItemBuild[]): OpggItemBuild[] {
  return [...builds].sort((a, b) => {
    const winRateDiff = getItemBuildWinRate(b) - getItemBuildWinRate(a)
    return winRateDiff || b.pick_rate - a.pick_rate || b.play - a.play
  })
}

function createItemSetBlock(type: string, itemIds: number[]): ItemSetBlock | null {
  const ids = normalizeItemIds(itemIds)
  if (ids.length === 0) return null

  return {
    type,
    items: ids.map(toItemSetEntry),
  }
}

function appendItemSetBlock(blocks: ItemSetBlock[], type: string, itemIds: number[]): void {
  const block = createItemSetBlock(type, itemIds)
  if (block) blocks.push(block)
}

function buildItemSetBlocks(recommendation: BuildRecommendation): ItemSetBlock[] {
  const blocks: ItemSetBlock[] = []
  const starterItems = sortItemBuildsByWinRate(recommendation.starterItems)
  const boots = sortItemBuildsByWinRate(recommendation.boots)
  const prismItems = sortItemBuildsByWinRate(recommendation.prismItems)
  const coreItems = sortItemBuildsByWinRate(recommendation.coreItems)
  const lastItems = sortItemBuildsByWinRate(recommendation.lastItems)

  starterItems.slice(0, 3).forEach((build, index) => {
    appendItemSetBlock(blocks, `${index + 1}. Starter Items`, build.ids)
  })

  appendItemSetBlock(blocks, `${blocks.length + 1}. Boots`, flattenItemBuilds(boots))

  if (prismItems.length > 0) {
    appendItemSetBlock(blocks, `${blocks.length + 1}. Prismatic Items`, flattenItemBuilds(prismItems))
  }

  coreItems.slice(0, 5).forEach((build, index) => {
    appendItemSetBlock(blocks, `${blocks.length + 1}. Core Items ${index + 1}`, build.ids)
  })

  appendItemSetBlock(blocks, `${blocks.length + 1}. Last Items`, sortItemIdsByPriceDesc(flattenItemBuilds(lastItems)))

  return blocks
}

function getManagedItemSetUid(context: RecommendationContext): string {
  // Include mode + role so each role / mode gets its own item set without overwriting others
  return `sona-${context.championId}-${resolveOpggMode(context)}-${context.position}`
}

function getChampionName(championId: number): string {
  const champion = getChampionById(championId)
  if (!champion) return `Champion ${championId}`

  return [champion.title, champion.name].filter(Boolean).join(' ')
}

function getPositionLabel(position: OpggPosition): string {
  switch (position) {
    case 'top':
      return 'Top'
    case 'jungle':
      return 'Jungle'
    case 'mid':
      return 'Mid'
    case 'adc':
      return 'Bot'
    case 'support':
      return 'Support'
    default:
      return ''
  }
}

function getManagedItemSetTitle(context: RecommendationContext, recommendation: BuildRecommendation): string {
  const championName = getChampionName(context.championId)
  const positionLabel = getPositionLabel(context.position)
  const suffix = positionLabel ? `${recommendation.modeLabel}/${positionLabel}` : recommendation.modeLabel
  return `${SONA_ITEM_SET_TITLE_PREFIX} ${championName} - ${suffix}`
}

function getContextModeLabel(context: RecommendationContext): string {
  const modeLabel = getModeLabel(resolveOpggMode(context), context)
  const positionLabel = getPositionLabel(context.position)
  return positionLabel ? `${modeLabel}/${positionLabel}` : modeLabel
}

function getSmartRunePageName(context: RecommendationContext): string {
  return `${getChampionName(context.championId)} ${getModeLabel(resolveOpggMode(context), context)} - Sona`
}

function createManagedItemSet(context: RecommendationContext, recommendation: BuildRecommendation): ItemSet | null {
  const blocks = buildItemSetBlocks(recommendation)
  if (blocks.length === 0) return null

  return {
    uid: getManagedItemSetUid(context),
    title: getManagedItemSetTitle(context, recommendation),
    type: 'custom',
    mode: 'any',
    map: 'any',
    associatedChampions: [context.championId],
    associatedMaps: ITEM_SET_ASSOCIATED_MAPS,
    blocks,
    preferredItemSlots: [],
    sortrank: 0,
    startedFrom: 'blank',
  }
}

function isSameManagedItemSetContext(itemSet: ItemSet, nextItemSet: ItemSet): boolean {
  // Replace only when uid or title matches exactly; Sona builds for different roles / modes can coexist
  // instead of being wiped wholesale just for sharing the same champion.
  return itemSet.uid === nextItemSet.uid || itemSet.title === nextItemSet.title
}

function areNumberArraysEqual(left: number[], right: number[]): boolean {
  if (left.length !== right.length) return false

  const sortedLeft = [...left].sort((a, b) => a - b)
  const sortedRight = [...right].sort((a, b) => a - b)
  return sortedLeft.every((value, index) => value === sortedRight[index])
}

function areItemSetBlocksEqual(left: ItemSetBlock[], right: ItemSetBlock[]): boolean {
  if (left.length !== right.length) return false

  return left.every((leftBlock, blockIndex) => {
    const rightBlock = right[blockIndex]
    if (!rightBlock || leftBlock.type !== rightBlock.type || leftBlock.items.length !== rightBlock.items.length) {
      return false
    }

    return leftBlock.items.every((leftItem, itemIndex) => {
      const rightItem = rightBlock.items[itemIndex]
      return Boolean(rightItem)
        && String(leftItem.id) === String(rightItem.id)
        && Number(leftItem.count) === Number(rightItem.count)
    })
  })
}

/**
 * Compare the fields that affect recommendation content.
 *
 * LCU / the game client normalize fields such as map, sortrank, and display conditions on blocks,
 * so we can't just JSON.stringify the whole object or the same build would be misidentified as changed.
 */
function isManagedItemSetContentEqual(itemSet: ItemSet, nextItemSet: ItemSet): boolean {
  return itemSet.title === nextItemSet.title
    && itemSet.type === nextItemSet.type
    && itemSet.mode === nextItemSet.mode
    && areNumberArraysEqual(itemSet.associatedChampions ?? [], nextItemSet.associatedChampions)
    && areNumberArraysEqual(itemSet.associatedMaps ?? [], nextItemSet.associatedMaps)
    && areItemSetBlocksEqual(itemSet.blocks ?? [], nextItemSet.blocks)
}

interface ItemSetUpsertPlan {
  itemSets: ItemSet[]
  changed: boolean
  removedDuplicates: number
}

/**
 * Idempotently merge Sona item sets.
 *
 * `/lol-item-sets/.../sets` is a full-package PUT. Even with identical content, the game client will write
 * a new RIOT_ItemSet_N.json to Game/Config/Champions without overwriting old numbered files.
 * So PUT is only allowed on first creation, when recommendation content changes, or when LCU duplicates need cleanup.
 */
function planManagedItemSetUpsert(existingItemSets: ItemSet[], nextItemSets: ItemSet[]): ItemSetUpsertPlan {
  const mergedItemSets: ItemSet[] = []
  const matchedNextIndexes = new Set<number>()
  let changed = false
  let removedDuplicates = 0

  for (const existingItemSet of existingItemSets) {
    const nextIndex = nextItemSets.findIndex((nextItemSet) =>
      isSameManagedItemSetContext(existingItemSet, nextItemSet),
    )

    if (nextIndex < 0) {
      mergedItemSets.push(existingItemSet)
      continue
    }

    // Keep only one copy when the same uid / title appears multiple times in LCU data.
    if (matchedNextIndexes.has(nextIndex)) {
      changed = true
      removedDuplicates += 1
      continue
    }

    matchedNextIndexes.add(nextIndex)
    const nextItemSet = nextItemSets[nextIndex]
    if (isManagedItemSetContentEqual(existingItemSet, nextItemSet)) {
      // Keep the object returned by LCU to avoid pointless rewrites from normalized fields like map / sortrank.
      mergedItemSets.push(existingItemSet)
    } else {
      mergedItemSets.push(nextItemSet)
      changed = true
    }
  }

  nextItemSets.forEach((nextItemSet, index) => {
    if (matchedNextIndexes.has(index)) return
    mergedItemSets.push(nextItemSet)
    changed = true
  })

  return {
    itemSets: mergedItemSets,
    changed,
    removedDuplicates,
  }
}

function isCurrentRecommendationContext(context: RecommendationContext): boolean {
  return currentContext.championId === context.championId
    && currentContext.queueId === context.queueId
    && currentContext.gameMode === context.gameMode
    && currentContext.position === context.position
}

function saveCurrentSmartRunePage(page: RunePage): void {
  if (!store.get('smartBuildRecommendation')) {
    logger.info('[OPGG] Skipping rune save: rune/summoner spell auto-config is off')
    return
  }
  if (currentContext.championId <= 0 || !currentChampionLocked) {
    logger.info('[OPGG] Skipping rune save: champion not locked → championId=%d, locked=%s', currentContext.championId, currentChampionLocked)
    return
  }
  if (page.current === false && page.isActive === false) {
    logger.info('[OPGG] Skipping rune save: not the active rune page → name=%s, current=%s, isActive=%s', page.name, page.current, page.isActive)
    return
  }
  if (!isValidRunePage(page)) {
    logger.info('[OPGG] Skipping rune save: invalid rune page → primaryStyleId=%d, subStyleId=%d, perks=%d', page.primaryStyleId, page.subStyleId, page.selectedPerkIds?.length ?? 0)
    return
  }

  const runeKey = getSmartRuneKey(currentContext)
  if (!runeKey) {
    logger.info('[OPGG] Skipping rune save: could not build runeKey → championId=%d, gameMode=%s', currentContext.championId, currentContext.gameMode || 'unknown')
    return
  }

  const signature = getRunePageSignature(page)
  if (signature === lastAutoAppliedRuneSignature && Date.now() < suppressRuneSaveUntil) {
    logger.info('[OPGG] Skipping rune save: identical to runes auto-restored by Sona → key=%s, signature=%s', runeKey, signature)
    return
  }

  const pages = { ...store.get('smartRunePages') }
  const previous = pages[runeKey]
  const previousSignature = previous ? getRunePageSignature(previous) : ''
  pages[runeKey] = {
    primaryStyleId: page.primaryStyleId,
    subStyleId: page.subStyleId,
    selectedPerkIds: [...page.selectedPerkIds],
    updatedAt: Date.now(),
  }
  store.set('smartRunePages', pages)
  smartLoadoutFirstSavedRuneKeys.delete(runeKey)
  logger.info('[OPGG] Smart runes saved → key=%s, page=%s, signature=%s', runeKey, getSmartRunePageName(currentContext), signature)
  if (previousSignature !== signature) {
    notifySmartRuneSaved(currentContext, runeKey, signature)
  }
}

function saveCurrentSmartSummonerSpells(player: ChampSelectSession['myTeam'][number], context: RecommendationContext): void {
  if (!store.get('smartBuildRecommendation')) return
  if (Date.now() < suppressSpellSaveUntil) return
  if (!currentChampionLocked || context.championId <= 0) return

  const spellKey = getSmartSpellKey(context)
  if (!spellKey) return

  const spells = {
    spell1Id: player.spell1Id,
    spell2Id: player.spell2Id,
  }
  if (!isValidSummonerSpells(spells)) return

  const signature = getSummonerSpellSignature(spells)
  rememberSmartSpellSnapshot(spellKey, spells)
  if (lastObservedSpellKey !== spellKey) {
    lastObservedSpellKey = spellKey
    lastObservedSpellSignature = signature
    return
  }
  if (lastObservedSpellSignature === signature) return

  lastObservedSpellSignature = signature
  const allSpells = { ...store.get('smartSummonerSpells') }
  allSpells[spellKey] = {
    ...spells,
    updatedAt: Date.now(),
  }
  store.set('smartSummonerSpells', allSpells)
  smartLoadoutFirstSavedSpellKeys.delete(spellKey)
  logger.info('[OPGG] Smart summoner spells saved → key=%s, spells=%s', spellKey, signature)
}

function getActiveRunePage(pages: RunePage[]): RunePage | null {
  return pages.find((page) => page.current) ?? pages.find((page) => page.isActive) ?? null
}

async function pollCurrentRunePage(): Promise<void> {
  if (!store.get('smartBuildRecommendation')) return
  if (currentContext.championId <= 0 || !currentChampionLocked) return

  const runeKey = getSmartRuneKey(currentContext)
  if (!runeKey) return

  try {
    const pages = await lcu.getRunePages()
    const active = getActiveRunePage(pages)
    if (!active || !isValidRunePage(active)) return

    const signature = getRunePageSignature(active)
    rememberSmartRuneSnapshot(runeKey, active)

    // On first seeing this champion/mode's rune page, just record a baseline without saving.
    // Otherwise, at the moment of locking (before Sona's auto-restore finishes) the poll would
    // misidentify the "pre-restore old rune page" as a change and overwrite the user's saved smart runes.
    if (runeKey !== lastPolledRuneKey) {
      lastPolledRuneKey = runeKey
      lastPolledRuneSignature = signature
      return
    }

    // Rune page unchanged: skip entirely, no save.
    if (signature === lastPolledRuneSignature) return

    logger.info(
      '[OPGG] Poll detected rune page change → name=%s, id=%s, current=%s, isActive=%s, signature=%s',
      active.name,
      active.id,
      active.current,
      active.isActive,
      signature,
    )
    lastPolledRuneSignature = signature
    saveCurrentSmartRunePage(active)
  } catch (err) {
    logger.debug('[OPGG] Rune page poll failed:', err)
  }
}

function startRunePagePolling(): void {
  if (runePagePollTimer != null) return

  lastPolledRuneKey = ''
  lastPolledRuneSignature = ''
  runePagePollTimer = window.setInterval(() => {
    void pollCurrentRunePage()
  }, RUNE_PAGE_POLL_INTERVAL_MS)
  logger.info('[OPGG] Rune page polling started (reads every %dms)', RUNE_PAGE_POLL_INTERVAL_MS)
}

function stopRunePagePolling(): void {
  if (runePagePollTimer != null) {
    window.clearInterval(runePagePollTimer)
    runePagePollTimer = null
  }
  lastPolledRuneKey = ''
  lastPolledRuneSignature = ''
}

async function upsertRecommendedItemSet(context: RecommendationContext, recommendation: BuildRecommendation): Promise<void> {
  const nextItemSet = createManagedItemSet(context, recommendation)
  if (!nextItemSet) {
    logger.warn('[OPGG] Failed to generate item set: no writable item blocks')
    return
  }

  const summoner = await lcu.getSummonerInfo()
  const wrapper = await lcu.getItemSets(summoner.summonerId)
  const existingItemSets = Array.isArray(wrapper?.itemSets) ? wrapper.itemSets : []
  const plan = planManagedItemSetUpsert(existingItemSets, [nextItemSet])

  if (!plan.changed) {
    logger.info('[OPGG] Auto item set unchanged, skipping write: %s', nextItemSet.title)
    return
  }

  await lcu.putItemSets(summoner.summonerId, {
    accountId: wrapper?.accountId ?? summoner.accountId ?? 0,
    itemSets: plan.itemSets,
    timestamp: Date.now(),
  })

  logger.info(
    '[OPGG] Auto item set synced: %s, blocks=%d, duplicates removed=%d',
    nextItemSet.title,
    nextItemSet.blocks.length,
    plan.removedDuplicates,
  )
  const championName = getChampionName(context.championId)
  lcu.sendChampSelectMessage(translate('opgg.chat.buildReady', { championName }), 'celebration').catch((err) => {
    logger.warn('[OPGG] Failed to send auto item set chat notice:', err)
  })
}

/** Batch-write Sona item sets for multiple roles (read once, filter once, write back once, avoiding read/write races) */
async function upsertRecommendedItemSets(
  items: Array<{ context: RecommendationContext; recommendation: BuildRecommendation }>,
): Promise<void> {
  const nextItemSets = items
    .map(({ context, recommendation }) => createManagedItemSet(context, recommendation))
    .filter((itemSet): itemSet is ItemSet => itemSet != null)

  if (nextItemSets.length === 0) {
    logger.warn('[OPGG] Failed to generate multi-role item sets: no writable item blocks')
    return
  }

  const summoner = await lcu.getSummonerInfo()
  const wrapper = await lcu.getItemSets(summoner.summonerId)
  const existingItemSets = Array.isArray(wrapper?.itemSets) ? wrapper.itemSets : []
  const plan = planManagedItemSetUpsert(existingItemSets, nextItemSets)

  if (!plan.changed) {
    logger.info('[OPGG] Multi-role auto item sets unchanged, skipping write: %s', nextItemSets.map((itemSet) => itemSet.title).join(' | '))
    return
  }

  await lcu.putItemSets(summoner.summonerId, {
    accountId: wrapper?.accountId ?? summoner.accountId ?? 0,
    itemSets: plan.itemSets,
    timestamp: Date.now(),
  })

  logger.info(
    '[OPGG] Multi-role auto item sets synced: %d total, duplicates removed=%d → %s',
    nextItemSets.length,
    plan.removedDuplicates,
    nextItemSets.map((itemSet) => itemSet.title).join(' | '),
  )

  const championName = getChampionName(items[0].context.championId)
  lcu.sendChampSelectMessage(translate('opgg.chat.buildReady', { championName }), 'celebration').catch((err) => {
    logger.warn('[OPGG] Failed to send multi-role auto item set chat notice:', err)
  })
}

/** When the role can't be identified in Normal/Ranked: fetch top, mid, jungle, bot, support concurrently and write each as its own item set */
function syncRankedAllPositionsItemSets(baseContext: RecommendationContext): void {
  const syncKey = `sona-${baseContext.championId}-ranked-all`
  if (lastAppliedItemSetKey === syncKey || itemSetSyncInFlightKeys.has(syncKey)) return

  itemSetSyncInFlightKeys.add(syncKey)

  const entries = RANKED_ALL_POSITIONS.map((position) => {
    const context: RecommendationContext = { ...baseContext, position }
    return { context, entry: ensureRecommendationPrefetch(context) }
  })

  Promise.all(entries.map(({ entry }) => entry?.promise ?? Promise.resolve(null)))
    .then(async (recommendations) => {
      if (!store.get('smartItemSetBuild') || !currentChampionLocked) return
      if (!isCurrentRecommendationContext(baseContext)) return
      if (lastAppliedItemSetKey === syncKey) return

      const items = entries
        .map(({ context }, index) => ({ context, recommendation: recommendations[index] }))
        .filter(
          (item): item is { context: RecommendationContext; recommendation: BuildRecommendation } =>
            Boolean(item.recommendation),
        )

      if (items.length === 0) return

      await upsertRecommendedItemSets(items)
      lastAppliedItemSetKey = syncKey
    })
    .catch((err) => {
      logger.warn('[OPGG] Multi-role auto item set sync failed:', err)
    })
    .finally(() => {
      itemSetSyncInFlightKeys.delete(syncKey)
    })
}

function syncRecommendedItemSetWhenReady(entry: RecommendationCacheEntry): void {
  if (!store.get('smartItemSetBuild')) return
  if (!currentChampionLocked) return

  // In Normal/Ranked with no identified role, expand all five roles instead of only leaving a mid entry
  if (shouldExpandAllPositions(entry.context)) {
    syncRankedAllPositionsItemSets(entry.context)
    return
  }

  const syncKey = getManagedItemSetUid(entry.context)
  if (lastAppliedItemSetKey === syncKey || itemSetSyncInFlightKeys.has(syncKey)) return

  itemSetSyncInFlightKeys.add(syncKey)
  entry.promise
    .then(async (recommendation) => {
      if (!recommendation || !store.get('smartItemSetBuild')) return
      if (!currentChampionLocked) return
      if (!isCurrentRecommendationContext(entry.context)) return
      if (lastAppliedItemSetKey === syncKey) return
      await upsertRecommendedItemSet(entry.context, recommendation)
      lastAppliedItemSetKey = syncKey
    })
    .catch((err) => {
      logger.warn('[OPGG] Auto item set sync failed:', err)
    })
    .finally(() => {
      itemSetSyncInFlightKeys.delete(syncKey)
    })
}

async function applySavedSmartRunePage(context: RecommendationContext): Promise<boolean> {
  if (!store.get('smartBuildRecommendation')) return false
  if (!currentChampionLocked) return false
  if (!isCurrentRecommendationContext(context)) return false

  const runeKey = getSmartRuneKey(context)
  if (!runeKey || lastAppliedRuneKey === runeKey || runeApplyInFlightKeys.has(runeKey)) return false

  const saved = store.get('smartRunePages')[runeKey]
  if (!saved || !isValidRunePage(saved)) return false

  runeApplyInFlightKeys.add(runeKey)
  try {
    lastAutoAppliedRuneSignature = getRunePageSignature(saved)
    suppressRuneSaveUntil = Date.now() + RUNE_APPLY_SUPPRESS_MS
    const pageName = getSmartRunePageName(context)
    await lcu.applyRunePage({
      name: pageName,
      primaryStyleId: saved.primaryStyleId,
      subStyleId: saved.subStyleId,
      selectedPerkIds: [...saved.selectedPerkIds],
    })
    lastAppliedRuneKey = runeKey
    logger.info('[OPGG] Smart runes auto-applied → key=%s, page=%s, signature=%s', runeKey, pageName, lastAutoAppliedRuneSignature)
    return true
  } finally {
    runeApplyInFlightKeys.delete(runeKey)
  }
}

async function applySavedSmartSummonerSpells(context: RecommendationContext): Promise<boolean> {
  if (!store.get('smartBuildRecommendation')) return false
  if (!currentChampionLocked) return false
  if (!isCurrentRecommendationContext(context)) return false

  const spellKey = getSmartSpellKey(context)
  if (!spellKey || lastAppliedSpellKey === spellKey || spellApplyInFlightKeys.has(spellKey)) return false

  const saved = store.get('smartSummonerSpells')[spellKey]
  if (!saved || !isValidSummonerSpells(saved)) return false

  spellApplyInFlightKeys.add(spellKey)
  try {
    suppressSpellSaveUntil = Date.now() + SPELL_APPLY_SUPPRESS_MS
    await lcu.updateMySelection({
      spell1Id: saved.spell1Id,
      spell2Id: saved.spell2Id,
    })

    lastAppliedSpellKey = spellKey
    lastObservedSpellKey = spellKey
    lastObservedSpellSignature = getSummonerSpellSignature(saved)
    logger.info('[OPGG] Summoner spells auto-restored → key=%s, spells=%s', spellKey, lastObservedSpellSignature)
    return true
  } finally {
    spellApplyInFlightKeys.delete(spellKey)
  }
}

async function applySavedSmartLoadout(context: RecommendationContext): Promise<void> {
  const [runeRestored, spellsRestored] = await Promise.all([
    applySavedSmartRunePage(context).catch((err) => {
      logger.warn('[OPGG] Smart rune auto-restore failed:', err)
      return false
    }),
    applySavedSmartSummonerSpells(context).catch((err) => {
      logger.warn('[OPGG] Smart summoner spell auto-restore failed:', err)
      return false
    }),
  ])

  if (!runeRestored && !spellsRestored) return

  const championName = getChampionName(context.championId)
  const modeLabel = getContextModeLabel(context)
  const restoredText = runeRestored && spellsRestored
    ? translate('opgg.restored.runesAndSpells')
    : runeRestored ? translate('opgg.restored.runes') : translate('opgg.restored.spells')

  lcu.sendChampSelectMessage(translate('opgg.chat.restored', { championName, modeLabel, restoredText }), 'celebration').catch((err) => {
    logger.warn('[OPGG] Failed to send smart loadout chat notice:', err)
  })
}

function syncSavedSmartLoadoutWhenReady(context: RecommendationContext): void {
  if (!store.get('smartBuildRecommendation')) return
  if (!currentChampionLocked) return

  pendingSmartLoadoutContext = { ...context }
  if (smartLoadoutRestoreTimer != null) {
    window.clearTimeout(smartLoadoutRestoreTimer)
  }

  smartLoadoutRestoreTimer = window.setTimeout(() => {
    const snapshot = pendingSmartLoadoutContext
    pendingSmartLoadoutContext = null
    smartLoadoutRestoreTimer = null
    if (!snapshot) return

    applySavedSmartLoadout(snapshot).catch((err) => {
      logger.warn('[OPGG] Smart loadout auto-restore failed:', err)
    })
  }, SMART_LOADOUT_RESTORE_DEBOUNCE_MS)
}

function stopChampionLockPolling() {
  if (championLockPollTimer != null) {
    window.clearTimeout(championLockPollTimer)
    championLockPollTimer = null
  }
  championLockPollAttempts = 0
}

function scheduleRefreshWhenChampionLocked(delay = 250) {
  if (championLockPollTimer != null) return

  championLockPollTimer = window.setTimeout(async () => {
    championLockPollTimer = null
    championLockPollAttempts++

    try {
      const phase = await lcu.getGameflowPhase().catch(() => null)
      if (phase !== 'ChampSelect') {
        stopChampionLockPolling()
        return
      }

      const session = await lcu.getChampSelectSession()
      if (isLocalChampionLocked(session)) {
        stopChampionLockPolling()
        await refreshContext(session)
        return
      }
    } catch {
      // ChampSelect session may not be ready immediately after phase changes.
    }

    if (championLockPollAttempts < 600) {
      scheduleRefreshWhenChampionLocked(500)
    } else {
      stopChampionLockPolling()
      logger.warn('[OPGG] Timed out waiting for local champion lock, smart loadout not triggered')
    }
  }, delay)
}

async function refreshContext(session?: ChampSelectSession) {
  const refreshToken = ++contextRefreshToken
  try {
    const currentSession = session ?? await lcu.getChampSelectSession()
    const localPlayer = getLocalPlayer(currentSession)
    const queueId = currentSession.queueId ?? 0
    const championId = localPlayer?.championId ?? getLocalChampionId(currentSession)
    const gameMode = await resolveGameMode(queueId)
    const assignedPosition = mapAssignedPosition(localPlayer?.assignedPosition)
    const position = await resolveInitialRecommendationPosition({
      championId,
      queueId,
      gameMode,
      assignedPosition,
    })
    if (refreshToken !== contextRefreshToken) return

    currentChampionLocked = isLocalChampionLocked(currentSession)
    currentContext = {
      championId,
      queueId,
      gameVersion: currentContext.gameVersion,
      gameMode,
      position,
    }

    if (localPlayer) {
      saveCurrentSmartSummonerSpells(localPlayer, currentContext)
    }

    if (!currentContext.gameVersion) {
      currentContext.gameVersion = await lcu.getGameVersion().catch(() => '')
    }

    logger.info(
      '[OPGG] ChampSelect context refreshed → championId=%d, queueId=%d, gameMode=%s, position=%s, version=%s',
      currentContext.championId,
      currentContext.queueId,
      currentContext.gameMode || 'unknown',
      currentContext.position,
      currentContext.gameVersion || 'unknown',
    )

    if (currentContext.championId > 0) {
      if (store.get('opggBuildRecommendation')) {
        mount()
      } else {
        unmountPanel()
      }
      const cacheEntry = ensureRecommendationPrefetch(currentContext)
      if (cacheEntry && currentChampionLocked) {
        syncRecommendedItemSetWhenReady(cacheEntry)
      }
      if (currentChampionLocked) {
        syncSavedSmartLoadoutWhenReady(currentContext)
        const timerPhase = currentSession.timer?.phase
        if (timerPhase === 'FINALIZATION' || timerPhase === 'GAME_STARTING') {
          void persistFinalSmartLoadoutSnapshot(currentSession, { ...currentContext }, `champ-select:${timerPhase}`)
        }
      }
    } else {
      unmount(false)
    }
  } catch (err) {
    logger.warn('[OPGG] Failed to refresh champ select context:', err)
  }
}

async function loadRecommendation(context: RecommendationContext): Promise<BuildRecommendation | null> {
  if (context.championId <= 0) return null

  const mode = resolveOpggMode(context)
  const position = mode === 'ranked'
    ? (context.position === 'none' ? FALLBACK_OPGG_POSITION : context.position)
    : 'none'
  const tier = getEffectiveOpggTier(context)

  if (isKiwiMode(context)) {
    return loadAramggKiwiRecommendation(context, mode, position, tier)
  }

  const mainChampion = await getChampionWithVersionFallback({
    id: context.championId,
    mode,
    tier,
    position,
  })

  const augmentGroups = getAugmentGroups(mainChampion)

  const normal = isNormalChampion(mainChampion) ? mainChampion : null
  const arena = isArenaChampion(mainChampion) ? mainChampion : null
  const data = mainChampion.data

  return {
    mode,
    modeLabel: getModeLabel(mode, context),
    version: mainChampion.meta.version,
    position,
    summary: getSummaryLines(mainChampion),
    summonerSpells: normal?.data.summoner_spells ?? [],
    starterItems: data.starter_items ?? [],
    boots: data.boots ?? [],
    coreItems: data.core_items ?? [],
    prismItems: arena?.data.prism_items ?? [],
    lastItems: data.last_items ?? [],
    runePages: normal?.data.runes ?? [],
    matchups: normal ? mapOpggMatchups(normal.data.counters) : [],
    augments: mapOpggAugments(augmentGroups),
    meta: getRecommendationMeta(mainChampion),
  }
}

async function loadAramggKiwiRecommendation(
  context: RecommendationContext,
  mode: OpggMode,
  position: OpggPosition,
  tier: OpggTier,
): Promise<BuildRecommendation | null> {
  const [opggChampion, aramgg, mayhemAugments] = await Promise.all([
    getChampionWithVersionFallback({
      id: context.championId,
      mode,
      tier,
      position,
    }).catch((err) => {
      logger.warn('[OPGG] KIWI base build request failed, using ARAM.GG data only:', err)
      return null
    }),
    aramggApi.getChampionRecommendation(context.championId),
    aramggApi.getMayhemAugmentsZhCn().catch((err) => {
      logger.warn('[ARAMGG] Hextech rarity request failed, trying client assets as fallback:', err)
      return {} as AramggMayhemAugments
    }),
  ])

  const normal = opggChampion && isNormalChampion(opggChampion) ? opggChampion : null
  const data = opggChampion?.data
  const aramggCoreItems = mapAramggCoreItemBuilds(aramgg.coreItemBuilds)
  const aramggLastItems = mapAramggItems(aramgg.items)

  // ARAM.GG occasionally fails to parse item data after a page structure update. Hextech mode still
  // prefers its dedicated data, but each empty section must fall back to OP.GG so the generated
  // local build doesn't end up with only boots. Starter items always come from OP.GG since ARAM.GG lacks that section.
  if (aramggCoreItems.length === 0 || aramggLastItems.length === 0) {
    logger.warn(
      '[BuildRecommendation] ARAM.GG item sections empty, falling back to OP.GG: champion=%d core=%d last=%d',
      context.championId,
      aramggCoreItems.length,
      aramggLastItems.length,
    )
  }

  return {
    mode,
    modeLabel: getModeLabel(mode, context),
    version: aramgg.championStats?.version || opggChampion?.meta.version || context.gameVersion || '',
    position,
    summary: getAramggSummaryLines(aramgg),
    summonerSpells: normal?.data.summoner_spells ?? [],
    starterItems: data?.starter_items ?? [],
    boots: data?.boots ?? [],
    coreItems: aramggCoreItems.length > 0 ? aramggCoreItems : (data?.core_items ?? []),
    prismItems: [],
    lastItems: aramggLastItems.length > 0 ? aramggLastItems : (data?.last_items ?? []),
    runePages: [],
    matchups: [],
    augments: mapAramggAugments(aramgg.augments, mayhemAugments),
    meta: undefined,
  }
}

function getAramggSummaryLines(data: AramggChampionRecommendation): string[] {
  const stats = data.championStats
  return [
    `Overall Win Rate ${formatRate(toOptionalNumber(stats?.win_rate))}`,
    `Pick Rate ${formatRate(toOptionalNumber(stats?.pick_rate))}`,
    `Tier ${stats?.tier || '-'}`,
  ]
}

function formatRate(value: number | null): string {
  return value != null && Number.isFinite(value) ? `${(value * 100).toFixed(1)}%` : '-'
}

function toOptionalNumber(value: unknown): number | null {
  if (value == null || value === '') return null
  const numberValue = typeof value === 'number' ? value : Number(value)
  return Number.isFinite(numberValue) ? numberValue : null
}

function toNumber(value: unknown): number {
  const numberValue = typeof value === 'number' ? value : Number(value)
  return Number.isFinite(numberValue) ? numberValue : 0
}

function mapAramggCoreItemBuilds(builds: AramggCoreItemBuild[]): OpggItemBuild[] {
  return builds.map((build) => {
    const play = toNumber(build.games)
    const win = toNumber(build.wins)
    return {
      ids: build.itemIds.split(',').map((id) => Number(id)).filter((id) => Number.isFinite(id) && id > 0),
      win,
      play,
      pick_rate: toNumber(build.pick_rate),
    }
  }).filter((build) => build.ids.length > 0)
}

function mapAramggItems(items: Record<string, AramggChampionStatEntry>): OpggItemBuild[] {
  return Object.entries(items)
    .map(([id, item]) => ({
      ids: [Number(id)].filter((value) => Number.isFinite(value) && value > 0),
      win: toNumber(item.num_win_games),
      play: toNumber(item.num_games),
      pick_rate: toNumber(item.pick_rate),
      tier: Number(item.tier),
    }))
    .filter((item) => item.ids.length > 0)
    .sort((a, b) => {
      const tierDiff = (Number.isFinite(a.tier) ? a.tier : 99) - (Number.isFinite(b.tier) ? b.tier : 99)
      return tierDiff || b.pick_rate - a.pick_rate
    })
    .map(({ tier: _tier, ...item }) => item)
}

function getAugmentRaritySortValue(rarity: number): number {
  if (rarity === 8) return 0
  if (rarity === 4) return 1
  if (rarity === 1) return 2
  return 99
}

function normalizeAugmentRarity(value: unknown): number | null {
  if (typeof value === 'number' && Number.isFinite(value)) return value
  if (typeof value !== 'string') return null

  const normalized = value.toLowerCase()
  if (normalized.includes('prismatic')) return 8
  if (normalized.includes('gold')) return 4
  if (normalized.includes('silver')) return 1

  const numeric = Number(value)
  return Number.isFinite(numeric) ? numeric : null
}

function normalizeMayhemAugmentRarity(value: unknown, mayhemAugments: AramggMayhemAugments): number | null {
  if (typeof value !== 'number' || !Number.isFinite(value)) return normalizeAugmentRarity(value)

  const knownRarities = new Set(Object.values(mayhemAugments).map((augment) => augment.rarity))
  if (knownRarities.has(4) || knownRarities.has(8)) return value

  // Some data dumps use 0/1/2 instead of Riot's 1/4/8 rarity values.
  if (value === 2) return 8
  if (value === 1) return 4
  if (value === 0) return 1
  return value
}

function mapOpggAugments(augmentGroups: OpggAugmentGroup[]): BuildRecommendation['augments'] {
  return augmentGroups
    .map((group) => ({
      rarity: group.rarity,
      items: group.augments.slice(0, 5).map((augment) => ({
        id: augment.id,
        pickRate: augment.pick_rate,
        averagePlace: augment.total_place / Math.max(augment.play, 1),
        firstPlace: augment.first_place / Math.max(augment.play, 1),
      })),
    }))
    .sort((a, b) => getAugmentRaritySortValue(a.rarity) - getAugmentRaritySortValue(b.rarity))
}

function getAramggAugmentRarity(augmentId: number, mayhemAugments: AramggMayhemAugments): number | null {
  return normalizeAugmentRarity(getAugmentInfo(augmentId)?.rarity)
    ?? normalizeMayhemAugmentRarity(mayhemAugments[String(augmentId)]?.rarity, mayhemAugments)
}

function mapOpggMatchups(counters: NonNullable<OpggNormalModeChampion['data']['counters']>): BuildRecommendation['matchups'] {
  return counters
    .map((counter) => ({
      championId: counter.champion_id,
      play: counter.play,
      win: counter.win,
      winRate: counter.play > 0 ? counter.win / counter.play : 0,
    }))
    .filter((counter) => counter.championId > 0 && counter.play > 0)
}

function mapAramggAugments(augments: Record<string, AramggChampionStatEntry>, mayhemAugments: AramggMayhemAugments): BuildRecommendation['augments'] {
  const groups = new Map<number, Array<{ id: number; pickRate: number; winRate: number }>>()

  Object.entries(augments).forEach(([id, augment]) => {
    const augmentId = Number(id)
    const rarity = getAramggAugmentRarity(augmentId, mayhemAugments)
    if (!Number.isFinite(augmentId) || rarity == null) return

    const items = groups.get(rarity) ?? []
    items.push({
      id: augmentId,
      pickRate: toNumber(augment.pick_rate),
      winRate: toNumber(augment.win_rate),
    })
    groups.set(rarity, items)
  })

  return Array.from(groups.entries())
    .sort(([a], [b]) => getAugmentRaritySortValue(a) - getAugmentRaritySortValue(b))
    .map(([rarity, items]) => ({
      rarity,
      items: items
        .sort((a, b) => b.winRate - a.winRate || b.pickRate - a.pickRate)
        .slice(0, 5)
        .map((augment) => ({
          id: augment.id,
          pickRate: augment.pickRate,
          winRate: augment.winRate,
        })),
    }))
}

function getRecommendationMeta(champion: OpggChampion): BuildRecommendation['meta'] {
  const stats = champion.data.summary.average_stats
  const tierData = 'tier_data' in stats ? stats.tier_data : undefined
  const rank = tierData?.rank && tierData.rank > 0 ? tierData.rank : stats.rank > 0 ? stats.rank : null
  const previousRank = tierData?.rank_prev && tierData.rank_prev > 0 ? tierData.rank_prev : null
  const totalRank = getAllChampions().length || null

  return {
    rank,
    previousRank,
    // Lower rank number is stronger: moving from #80 to #60 counts as a gain of 20.
    rankDelta: rank != null && previousRank != null ? previousRank - rank : null,
    totalRank,
    matchCount: champion.meta.match_count ?? null,
    version: champion.meta.version,
    updatedAt: champion.meta.analyzed_at ?? champion.meta.cached_at ?? '',
  }
}

async function getChampionWithVersionFallback(options: {
  id: number
  mode: OpggMode
  tier: OpggTier
  position?: OpggPosition
  version?: string
}): Promise<OpggChampion> {
  try {
    return await opggApi.getChampion({ ...options, region: 'global' })
  } catch (err) {
    if (!options.version) throw err
    logger.warn('[OPGG] Request for version %s failed, falling back to OP.GG latest version:', options.version, err)
    return opggApi.getChampion({ ...options, region: 'global', version: undefined })
  }
}

function getModeLabel(mode: OpggMode, context: RecommendationContext): string {
  const queueName = context.queueId > 0 ? getQueueName(context.queueId) : ''
  if (isKiwiMode(context)) return queueName || 'Hextech ARAM'
  if (queueName) return queueName
  switch (mode) {
    case 'aram':
      return 'ARAM'
    case 'arena':
      return 'Arena'
    case 'urf':
      return 'URF'
    case 'nexus_blitz':
      return 'Nexus Blitz'
    default:
      return "Summoner's Rift"
  }
}

function getSummaryLines(champion: OpggChampion): string[] {
  if (isArenaChampion(champion)) {
    const stats = champion.data.summary.average_stats
    return [
      `Rank #${stats.rank || '-'}`,
      `Tier ${stats.tier || '-'}`,
      `Pick Rate ${(stats.pick_rate * 100).toFixed(1)}%`,
    ]
  }

  const stats = champion.data.summary.average_stats
  return [
    `Overall Win Rate ${(stats.win_rate * 100).toFixed(1)}%`,
    `Pick Rate ${(stats.pick_rate * 100).toFixed(1)}%`,
    `Tier ${stats.tier || '-'}`,
  ]
}

function closePanel() {
  if (panelReactRoot) {
    panelReactRoot.unmount()
    panelReactRoot = null
  }
  document.getElementById(PANEL_ID)?.remove()
  activePanelKey = ''
  if (outsideCloseHandler) {
    document.removeEventListener('mousedown', outsideCloseHandler, true)
    outsideCloseHandler = null
  }
}

function closeInGameBuildRecommendationModal() {
  if (!inGameModalRoot) return

  const close = () => closeInGameBuildRecommendationModal()
  inGameModalRoot.render(
    createElement(Modal, {
      open: false,
      onClose: close,
      width: 1120,
      height: 700,
      closable: false,
      children: createElement('div'),
    }),
  )

  window.setTimeout(() => {
    if (inGameModalRoot) {
      inGameModalRoot.unmount()
      inGameModalRoot = null
    }
    if (inGameModalContainer) {
      inGameModalContainer.remove()
      inGameModalContainer = null
    }
  }, 240)
}

function cleanupInGameBuildRecommendationModal() {
  if (inGameModalRoot) {
    inGameModalRoot.unmount()
    inGameModalRoot = null
  }
  if (inGameModalContainer) {
    inGameModalContainer.remove()
    inGameModalContainer = null
  }
}

function renderInGameBuildRecommendationModal(
  context: RecommendationContext,
  cacheEntry: RecommendationCacheEntry | null,
  token: number,
) {
  if (!inGameModalContainer) {
    inGameModalContainer = document.createElement('div')
    inGameModalContainer.id = 'sona-opgg-ingame-modal-root'
    document.body.appendChild(inGameModalContainer)
    inGameModalRoot = createRoot(inGameModalContainer)
  }

  const recommendation = cacheEntry?.data ?? null
  const loadError = cacheEntry?.error ?? ''
  const isLoading = Boolean(cacheEntry && cacheEntry.data === undefined && !cacheEntry.error)
  const close = () => closeInGameBuildRecommendationModal()
  const handleTierChange = (tier: OpggTier) => {
    const nextTier = normalizeOpggTier(tier)
    store.set('opggBuildRecommendationTier', nextTier)
    recommendationCache.delete(getRecommendationCacheKey(context))
    const nextEntry = ensureRecommendationPrefetch(context)
    const nextToken = ++inGameModalRenderToken
    renderInGameBuildRecommendationModal(context, nextEntry, nextToken)
    scheduleInGameModalRefresh(context, nextEntry, nextToken)
  }
  const handlePositionChange = (position: OpggPosition) => {
    const nextPosition = mapAssignedPosition(position)
    if (nextPosition === 'none' || nextPosition === context.position) return

    const nextContext = { ...context, position: nextPosition }
    currentContext = { ...nextContext }
    const nextEntry = ensureRecommendationPrefetch(nextContext)
    if (nextEntry && currentChampionLocked) syncRecommendedItemSetWhenReady(nextEntry)
    const nextToken = ++inGameModalRenderToken
    renderInGameBuildRecommendationModal(nextContext, nextEntry, nextToken)
    scheduleInGameModalRefresh(nextContext, nextEntry, nextToken)
  }

  inGameModalRoot!.render(
    createElement(Modal, {
      open: true,
      onClose: close,
      width: 1120,
      height: 700,
      closable: false,
      children: createElement('div', { className: 'sona-opgg-modal-content' },
        createElement(OpggBuildRecommendationPanel, {
          context,
          recommendation,
          loadError,
          isLoading,
          selectedTier: getSelectedOpggTier(),
          onTierChange: handleTierChange,
          onPositionChange: handlePositionChange,
          onClose: close,
        }),
      ),
    }),
  )

  scheduleInGameModalRefresh(context, cacheEntry, token)
}

function scheduleInGameModalRefresh(
  context: RecommendationContext,
  cacheEntry: RecommendationCacheEntry | null,
  token: number,
) {
  if (!cacheEntry || cacheEntry.data !== undefined || cacheEntry.error) return

  cacheEntry.promise.then(() => {
    if (token !== inGameModalRenderToken || !inGameModalRoot) return
    renderInGameBuildRecommendationModal(context, cacheEntry, token)
  }).catch(() => {
    if (token !== inGameModalRenderToken || !inGameModalRoot) return
    renderInGameBuildRecommendationModal(context, cacheEntry, token)
  })
}

async function resolveInGameRecommendationContext(): Promise<RecommendationContext> {
  const [session, summoner] = await Promise.all([
    lcu.getGameflowSession(),
    lcu.getSummonerInfo(),
  ])

  const selection = session.gameData?.playerChampionSelections?.find((item) => item.puuid === summoner.puuid)
  const players = [
    ...(session.gameData?.teamOne ?? []),
    ...(session.gameData?.teamTwo ?? []),
  ]
  const player = players.find((item) => item.puuid === summoner.puuid || item.obfuscatedPuuid === summoner.puuid)
  const championId = selection?.championId || player?.championId || currentContext.championId

  if (!championId) {
    throw new Error('Unable to identify the current champion')
  }

  const queueId = session.gameData?.queue?.id ?? currentContext.queueId
  const gameMode = session.gameData?.queue?.gameMode || session.map?.gameMode || currentContext.gameMode
  const assignedPosition = mapAssignedPosition(player?.selectedPosition || player?.selectedRole || currentContext.position)
  const position = await resolveInitialRecommendationPosition({
    championId,
    queueId,
    gameMode,
    assignedPosition,
  })

  return {
    championId,
    queueId,
    gameVersion: currentContext.gameVersion || await lcu.getGameVersion().catch(() => ''),
    gameMode,
    position,
  }
}

export async function showOpggBuildRecommendationModal() {
  const context = await resolveInGameRecommendationContext()
  currentContext = { ...context }
  const cacheEntry = ensureRecommendationPrefetch(context)
  const token = ++inGameModalRenderToken
  renderInGameBuildRecommendationModal(context, cacheEntry, token)
}

async function openRecommendationPanel(anchor: HTMLElement, contextOverride?: RecommendationContext) {
  if (contextOverride) {
    currentContext = { ...contextOverride }
  } else if (currentContext.championId <= 0) {
    await refreshContext()
  } else {
    void refreshContext()
  }

  const context = contextOverride ? { ...contextOverride } : { ...currentContext }
  const cacheEntry = ensureRecommendationPrefetch(context)
  const recommendation = cacheEntry?.data ?? null
  const loadError = cacheEntry?.error ?? ''
  const isLoading = Boolean(cacheEntry && cacheEntry.data === undefined && !cacheEntry.error)

  closePanel()
  activePanelKey = cacheEntry?.key ?? ''

  const manager = document.getElementById('lol-uikit-layer-manager-wrapper') ?? document.body
  const root = document.createElement('div')
  root.id = PANEL_ID
  root.style.cssText = [
    'position:fixed',
    'inset:0',
    'z-index:19002',
    'width:0',
    'height:0',
    'overflow:visible',
    'pointer-events:none',
  ].join(';')

  const container = document.createElement('div')
  container.style.cssText = [
    'position:absolute',
    'opacity:0',
    'visibility:hidden',
    'pointer-events:auto',
    'transition:opacity 0.16s ease-out',
  ].join(';')
  root.appendChild(container)

  const tooltip = document.createElement('lol-uikit-tooltip')
  tooltip.setAttribute('data-tooltip-position', 'top')
  container.appendChild(tooltip)

  const view = document.createElement('div')
  view.style.cssText = [
    'width:1060px',
    'max-width:calc(100vw - 56px)',
    'background:#010a13',
    'direction:ltr',
    'color:#a09b8c',
    'font-family:var(--font-body), -apple-system, BlinkMacSystemFont, Segoe UI, sans-serif',
    '-webkit-font-smoothing:subpixel-antialiased',
    'font-size:12px',
    'font-weight:400',
    'letter-spacing:.025em',
    'line-height:16px',
  ].join(';')
  tooltip.appendChild(view)

  const reactRoot = createRoot(view)
  panelReactRoot = reactRoot
  const handleTierChange = (tier: OpggTier) => {
    const nextTier = normalizeOpggTier(tier)
    store.set('opggBuildRecommendationTier', nextTier)
    recommendationCache.delete(getRecommendationCacheKey(context))
    const cacheEntry = ensureRecommendationPrefetch(context)
    if (cacheEntry) syncRecommendedItemSetWhenReady(cacheEntry)
    void openRecommendationPanel(anchor, context)
  }
  const handlePositionChange = (position: OpggPosition) => {
    const nextPosition = mapAssignedPosition(position)
    if (nextPosition === 'none' || nextPosition === context.position) return

    const nextContext = { ...context, position: nextPosition }
    currentContext = { ...nextContext }
    const nextEntry = ensureRecommendationPrefetch(nextContext)
    if (nextEntry && currentChampionLocked) syncRecommendedItemSetWhenReady(nextEntry)
    void openRecommendationPanel(anchor, nextContext)
  }

  renderRecommendationPanel(
    reactRoot,
    context,
    recommendation,
    loadError,
    isLoading,
    getSelectedOpggTier(),
    handleTierChange,
    handlePositionChange,
  )
  manager.appendChild(root)

  const rect = anchor.getBoundingClientRect()
  const width = container.offsetWidth
  const height = container.offsetHeight
  const margin = 8
  const left = Math.max(20, Math.min(rect.left + rect.width / 2 - width / 2, window.innerWidth - width - 20))
  const top = Math.max(20, rect.top - height - margin)

  container.style.left = `${left}px`
  container.style.top = `${top}px`
  container.style.visibility = 'visible'
  container.style.opacity = '1'

  outsideCloseHandler = (event: MouseEvent) => {
    const target = event.target as Node
    if (!root.contains(target) && !anchor.contains(target)) {
      closePanel()
    }
  }
  requestAnimationFrame(() => {
    if (outsideCloseHandler) document.addEventListener('mousedown', outsideCloseHandler, true)
  })

  if (cacheEntry && isLoading) {
    cacheEntry.promise.then(() => {
      if (document.getElementById(PANEL_ID) !== root || activePanelKey !== cacheEntry.key || panelReactRoot !== reactRoot) return

      renderRecommendationPanel(
        reactRoot,
        cacheEntry.context,
        cacheEntry.data ?? null,
        cacheEntry.error ?? '',
        false,
        getSelectedOpggTier(),
        handleTierChange,
        handlePositionChange,
      )

      const updatedRect = anchor.getBoundingClientRect()
      const updatedWidth = container.offsetWidth
      const updatedHeight = container.offsetHeight
      const updatedLeft = Math.max(20, Math.min(updatedRect.left + updatedRect.width / 2 - updatedWidth / 2, window.innerWidth - updatedWidth - 20))
      const updatedTop = Math.max(20, updatedRect.top - updatedHeight - margin)
      container.style.left = `${updatedLeft}px`
      container.style.top = `${updatedTop}px`
    })
  }
}

export async function openOpggBuildRecommendationDebugPanel(
  anchor: HTMLElement,
  championId = 68,
  contextOverride: Partial<Omit<RecommendationContext, 'championId' | 'gameVersion'>> = {},
) {
  const gameVersion = await lcu.getGameVersion().catch(() => currentContext.gameVersion)
  await openRecommendationPanel(anchor, {
    championId,
    queueId: contextOverride.queueId ?? 3100,
    gameVersion,
    gameMode: contextOverride.gameMode ?? 'KIWI',
    position: contextOverride.position ?? 'none',
  })
}

function renderRecommendationPanel(
  root: Root,
  context: RecommendationContext,
  recommendation: BuildRecommendation | null,
  loadError: string,
  isLoading: boolean,
  selectedTier: OpggTier,
  onTierChange: (tier: OpggTier) => void,
  onPositionChange: (position: OpggPosition) => void,
): void {
  flushSync(() => {
    root.render(createElement(OpggBuildRecommendationPanel, {
      context,
      recommendation,
      loadError,
      isLoading,
      selectedTier,
      onTierChange,
      onPositionChange,
      onClose: closePanel,
    }))
  })
}

function tryHijackAbilityPreviewPanel(): boolean {
  const targets = document.querySelectorAll(`${TARGET_SELECTOR}:not([${HIJACK_ATTR}])`)
  if (targets.length === 0) {
    logger.info('[OPGG] Ability preview panel element not found')
    return false
  }

  targets.forEach((target) => {
    if (!(target instanceof HTMLElement)) return
    const originalText = target.innerText

    const handler = (event: Event) => {
      event.stopPropagation()
      event.stopImmediatePropagation()
      event.preventDefault()
      if (document.getElementById(PANEL_ID)) {
        closePanel()
        return
      }
      openRecommendationPanel(target)
    }

    target.setAttribute(HIJACK_ATTR, 'true')
    target.innerText = 'Build Recommendation'
    target.style.cursor = 'pointer'
    target.addEventListener('click', handler, true)
    boundElements.push({ el: target, handler, originalText })
  })

  logger.info('[OPGG] Took over ability preview panel clicks → %d elements', targets.length)
  return true
}

function tryInjectInGameBuildButton(): boolean {
  const container = document.querySelector('.game-in-progress-container')
  if (!container) return false

  if (container.querySelector(`[${IN_GAME_BUILD_BUTTON_ATTR}]`)) return true

  const btn = document.createElement('lol-uikit-flat-button')
  btn.setAttribute(IN_GAME_BUILD_BUTTON_ATTR, 'true')
  btn.textContent = 'Build Recommendation'
  // Layout (display / spacing) is handled in inject.css; the two buttons may be injected in either order

  btn.addEventListener('click', (event) => {
    event.stopPropagation()
    event.preventDefault()
    showOpggBuildRecommendationModal().catch((err) => {
      logger.warn('[OPGG] Failed to open in-game build recommendation modal:', err)
      if (typeof Toast !== 'undefined') {
        Toast.error('Failed to open build recommendations. Please try again later.')
      }
    })
  })

  const gameAnalysisBtn = container.querySelector('[data-sona-game-analysis]')
  if (gameAnalysisBtn?.parentElement === container) {
    gameAnalysisBtn.insertAdjacentElement('afterend', btn)
  } else {
    container.appendChild(btn)
  }

  logger.info('[OPGG] In-game build recommendation button injected ✓')
  return true
}

function registerInGameBuildButton() {
  if (inGameBuildButtonRegistered) return

  injector.register(tryInjectInGameBuildButton)
  inGameBuildButtonRegistered = true
}

function unregisterInGameBuildButton() {
  if (inGameBuildButtonRegistered) {
    injector.unregister(tryInjectInGameBuildButton)
    inGameBuildButtonRegistered = false
  }

  document.querySelectorAll(`[${IN_GAME_BUILD_BUTTON_ATTR}]`).forEach((element) => element.remove())
  cleanupInGameBuildRecommendationModal()
}

function mount() {
  if (!injectRegistered) {
    injector.register(tryHijackAbilityPreviewPanel)
    injectRegistered = true
    logger.info('[OPGG] Local champion detected, taking over ability preview entry')
  }
}

function unmountPanel() {
  if (injectRegistered) {
    injector.unregister(tryHijackAbilityPreviewPanel)
    injectRegistered = false
  }

  for (const { el, handler, originalText } of boundElements) {
    el.removeEventListener('click', handler, true)
    el.removeAttribute(HIJACK_ATTR)
    el.innerText = originalText
    el.style.cursor = ''
  }
  boundElements.length = 0
  closePanel()
}

function unmount(resetContext = true) {
  contextRefreshToken += 1
  stopChampionLockPolling()
  stopRunePagePolling()
  unmountPanel()
  if (resetContext) {
    currentContext = {
      championId: 0,
      queueId: 0,
      gameVersion: currentContext.gameVersion,
      gameMode: '',
      position: 'none',
    }
  }
  currentChampionLocked = false
  lastAppliedItemSetKey = ''
  lastAppliedRuneKey = ''
  lastAppliedSpellKey = ''
  lastAutoAppliedRuneSignature = ''
  suppressRuneSaveUntil = 0
  suppressSpellSaveUntil = 0
  if (smartLoadoutRestoreTimer != null) {
    window.clearTimeout(smartLoadoutRestoreTimer)
    smartLoadoutRestoreTimer = null
  }
  pendingSmartLoadoutContext = null
  lastObservedSpellKey = ''
  lastObservedSpellSignature = ''
  lastObservedRuneSnapshot = null
  lastObservedSpellSnapshot = null
  lastRuneSaveChatSignature = ''
  lastRuneSaveChatAt = 0
  itemSetSyncInFlightKeys.clear()
  runeApplyInFlightKeys.clear()
  spellApplyInFlightKeys.clear()
  smartLoadoutFinalSaveInFlightKeys.clear()
  smartLoadoutFirstSavedRuneKeys.clear()
  smartLoadoutFirstSavedSpellKeys.clear()
}

function startOpggListeners() {
  if (phaseUnsub) return

  phaseUnsub = lcu.observe(LcuEventUri.GAMEFLOW_PHASE_CHANGE, (event: LCUEventMessage) => {
    const phase = event.data as GameflowPhase
    if ((phase === 'GameStart' || phase === 'InProgress') && currentChampionLocked && currentContext.championId > 0) {
      persistObservedSmartLoadoutSnapshot({ ...currentContext }, `gameflow:${phase}`)
    }

    if (phase === 'ChampSelect') {
      unregisterInGameBuildButton()
      logger.info('[OPGG] Entered ChampSelect, waiting for local champion lock')
      startRunePagePolling()
      scheduleRefreshWhenChampionLocked()
    } else if (phase === 'InProgress') {
      unmount()
      registerInGameBuildButton()
    } else {
      unregisterInGameBuildButton()
      unmount()
    }
  })

  champSelectUnsub = lcu.observe(LcuEventUri.CHAMP_SELECT, (event: LCUEventMessage) => {
    if (event.eventType !== 'Create' && event.eventType !== 'Update') return
    const session = event.data as ChampSelectSession
    if (isLocalChampionLocked(session)) {
      stopChampionLockPolling()
      refreshContext(session)
    } else {
      scheduleRefreshWhenChampionLocked(500)
    }
  })

  lcu.getGameflowPhase().then((phase) => {
    if (phase === 'ChampSelect') {
      startRunePagePolling()
      scheduleRefreshWhenChampionLocked()
    } else if (phase === 'InProgress') {
      registerInGameBuildButton()
    }
  }).catch(() => { /* ignore */ })

  logger.info('[OPGG] Build recommendation takeover enabled ✓')
}

export function updateOpggBuildRecommendation(enabled: boolean) {
  if (enabled && !phaseUnsub) {
    startOpggListeners()
  } else if (enabled && phaseUnsub) {
    lcu.getGameflowPhase().then((phase) => {
      if (phase === 'ChampSelect') {
        scheduleRefreshWhenChampionLocked()
      } else if (phase === 'InProgress') {
        registerInGameBuildButton()
      }
    }).catch(() => { /* ignore */ })
  } else if (!enabled) {
    if (!phaseUnsub) return

    phaseUnsub()
    phaseUnsub = null
    unregisterInGameBuildButton()
    if (champSelectUnsub) {
      champSelectUnsub()
      champSelectUnsub = null
    }
    unmount()
    logger.info('[OPGG] Build recommendation takeover disabled')
  }
}
