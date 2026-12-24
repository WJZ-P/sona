/**
 * Balance adjustment buff tooltip
 *
 * In certain modes (ARAM / URF / One For All / Nexus Blitz / Arena / Ultimate Spellbook),
 * hovering a champion portrait (your team / bench / champion select grid cards) shows the matching balance changes.
 *
 * Design:
 * - Reuse the client's native <lol-uikit-tooltip> component for a native look
 * - On hover, extract championId directly from the DOM element's background-image and look up data live
 * - No cached arrays, so no index mismatch issues
 * - The injector guards injection points and restores them if the client wipes them out
 *
 * Data source: Fandom LoL Wiki (underscore-named fields, sparse structure)
 */

import { logger } from '@/index'
import { lcu, LcuEventUri, type LCUEventMessage } from '@/lib/lcu'
import type { GameflowPhase } from '@/types/lcu'
import { injector } from '@/lib/InjectorManager'
import { getAllChampions, getChampionBalance, getQueueName, type BalanceMode, type ChampionBalanceStats } from '@/lib/assets'

// ==================== Icon assets (inlined as base64 at build time) ====================

import iconDmgDealt from '@/../assets/balance-icons/dmg_dealt.png'
import iconDmgTaken from '@/../assets/balance-icons/dmg_taken.png'
import iconHealing from '@/../assets/balance-icons/healing.png'
import iconShielding from '@/../assets/balance-icons/shielding.png'
import iconTenacity from '@/../assets/balance-icons/tenacity.png'
import iconAbilityHaste from '@/../assets/balance-icons/ability_haste.png'
import iconAttackSpeed from '@/../assets/balance-icons/attack_speed.png'
import iconEnergyRegen from '@/../assets/balance-icons/energy_regen.png'
import iconManaRegen from '@/../assets/balance-icons/mana_regen.png'
import iconMovementSpeed from '@/../assets/balance-icons/movement_speed.png'

/** Wiki field name → icon asset */
const ICON_MAP: Record<string, string> = {
  dmg_dealt: iconDmgDealt,
  dmg_taken: iconDmgTaken,
  healing: iconHealing,
  shielding: iconShielding,
  tenacity: iconTenacity,
  ability_haste: iconAbilityHaste,
  attack_speed: iconAttackSpeed,
  energy_regen: iconEnergyRegen,
  mana_regen: iconManaRegen,
  movement_speed: iconMovementSpeed,
}

/** Wiki field name → display label */
const LABEL_MAP: Record<string, string> = {
  dmg_dealt: 'Damage Dealt',
  dmg_taken: 'Damage Taken',
  healing: 'Healing',
  shielding: 'Shielding',
  tenacity: 'Tenacity',
  ability_haste: 'Ability Haste',
  attack_speed: 'Attack Speed',
  energy_regen: 'Energy Regen',
  mana_regen: 'Mana Regen',
  movement_speed: 'Move Speed',
}

/** Display order (a fixed order looks better than alphabetical) */
const DISPLAY_ORDER: Array<keyof ChampionBalanceStats> = [
  'dmg_dealt',
  'dmg_taken',
  'healing',
  'shielding',
  'attack_speed',
  'ability_haste',
  'movement_speed',
  'tenacity',
  'mana_regen',
  'energy_regen',
]

// ==================== Mode mapping ====================

/**
 * LCU gameMode string → balance data key
 * Handles variants (e.g. ARURF uses urf data, KIWI uses aram data)
 * Display names come straight from LCU official data via getQueueName(queueId), not maintained here
 */
function getBalanceKey(gameMode: string): BalanceMode | null {
  const mode = gameMode.toLowerCase()
  // ARAM family: ARAM, Hextech ARAM, and all ARAM variants
  if (mode === 'aram' || mode === 'kiwi') return 'aram'
  // URF family: URF / ARURF
  if (mode === 'urf' || mode === 'arurf') return 'urf'
  // One For All
  if (mode === 'oneforall' || mode === 'ofa') return 'ofa'
  // Nexus Blitz
  if (mode === 'nexusblitz' || mode === 'nb') return 'nb'
  // Arena
  if (mode === 'cherry' || mode === 'arena') return 'ar'
  // Ultimate Spellbook
  if (mode === 'ultbook' || mode === 'usb') return 'usb'
  return null
}

