/**
 * Global game asset maps
 *
 * Dynamically fetches item / summoner spell / queue / map mappings via LCU JSON endpoints.
 * initAssets() is called from load() in index.tsx during initialization;
 * afterwards any module can import and use the lookup functions directly.
 *
 * Champion icons can be built directly as /lol-game-data/assets/v1/champion-icons/{id}.png,
 * so no extra mapping is needed.
 */

import { lcu } from '@/lib/lcu'
import { logger } from '@/index'
import type { GameQueue } from '@/types/lcu'
import balanceData from '@/data/champion-balance.json'

/** Lowercase the path; LCU asset paths are case-insensitive, but consistent lowercase is safer */
function normalizePath(raw: string): string {
  return raw.toLowerCase()
}

/** Riot asset descriptions often contain HTML tags; convert them to plain text suitable for tooltips. */
function normalizeDescription(raw: unknown): string {
  if (typeof raw !== 'string') return ''

  return raw
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(li|p|div)>/gi, '\n')
    .replace(/<li>/gi, '• ')
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/\n{3,}/g, '\n\n')
    .trim()
}

function pickDescription(source: Record<string, unknown>, keys: string[]): string {
  for (const key of keys) {
    const description = normalizeDescription(source[key])
    if (description) return description
  }
  return ''
}

// ==================== Maps ====================

const itemMap = new Map<number, string>()
const itemNameMap = new Map<number, string>()
const itemDescriptionMap = new Map<number, string>()
const itemPriceMap = new Map<number, number>()
const spellMap = new Map<number, string>()
const spellNameMap = new Map<number, string>()
const spellDescriptionMap = new Map<number, string>()
const perkMap = new Map<number, string>()
const perkNameMap = new Map<number, string>()
const perkDescriptionMap = new Map<number, string>()
const perkStyleMap = new Map<number, string>()
const perkStyleNameMap = new Map<number, string>()
const augmentMap = new Map<number, { name: string; iconPath: string; rarity: string; description: string }>()
const queueMap = new Map<number, GameQueue>()
const mapDataMap = new Map<number, { id: number; name: string; gameModeName: string; [key: string]: unknown }>()

/** Champion info: id → { id, name(champion name), title(title), alias(English name) } */
export interface ChampionInfo {
  id: number
  /** Champion name, e.g. "Annie" */
  name: string
  /** Champion title, e.g. "the Dark Child" */
  title: string
  /** English name, e.g. "Annie" */
  alias: string
}
const championMap = new Map<number, ChampionInfo>()

/**
 * Champion balance stats in special modes
 *
 * Data source: Fandom LoL Wiki's Module:ChampionData/data
 * Sparse structure — fields without adjustments are absent.
 *
 * Example meanings (using ARAM):
 * - dmg_dealt = 1.05 → damage dealt ×1.05 (+5%)
 * - dmg_taken = 0.97 → damage taken ×0.97 (-3%)
 * - ability_haste = 10 → flat +10 ability haste
 */
export type ChampionBalanceStats = {
  dmg_dealt?: number        // damage dealt (multiplier)
  dmg_taken?: number        // damage taken (multiplier)
  healing?: number          // healing (multiplier)
  shielding?: number        // shielding (multiplier)
  ability_haste?: number    // ability haste (additive)
  mana_regen?: number       // mana regen (multiplier)
  energy_regen?: number     // energy regen (multiplier)
  attack_speed?: number     // attack speed (multiplier)
  movement_speed?: number   // movement speed (multiplier)
  tenacity?: number         // tenacity (multiplier)
}

/** Supported special mode keys */
export type BalanceMode = 'aram' | 'urf' | 'ofa' | 'nb' | 'ar' | 'usb'

export interface ChampionBalance {
  id: number
  alias: string
  /** Balance adjustments per mode (only present for modes with adjustments) */
  stats: Partial<Record<BalanceMode, ChampionBalanceStats>>
}
const championBalanceMap = new Map<number, ChampionBalance>()

interface ChampionBalanceMeta {
  source?: string
  sourceUrl?: string
  updatedAt?: string
  sha1?: string
  championCount?: number
}

interface ChampionBalanceData {
  _meta?: ChampionBalanceMeta
  champions: Record<string, ChampionBalance>
}

/** Metadata for the currently active balance data; replaced after a successful CDN fetch. */
let championBalanceMeta: ChampionBalanceMeta & { loadedFrom?: 'bundled' | 'cdn' } = {
  ...(balanceData as ChampionBalanceData)._meta,
  loadedFrom: 'bundled',
}