// ==================== Tooltip UI ====================

class BalanceTooltip {
  private manager: HTMLElement
  private root: HTMLDivElement
  private container: HTMLDivElement
  private tooltip: HTMLElement
  private caption: HTMLDivElement
  private content: HTMLDivElement

  constructor(manager: HTMLElement) {
    this.manager = manager

    const root = document.createElement('div')
    // z-index matches the balance-buff-viewer reference project, above the client's native tooltip ("Click to replace your selection with...")
    root.setAttribute('style', 'position:absolute;top:0;left:0;width:0;height:0;overflow:visible;z-index:19001;')
    this.root = root

    const container = document.createElement('div')
    container.setAttribute('style', 'position:absolute;opacity:0;pointer-events:none;transition:opacity 0.2s;')
    root.appendChild(container)
    this.container = container

    // Reuse the client's native tooltip Web Component, which brings its own arrow indicator + native styling
    const tooltip = document.createElement('lol-uikit-tooltip')
    tooltip.setAttribute('data-tooltip-position', 'right')
    container.appendChild(tooltip)
    this.tooltip = tooltip

    const view = document.createElement('div')
    view.setAttribute('style', 'background:#1a1c21;direction:ltr;width:240px;font-family:var(--font-body);-webkit-font-smoothing:subpixel-antialiased;color:#a09b8c;font-size:12px;font-weight:400;letter-spacing:.025em;line-height:16px;')
    tooltip.appendChild(view)

    const body = document.createElement('div')
    body.setAttribute('style', 'min-width:200px;padding:14px 18px;')
    view.appendChild(body)

    const caption = document.createElement('div')
    caption.setAttribute('style', 'margin-bottom:10px;color:#f0e6d2;font-size:13px;font-weight:700;letter-spacing:.075em;line-height:18px;text-transform:uppercase;border-bottom:1px solid #3c3c41;padding-bottom:6px;')
    body.appendChild(caption)
    this.caption = caption

    const content = document.createElement('div')
    body.appendChild(content)
    this.content = content
  }

  show(anchor: Element, position: 'right' | 'bottom', caption: string, contentHtml: string) {
    this.caption.textContent = caption
    this.content.innerHTML = contentHtml
    if (!this.root.isConnected) this.manager.appendChild(this.root)
    this.tooltip.setAttribute('data-tooltip-position', position)

    const rect = anchor.getBoundingClientRect()
    let left = 0
    let top = 0

    if (position === 'right') {
      left = rect.right + 5
      top = rect.bottom - (rect.height + this.container.offsetHeight) / 2
    } else {
      // Bench case: fully cover the client's native tooltip, which has little info anyway
      top = rect.bottom
      left = rect.right - (rect.width + this.container.offsetWidth) / 2
    }

    this.container.style.left = `${left}px`
    this.container.style.top = `${top}px`
    this.container.style.opacity = '1'
  }

  hide() {
    this.container.style.opacity = '0'
  }

  destroy() {
    this.container.style.opacity = '0'
    this.root.remove()
  }
}

// ==================== Data rendering ====================

/** 1.1 → "+10%"; 0.95 → "-5%" */
function ratioToText(n: number): string {
  const bonus = ((n - 1) * 100)
  const text = parseFloat(bonus.toFixed(2)) + '%'
  return n >= 1 ? '+' + text : text
}

/** ability_haste is shown as a flat bonus, everything else as a multiplier */
function isAbilityHasteField(key: string): boolean {
  return key === 'ability_haste'
}

/** Decide whether this is a buff (green) or a nerf (red) */
function isBuff(key: string, value: number): boolean {
  if (key === 'dmg_taken') return value < 1   // taking less damage = buff
  if (isAbilityHasteField(key)) return value >= 0 // ability haste is a flat bonus; positive is a buff
  return value >= 1
}

/** Build the buff list HTML (Wiki fields are naturally sparse; the given stats only contain adjusted fields) */
function buildStatsHtml(stats: ChampionBalanceStats): string {
  // Sort by DISPLAY_ORDER
  const entries: Array<[string, number]> = []
  for (const key of DISPLAY_ORDER) {
    const value = stats[key]
    if (typeof value === 'number') {
      entries.push([key, value])
    }
  }

  if (entries.length === 0) {
    return '<div style="color:#746e64;font-style:italic;">No balance changes (base values)</div>'
  }

  const rows = entries.map(([key, value]) => {
    const label = LABEL_MAP[key] ?? key
    const icon = ICON_MAP[key]
    const color = isBuff(key, value) ? '#5bbd72' : '#e84749'
    // ability_haste is shown as a flat bonus (+N), everything else as a multiplier (+N%)
    const text = isAbilityHasteField(key)
      ? (value >= 0 ? `+${value}` : `${value}`)
      : ratioToText(value)
    const iconHtml = icon
      ? `<img src="${icon}" width="14" height="14" alt="" style="margin-right:6px;vertical-align:middle;" />`
      : ''
    return `
      <div style="display:flex;align-items:center;margin-bottom:4px;line-height:18px;">
        <span style="display:flex;align-items:center;flex:1;">
          ${iconHtml}<span>${label}</span>
        </span>
        <span style="color:${color};font-weight:bold;">${text}</span>
      </div>
    `
  })

  return rows.join('')
}

// ==================== Main module state ====================

let tooltip: BalanceTooltip | null = null
/** Current mode: dataKey is used to look up balance data; displayName comes straight from LCU official data via getQueueName(queueId) */
let currentMode: { dataKey: BalanceMode; displayName: string } | null = null
let phaseUnsub: (() => void) | null = null
let injectRegistered = false
/** Champion select grid hover observer (watches card-hovered class toggles) */
let cardHoverObserver: MutationObserver | null = null
/** Grid diagnostics log dedup (only log on state change to avoid spamming every frame) */
let lastCardDiag = ''
/** Last hovered champion ID for dedup */
let lastHoverChampId = -2
/** Localized champion name → championId map (cards don't expose an id, so look up by name) */
let nameToId: Map<string, number> | null = null

// ==================== Data rendering (called on demand on hover) ====================

function buildTooltipData(champId: number): { caption: string; content: string } | null {
  if (champId <= 0 || !currentMode) return null
  const balance = getChampionBalance(champId)
  if (!balance) return null

  // Wiki data is sparse: modes with no adjustments simply don't exist
  const stats = balance.stats?.[currentMode.dataKey] ?? {}
  return {
    caption: `${currentMode.displayName} · Balance Changes`,
    content: buildStatsHtml(stats),
  }
}

// ==================== DOM binding (idempotent) ====================

const BOUND_ATTR = 'data-sona-balance-hover'

/**
 * Extract the champion ID from summoner-container-wrapper
 * Supports two approaches:
 * 1. The src attribute of an <img> tag
 * 2. CSS background-image
 * URL format: /lol-game-data/assets/v1/champion-icons/102.png
 */
function extractChampionIdFromWrapper(wrapper: Element): number | null {
  // Prefer extracting from an <img> tag
  const img = wrapper.querySelector('img[src*="champion-icons"]')
  if (img) {
    const src = img.getAttribute('src') || ''
    const match = src.match(/champion-icons\/(\d+)\.png/)
    if (match) {
      logger.debug('[BalanceBuff] extractFromWrapper: extracted championId=%s from <img> (src=%s)', match[1], src)
      return Number(match[1])
    }
    logger.debug('[BalanceBuff] extractFromWrapper: found <img> but src did not match (src=%s)', src)
  } else {
    logger.debug('[BalanceBuff] extractFromWrapper: no img[src*=champion-icons] found')
  }

  // Fallback: extract from background-image
  // The actual icon is on the child element .portrait-icon / .fit-icon
  const iconContainer = wrapper.querySelector('.champion-icon-container') as HTMLElement | null
    ?? wrapper.querySelector('.champion-icon') as HTMLElement | null
  if (iconContainer) {
    // 1) Check the element itself first
    let bg = iconContainer.style.backgroundImage || ''
    // 2) If not on itself, look in child elements for a background-image containing champion-icons
    if (!bg || !bg.includes('champion-icons')) {
      const bgEl = iconContainer.querySelector('[style*="champion-icons"]') as HTMLElement | null
      bg = bgEl?.style.backgroundImage || ''
    }
    logger.debug('[BalanceBuff] extractFromWrapper: found iconContainer (class=%s, bg=%s)', iconContainer.className, bg)
    const match = bg.match(/champion-icons\/(\d+)\.png/)
    if (match) {
      logger.debug('[BalanceBuff] extractFromWrapper: extracted championId=%s from background-image', match[1])
      return Number(match[1])
    }
    logger.debug('[BalanceBuff] extractFromWrapper: background-image inside iconContainer did not match')
  } else {
    logger.debug('[BalanceBuff] extractFromWrapper: no .champion-icon-container or .champion-icon found')
  }

  // Final fallback: log all imgs and elements with background-image inside the wrapper
  const allImgs = wrapper.querySelectorAll('img')
  if (allImgs.length > 0) {
    logger.debug('[BalanceBuff] extractFromWrapper: all imgs in wrapper: %o', Array.from(allImgs).map(i => ({ src: i.getAttribute('src'), alt: i.getAttribute('alt') })))
  }
  logger.debug('[BalanceBuff] extractFromWrapper: could not extract championId, wrapper.innerHTML snippet=%s', wrapper.innerHTML.substring(0, 300))
  return null
}