/**
 * The same JSON that the GitHub Action (update-balance.yml) commits to main after parsing the Wiki, distributed via jsDelivr.
 * jsDelivr edge caches for 12 hours; the Action actively purges after pushing.
 */
const CHAMPION_BALANCE_CDN_URL = 'https://cdn.jsdelivr.net/gh/WJZ-P/sona@main/src/data/champion-balance.json'
const CHAMPION_BALANCE_CDN_TIMEOUT_MS = 10_000

let initialized = false

// ==================== Current account puuid ====================

/** puuid of the currently logged-in account, fetched once on plugin load and unchanged for the rest of the lifecycle */
let currentPuuid = ''

/** Get the current account's puuid (initialized on plugin load, unchanged afterwards) */
export function getPuuid(): string {
  return currentPuuid
}

// ==================== Initialization ====================

/**
 * Fetch item / summoner spell / queue / map data and build the global maps.
 * Should be called once in the plugin's load(); failures do not block startup.
 */
export async function initAssets() {
  if (initialized) return

  // Fetch the current account's puuid first (account isolation for features like status message depends on it)
  try {
    const summoner = await lcu.getSummonerInfo()
    currentPuuid = summoner.puuid || ''
    logger.info('[Assets] Current account puuid=%s', currentPuuid)
  } catch (err) {
    logger.warn('[Assets] Failed to get puuid:', err)
  }

  // Load the build-time embedded balance data as a fallback first, then asynchronously fetch the latest version from jsDelivr to overwrite it
  loadChampionBalance()
  void refreshChampionBalanceFromCdn()

  // Each asset is caught independently so one failure does not affect others; retry up to 3 times (3 seconds apart)
  await tryInit(0)
}

// ==================== Champion balance data (embedded at build time) ====================

/**
 * Load champion balance data from the local JSON into championBalanceMap
 *
 * Data is scraped from the Fandom LoL Wiki by scripts/update-champion-balance.ts
 * and embedded into the JS bundle via import at build time, so no network requests are made at runtime.
 */
function loadChampionBalance() {
  try {
    applyChampionBalanceData(balanceData as ChampionBalanceData)
    logger.info(
      '[Assets] Bundled champion balance data loaded → %d champions (data updated at %s)',
      championBalanceMap.size,
      championBalanceMeta.updatedAt ?? 'unknown',
    )
  } catch (err) {
    logger.error('[Assets] Failed to load champion balance data:', err)
  }
}

function applyChampionBalanceData(data: ChampionBalanceData) {
  championBalanceMap.clear()
  for (const [id, balance] of Object.entries(data.champions)) {
    championBalanceMap.set(Number(id), balance)
  }
}

function isValidChampionBalanceData(data: unknown): data is ChampionBalanceData {
  if (!data || typeof data !== 'object') return false
  const champions = (data as ChampionBalanceData).champions
  if (!champions || typeof champions !== 'object') return false

  const entries = Object.values(champions)
  // Prevent an empty or malformed payload from overwriting the bundled fallback entirely
  return entries.length >= 100 && entries.every((item) => {
    return Boolean(item) && typeof item.id === 'number' && typeof item.stats === 'object'
  })
}

/**
 * Fetch the latest balance data from jsDelivr on every client start; if valid data arrives, replace the bundled data,
 * and on failure (timeout, network error, invalid data) keep using the bundled data.
 */
async function refreshChampionBalanceFromCdn() {
  const controller = new AbortController()
  const timer = window.setTimeout(() => controller.abort(), CHAMPION_BALANCE_CDN_TIMEOUT_MS)

  try {
    // jsDelivr sets a browser max-age of 7 days, so HTTP cache must be bypassed to get data the Action just pushed
    const resp = await fetch(CHAMPION_BALANCE_CDN_URL, { cache: 'no-store', signal: controller.signal })
    if (!resp.ok) throw new Error(`HTTP ${resp.status}`)

    const data: unknown = await resp.json()
    if (!isValidChampionBalanceData(data)) throw new Error('Invalid data structure')

    applyChampionBalanceData(data)
    championBalanceMeta = { ...data._meta, loadedFrom: 'cdn' }
    logger.info(
      '[Assets] Updated champion balance data from jsDelivr → %d champions (data updated at %s)',
      championBalanceMap.size,
      championBalanceMeta.updatedAt ?? 'unknown',
    )
  } catch (err) {
    logger.warn('[Assets] Failed to fetch champion balance data from jsDelivr, continuing with bundled data:', err)
  } finally {
    window.clearTimeout(timer)
  }
}

/**
 * Attempt initialization (failed assets are retried automatically)
 * @param attempt Current retry attempt
 */
async function tryInit(attempt: number) {
  const MAX_RETRY = 3
  const RETRY_DELAY = 2000

  const [items, spells, queues, maps, perks, perkStyles, champions, augments] = await Promise.all([
    lcu.getItems().catch((e) => { logger.warn('[Assets] getItems failed:', e); return [] }),
    lcu.getSummonerSpells().catch((e) => { logger.warn('[Assets] getSummonerSpells failed:', e); return [] }),
    lcu.getQueues().catch((e) => { logger.warn('[Assets] getQueues failed:', e); return [] }),
    lcu.getMapAssets().catch((e) => { logger.warn('[Assets] getMapAssets failed:', e); return [] }),
    lcu.getPerks().catch((e) => { logger.warn('[Assets] getPerks failed:', e); return [] }),
    lcu.getPerkStyles().catch((e) => { logger.warn('[Assets] getPerkStyles failed:', e); return { styles: [] } }),
    lcu.getChampionSummary().catch((e) => { logger.warn('[Assets] getChampionSummary failed:', e); return [] }),
    lcu.getAugments().catch((e) => { logger.warn('[Assets] getAugments failed:', e); return [] }),
  ])

  // Only populate data that was fetched (failed calls return empty arrays, which the for loops skip naturally)
  for (const item of items) {
    if (item.id > 0 && item.iconPath) itemMap.set(item.id, normalizePath(item.iconPath))
    if (item.id > 0 && item.name) itemNameMap.set(item.id, item.name)
    if (item.id > 0) {
      const description = pickDescription(item as Record<string, unknown>, [
        'description',
        'shortDescription',
        'longDescription',
        'tooltip',
        'tooltipText',
      ])
      if (description) itemDescriptionMap.set(item.id, description)
      const price = item.priceTotal ?? item.price ?? 0
      if (Number.isFinite(price) && price > 0) itemPriceMap.set(item.id, price)
    }
  }
  for (const spell of spells) {
    if (spell.id > 0 && spell.iconPath) spellMap.set(spell.id, normalizePath(spell.iconPath))
    if (spell.id > 0 && spell.name) spellNameMap.set(spell.id, spell.name)
    if (spell.id > 0) {
      const description = pickDescription(spell as unknown as Record<string, unknown>, [
        'description',
        'shortDescription',
        'longDescription',
        'tooltip',
        'tooltipText',
      ])
      if (description) spellDescriptionMap.set(spell.id, description)
    }
  }
  for (const queue of queues) {
    queueMap.set(queue.id, queue)
  }
  for (const map of maps as Array<{ id: number; name: string; gameModeName: string }>) {
    if (map.id != null) mapDataMap.set(map.id, map)
  }
  for (const perk of perks) {
    if (perk.id > 0 && perk.iconPath) perkMap.set(perk.id, normalizePath(perk.iconPath))
    if (perk.id > 0 && perk.name) perkNameMap.set(perk.id, perk.name)
    if (perk.id > 0) {
      const description = pickDescription(perk as Record<string, unknown>, [
        'shortDesc',
        'longDesc',
        'description',
        'tooltip',
        'tooltipText',
      ])
      if (description) perkDescriptionMap.set(perk.id, description)
    }
  }
  for (const style of perkStyles.styles) {
    if (style.id > 0 && style.iconPath) perkStyleMap.set(style.id, normalizePath(style.iconPath))
    if (style.id > 0 && style.name) perkStyleNameMap.set(style.id, style.name)
  }
  for (const champ of champions) {
    if (champ.id > 0) {
      championMap.set(champ.id, {
        id: champ.id,
        name: champ.description || '',
        title: champ.name || '',
        alias: champ.alias,
      })
    }
  }
  for (const augment of augments) {
    if (augment.id > 0) {
      augmentMap.set(augment.id, {
        name: augment.nameTRA || String(augment.id),
        iconPath: augment.augmentSmallIconPath ? normalizePath(augment.augmentSmallIconPath) : '',
        rarity: augment.rarity || '',
        // cherry-augments.json currently only exposes name, icon, and rarity, with no effect description field.
        description: '',
      })
    }
  }

  logger.info(
    '[Assets] Asset map initialization (attempt %d) → items %d, spells %d, runes %d, rune styles %d, augments %d, queues %d, maps %d, champions %d',
    attempt + 1,
    itemMap.size, spellMap.size, perkMap.size, perkStyleMap.size, augmentMap.size, queueMap.size, mapDataMap.size, championMap.size,
  )

  // Check whether key assets are missing to decide whether to retry
  const missing = [
    itemMap.size === 0 && 'items',
    spellMap.size === 0 && 'spells',
    queueMap.size === 0 && 'queues',
    championMap.size === 0 && 'champions',
  ].filter(Boolean)

  if (missing.length > 0 && attempt < MAX_RETRY) {
    logger.warn('[Assets] Missing key assets: %s, retrying in %d seconds (%d/%d)', missing.join(','), RETRY_DELAY / 1000, attempt + 1, MAX_RETRY)
    setTimeout(() => tryInit(attempt + 1), RETRY_DELAY)
    return
  }

  initialized = true
  if (missing.length > 0) {
    logger.error('[Assets] Assets still missing after %d retries: %s', MAX_RETRY, missing.join(','))
  } else {
    logger.info('[Assets] Asset map initialization complete ✓')
  }
}