/**
 * Extract the champion ID from champion-bench-item
 * Supports both <img> tags and background-image
 */
function extractChampionIdFromBench(item: Element): number | null {
  // Prefer extracting from an <img> tag
  const img = item.querySelector('img[src*="champion-icons"]')
  if (img) {
    const match = img.getAttribute('src')?.match(/champion-icons\/(\d+)\.png/)
    if (match) return Number(match[1])
  }

  // Fallback: extract from background-image
  const bg = item.querySelector('.bench-champion-background') as HTMLElement | null
  if (bg) {
    const style = bg.style.backgroundImage || ''
    const match = style.match(/champion-icons\/(\d+)\.png/)
    if (match) return Number(match[1])
  }

  return null
}

/**
 * Build a "champion text → championId" map and cache it for reuse.
 * Grid cards show the champion's title (e.g. "the Sheriff of Piltover"), not the name (e.g. "Caitlyn"),
 * so name / title / alias are all indexed and any of them will match.
 */
function buildNameToIdMap(): Map<string, number> {
  if (nameToId) return nameToId
  const map = new Map<string, number>()
  for (const champ of getAllChampions()) {
    if (champ.name) map.set(champ.name.trim(), champ.id)
    if (champ.title) map.set(champ.title.trim(), champ.id)
    if (champ.alias) map.set(champ.alias.trim(), champ.id)
  }
  nameToId = map
  return map
}

/**
 * Extract the champion name text from a champion select grid card.
 * The card doesn't expose a championId but does show a champion name: try the whole card's textContent first, then fall back to child elements.
 */
function extractChampName(card: Element): string | null {
  const el = card as HTMLElement
  const direct = el.textContent?.trim()
  if (direct && direct.length > 1 && direct.length < 25) return direct
  for (const sel of ['[class*="name"]', '[class*="label"]', 'span', 'p']) {
    const text = el.querySelector<HTMLElement>(sel)?.textContent?.trim()
    if (text && text.length > 1 && text.length < 25) return text
  }
  return null
}

/** Card → champion name → championId */
function resolveChampionIdByCard(card: Element): { championId: number | null; name: string | null } {
  const name = extractChampName(card)
  if (!name) return { championId: null, name: null }
  return { championId: buildNameToIdMap().get(name) ?? null, name }
}