// ==================== Lookups ====================

/** Get the champion icon path (can be built directly from the ID) */
export function getChampIcon(id: number): string {
  return `/lol-game-data/assets/v1/champion-icons/${id}.png`
}

/** Get the item icon path */
export function getItemIcon(id: number): string {
  return itemMap.get(id) ?? (id > 0 ? `/lol-game-data/assets/v1/item-icons/${id}.png` : '')
}

/** Get the item name */
export function getItemName(id: number): string {
  return itemNameMap.get(id) ?? String(id)
}

/** Get the total item price (gold); 0 if unknown */
export function getItemPrice(id: number): number {
  return itemPriceMap.get(id) ?? 0
}

/** Get full item info (name, icon, description) */
export function getItemInfo(id: number): { name: string; iconPath: string; description: string; price: number } {
  return {
    name: itemNameMap.get(id) ?? String(id),
    iconPath: getItemIcon(id),
    description: itemDescriptionMap.get(id) ?? '',
    price: itemPriceMap.get(id) ?? 0,
  }
}

/** Get the summoner spell icon path */
export function getSpellIcon(id: number): string {
  return spellMap.get(id) ?? ''
}

/** Get the summoner spell name */
export function getSpellName(id: number): string {
  return spellNameMap.get(id) ?? String(id)
}

/** Get full summoner spell info (name, icon, description) */
export function getSpellInfo(id: number): { name: string; iconPath: string; description: string } {
  return {
    name: spellNameMap.get(id) ?? String(id),
    iconPath: spellMap.get(id) ?? '',
    description: spellDescriptionMap.get(id) ?? '',
  }
}

/** Get a single rune icon path (keystone runes, etc.) */
export function getPerkIcon(id: number): string {
  return perkMap.get(id) ?? ''
}

/** Get a single rune name */
export function getPerkName(id: number): string {
  return perkNameMap.get(id) ?? String(id)
}

/** Get full info for a single rune (name, icon, description) */
export function getPerkInfo(id: number): { name: string; iconPath: string; description: string } {
  return {
    name: perkNameMap.get(id) ?? String(id),
    iconPath: perkMap.get(id) ?? '',
    description: perkDescriptionMap.get(id) ?? '',
  }
}

/** Get the rune style icon path (primary/secondary tree) */
export function getPerkStyleIcon(id: number): string {
  return perkStyleMap.get(id) ?? ''
}

/** Get the rune style name */
export function getPerkStyleName(id: number): string {
  return perkStyleNameMap.get(id) ?? String(id)
}

/** Get augment / Arena Augment info */
export function getAugmentInfo(id: number): { name: string; iconPath: string; rarity: string; description: string } | undefined {
  return augmentMap.get(id)
}

/** Get the queue name by queueId (from LCU), e.g. "ARAM", "Ranked Solo/Duo" */
export function getQueueName(queueId: number): string {
  return queueMap.get(queueId)?.name ?? `Queue ${queueId}`
}

/** Get full queue data by queueId */
export function getQueue(queueId: number): GameQueue | undefined {
  return queueMap.get(queueId)
}

/** All queue IDs for a game mode (e.g. "KIWI" = Hextech ARAM) */
export function getQueueIdsByGameMode(gameMode: string): number[] {
  const mode = gameMode.toUpperCase()
  return Array.from(queueMap.values())
    .filter((queue) => queue.gameMode?.toUpperCase() === mode)
    .map((queue) => queue.id)
}

/** Get the map name by mapId, e.g. "Summoner's Rift", "Howling Abyss" */
export function getMapName(mapId: number): string {
  return mapDataMap.get(mapId)?.name ?? `Map ${mapId}`
}

/** Get the game mode name by mapId, e.g. "Classic", "ARAM" */
export function getGameModeName(mapId: number): string {
  return mapDataMap.get(mapId)?.gameModeName ?? ''
}

/** Whether the asset maps are ready */
export function isAssetsReady(): boolean {
  return initialized
}

/** Get all champions */
export function getAllChampions(): ChampionInfo[] {
  return Array.from(championMap.values()).filter(c => c.id > 0)
}

/** Get champion info by ID */
export function getChampionById(id: number): ChampionInfo | undefined {
  return championMap.get(id)
}

/**
 * Fuzzy search champions (name, title, English name)
 * @param keyword Search keyword
 * @param limit Maximum number of results, default 8
 */
export function searchChampions(keyword: string, limit = 8): ChampionInfo[] {
  if (!keyword.trim()) return []
  const kw = keyword.trim().toLowerCase()
  const results: ChampionInfo[] = []

  championMap.forEach((c) => {
    if (c.id <= 0) return
    if (
      c.name.toLowerCase().includes(kw) ||
      c.title.toLowerCase().includes(kw) ||
      c.alias.toLowerCase().includes(kw)
    ) {
      results.push(c)
    }
  })

  // Put exact name matches first
  results.sort((a, b) => {
    const aExact = a.name.toLowerCase() === kw ? 0 : 1
    const bExact = b.name.toLowerCase() === kw ? 0 : 1
    return aExact - bExact
  })

  return results.slice(0, limit)
}

// ==================== Champion balance lookups ====================

/** Get balance data by champion ID (ARAM + URF) */
export function getChampionBalance(id: number): ChampionBalance | undefined {
  return championBalanceMap.get(id)
}

/** Get all champion balance data (for debugging/export) */
export function getAllChampionBalances(): ChampionBalance[] {
  return Array.from(championBalanceMap.values())
}

/** Whether champion balance data is ready */
export function isChampionBalanceReady(): boolean {
  return championBalanceMap.size > 0
}

/** Get metadata for the champion balance data (source, updated time, etc.) */
export function getChampionBalanceMeta() {
  return championBalanceMeta
}

/**
 * Get the list of currently playable queues (used for the match history mode filter dropdown)
 *
 * Filters:
 * - Base: id > 0, not custom, isEnabled, queueAvailability = Available
 * - Exclude gameMode:
 *   - TUTORIAL         — Tutorial (generic)
 *   - TUTORIAL_MODULE_1 — Tutorial Part 1
 *   - TUTORIAL_MODULE_2 — Tutorial Part 2
 *   - TUTORIAL_MODULE_3 — Tutorial Part 3
 *   - PRACTICETOOL     — Practice Tool
 *   - SWIFTPLAY        — Intro Co-op vs. AI
 *   - TFT              — Teamfight Tactics (all TFT modes)
 * - Exclude type:
 *   - CHERRY_UNRANKED  — Unranked Arena (unlisted queue)
 */
export function getPlayableQueues(): { id: number; name: string }[] {
  const EXCLUDED_MODES = new Set([
    'TUTORIAL',
    'TUTORIAL_MODULE_1',
    'TUTORIAL_MODULE_2',
    'TUTORIAL_MODULE_3',
    'PRACTICETOOL',
    'SWIFTPLAY',
    'TFT',
  ])

  const EXCLUDED_TYPES = new Set([
    'CHERRY_UNRANKED',
  ])

  const result: { id: number; name: string }[] = []
  queueMap.forEach((q) => {
    if (q.id <= 0 || q.isCustom) return
    if (!q.isEnabled || q.queueAvailability !== 'Available') return
    if (EXCLUDED_MODES.has(q.gameMode)) return
    if (EXCLUDED_TYPES.has(q.type)) return
    result.push({ id: q.id, name: q.name || q.shortName || `Queue ${q.id}` })
  })
  // Sort by name
  result.sort((a, b) => a.name.localeCompare(b.name, 'zh'))
  return result
}