function tryBindHover(): boolean {
  if (!tooltip || !currentMode) return true

  logger.debug('[BalanceBuff] tryBindHover: tooltip=%s, mode=%s', !!tooltip, currentMode.dataKey)

  // Your team - use the same selector as features.ts to cover every slot
  const party = document.querySelector('.summoner-array.your-party')
  if (party) {
    const wrappers = party.querySelectorAll('.summoner-container-wrapper')
    logger.debug('[BalanceBuff] tryBindHover: found party, wrappers=%d', wrappers.length)
    wrappers.forEach((el) => {
      if (el.hasAttribute(BOUND_ATTR)) return
      el.setAttribute(BOUND_ATTR, 'team')
      el.addEventListener('mouseenter', () => {
        // Extract championId live from the DOM instead of relying on index matching
        const champId = extractChampionIdFromWrapper(el)
        logger.debug('[BalanceBuff] mouseenter: champId=%d', champId ?? -1)
        if (!champId || champId <= 0) return
        const data = buildTooltipData(champId)
        if (data) tooltip!.show(el, 'right', data.caption, data.content)
      })
      el.addEventListener('mouseleave', () => tooltip!.hide())
    })
  } else {
    logger.debug('[BalanceBuff] tryBindHover: .summoner-array.your-party not found')
  }

  // Bench
  const bench = document.querySelectorAll('.bench-container .champion-bench-item')
  logger.debug('[BalanceBuff] tryBindHover: bench elements=%d', bench.length)
  bench.forEach((el) => {
    if (el.hasAttribute(BOUND_ATTR)) return
    el.setAttribute(BOUND_ATTR, 'bench')
    el.addEventListener('mouseenter', () => {
      const champId = extractChampionIdFromBench(el)
      logger.debug('[BalanceBuff] mouseenter bench: champId=%d', champId ?? -1)
      if (!champId || champId <= 0) return
      const data = buildTooltipData(champId)
      if (data) tooltip!.show(el, 'bottom', data.caption, data.content)
    })
    el.addEventListener('mouseleave', () => tooltip!.hide())
  })

  // Champion select grid: the injector only watches childList and can't catch card-hovered class toggles,
  // so attach a separate class attribute observer on the shared ancestor .champion-cards-component-wrapper
  ensureCardHoverObserver()

  return true
}

/**
 * Attach a MutationObserver on .champion-cards-component-wrapper
 * to watch descendant card class changes: when a card gets card-hovered, show the balance values to its right.
 * Idempotent: skip if the wrapper is already bound; re-attaches automatically if the client rebuilds it.
 */
/** Diagnostics log dedup: only log identical content once, and log again when state changes */
function logCardDiag(message: string): void {
  if (message === lastCardDiag) return
  lastCardDiag = message
  logger.info('[BalanceBuff] %s', message)
}

function ensureCardHoverObserver(): void {
  if (!tooltip || !currentMode) {
    logCardDiag(`Grid observer not ready → tooltip=${!!tooltip}, currentMode=${currentMode ? currentMode.dataKey : 'null'}`)
    return
  }

  const wrapper = document.querySelector('.champion-cards-component-wrapper')
  if (!wrapper) {
    const cardCount = document.querySelectorAll('.champion-card-component').length
    // Cards exist but no wrapper found: selector/structure mismatch, a key diagnostic signal
    if (cardCount > 0) {
      logCardDiag(`Found ${cardCount} .champion-card-component cards but no .champion-cards-component-wrapper (check selectors)`)
    } else {
      logCardDiag('Champion grid not rendered yet (card count=0), waiting for DOM')
    }
    return
  }

  if (wrapper.hasAttribute(BOUND_ATTR)) return
  wrapper.setAttribute(BOUND_ATTR, 'cards-wrapper')

  buildNameToIdMap()

  const initialCards = wrapper.querySelectorAll('.champion-card-component').length
  logger.info(
    '[BalanceBuff] ✓ Bound champion grid card-hovered observer (wrapper found, initial card count=%d, mode=%s)',
    initialCards,
    currentMode.displayName,
  )

  cardHoverObserver?.disconnect()
  cardHoverObserver = new MutationObserver(() => {
    if (!tooltip || !currentMode) return
    // Read the current hover state directly, naturally avoiding "leave old card / enter new card" event ordering issues
    const hovered = wrapper.querySelector('.champion-card-component.card-hovered')
    if (!hovered) {
      if (lastHoverChampId !== -2) {
        logger.info('[BalanceBuff] Grid hover left → hide')
        lastHoverChampId = -2
      }
      tooltip.hide()
      return
    }

    // No championId on the card: extract the champion name, then look up the id by name
    const { championId: champId, name } = resolveChampionIdByCard(hovered)

    if ((champId ?? -1) !== lastHoverChampId) {
      lastHoverChampId = champId ?? -1
      logger.info(
        '[BalanceBuff] Grid hover → %s (championId=%d, hasData=%s)',
        name ?? '?',
        champId ?? -1,
        champId ? !!buildTooltipData(champId) : false,
      )
    }

    if (!champId || champId <= 0) {
      tooltip.hide()
      return
    }
    const data = buildTooltipData(champId)
    if (data) tooltip.show(hovered, 'right', data.caption, data.content)
    else tooltip.hide()
  })
  cardHoverObserver.observe(wrapper, { subtree: true, attributes: true, attributeFilter: ['class'] })
}

// ==================== Lifecycle ====================

async function mountForChampSelect() {
  logger.debug('[BalanceBuff] mountForChampSelect start')
  // 1. Detect current mode: map gameMode to the balance data key, use queueId for the official queue name
  let gameMode = ''
  let queueId = 0
  try {
    const gf = await lcu.getGameflowSession()
    gameMode = gf.gameData?.queue?.gameMode || ''
    queueId = gf.gameData?.queue?.id || 0
    logger.debug('[BalanceBuff] getGameflowSession: gameMode=%s, queueId=%d', gameMode, queueId)
  } catch (e) {
    logger.debug('[BalanceBuff] getGameflowSession failed: %o', e)
  }

  const modeKey = getBalanceKey(gameMode)
  if (!modeKey) {
    logger.info('[BalanceBuff] Current mode %s is not supported, skipping', gameMode)
    return
  }

  // Use the LCU official queue name directly, no need to hardcode it
  const displayName = queueId > 0 ? getQueueName(queueId) : gameMode
  currentMode = { dataKey: modeKey, displayName }
  logger.info('[BalanceBuff] Entering champion select → %s (gameMode=%s, queueId=%d, dataKey=%s)', displayName, gameMode, queueId, modeKey)

  // 2. Create tooltip
  const manager = document.getElementById('lol-uikit-layer-manager-wrapper')
  if (!manager) {
    logger.warn('[BalanceBuff] layer-manager-wrapper not found, deferring mount')
    return
  }
  tooltip = new BalanceTooltip(manager)

  // 3. Prewarm the "name → championId" map (grid cards identify champions by name)
  buildNameToIdMap()

  // 4. Register the DOM binding injection (the injector self-heals and rebinds on DOM changes after champion swaps)
  injector.register(tryBindHover)
  injectRegistered = true
}

function unmountForChampSelect() {
  logger.debug('[BalanceBuff] unmountForChampSelect run')
  if (injectRegistered) {
    injector.unregister(tryBindHover)
    injectRegistered = false
  }
  if (cardHoverObserver) {
    cardHoverObserver.disconnect()
    cardHoverObserver = null
  }
  lastCardDiag = ''
  lastHoverChampId = -2
  if (tooltip) {
    tooltip.destroy()
    tooltip = null
  }
  // Clean up DOM markers
  document.querySelectorAll(`[${BOUND_ATTR}]`).forEach((el) => el.removeAttribute(BOUND_ATTR))
  currentMode = null
}

// ==================== Public API ====================

/**
 * Enable/disable the "balance adjustment buff tooltip"
 * Listens to gameflow-phase: mount when entering ChampSelect, unmount when leaving
 */
export function updateBalanceBuffTooltip(enabled: boolean) {
  logger.debug('[BalanceBuff] updateBalanceBuffTooltip: enabled=%s, phaseUnsub=%s', enabled, !!phaseUnsub)
  if (enabled && !phaseUnsub) {
    phaseUnsub = lcu.observe(LcuEventUri.GAMEFLOW_PHASE_CHANGE, (event: LCUEventMessage) => {
      const phase = event.data as GameflowPhase
      if (phase === 'ChampSelect') {
        // Defensive: unmount before mounting
        unmountForChampSelect()
        mountForChampSelect()
      } else {
        unmountForChampSelect()
      }
    })

    // If the plugin starts while already in ChampSelect, mount immediately
    lcu.getGameflowPhase().then((phase) => {
      logger.debug('[BalanceBuff] Current phase at startup=%s', phase)
      if (phase === 'ChampSelect') {
        unmountForChampSelect()
        mountForChampSelect()
      }
    }).catch(() => { /* ignore */ })

    logger.info('[BalanceBuff] Balance adjustment buff tooltip enabled ✓')
  } else if (!enabled && phaseUnsub) {
    phaseUnsub()
    phaseUnsub = null
    unmountForChampSelect()
    logger.info('[BalanceBuff] Balance adjustment buff tooltip disabled')
  }
}
