/**
 * PvP game mode visibility management
 *
 * Under the home page's "PvP" tab (.parties-game-navs-list selectedindex=0),
 * appends a row of toggle chips at the end of the nav bar, one per .game-type-card:
 *   - checked -> show this mode
 *   - unchecked -> hide this mode
 *
 * Persistence: store.hiddenGameModes (key = data-game-mode value)
 *
 * Note: these toggles are only shown on the PvP tab (selectedindex=0); when switching to Co-op vs. AI / Practice / Create / Join,
 *      the toggle bar hides automatically.
 */

import { logger } from '@/index'
import { injector } from '@/lib/InjectorManager'
import { store } from '@/lib/store'

// ==================== Constants ====================

/** Toggle bar container id (appended to the end of .parties-game-navs) */
const FILTER_BAR_ID = 'sona-game-mode-filter-bar'

/** Marker attribute on card elements to avoid processing them twice */
const CARD_PROCESSED_ATTR = 'data-sona-mode-filter'

/** Marker set on cards that we've hidden */
const CARD_HIDDEN_ATTR = 'data-sona-mode-hidden'

/** Card animation state */
const CARD_ANIMATION_STATE_ATTR = 'data-sona-mode-animation'

/** Card animation direction */
const CARD_ANIMATION_DIRECTION_ATTR = 'data-sona-mode-direction'

/** Card hide animation duration; must match the CSS transition */
const CARD_HIDE_ANIMATION_MS = 240

/** Layout reflow tween animation duration */
const CARD_LAYOUT_ANIMATION_MS = 260

const CARD_GHOST_CLASS = 'sona-game-mode-card-ghost'

// ==================== Helpers: extract info from .game-type-card ====================

interface GameModeInfo {
  /** data-game-mode value, e.g. "CLASSIC" / "ARAM" / "CHERRY" / "TFT" / "KIWI" */
  mode: string
  /** Display name (localized by the client) */
  name: string
  /** Active icon URL (used when checked) */
  activeIcon: string
  /** Grayed-out icon URL (used when unchecked) */
  disabledIcon: string
}

/** Extract the url part from background-image: url('...') */
function extractBgUrl(el: HTMLElement | null): string {
  if (!el) return ''
  const bg = el.style.backgroundImage || ''
  const match = bg.match(/url\(['"]?([^'")]+)['"]?\)/)
  return match ? match[1] : ''
}

function extractCardInfo(card: HTMLElement): GameModeInfo | null {
  const mode = card.getAttribute('data-game-mode')
  if (!mode) return null

  const nameEl = card.querySelector('.parties-game-type-card-name') as HTMLElement | null
  const name = nameEl?.textContent?.trim() || mode

  const activeEl = card.querySelector('.icon-bg-filler') as HTMLElement | null
  const disabledEl = card.querySelector('.icon-bg-disabled') as HTMLElement | null
  const defaultEl = card.querySelector('.icon-bg-default') as HTMLElement | null

  // disabled may be empty for some modes; fall back to default
  return {
    mode,
    name,
    activeIcon: extractBgUrl(activeEl) || extractBgUrl(defaultEl),
    disabledIcon: extractBgUrl(disabledEl) || extractBgUrl(defaultEl),
  }
}

// ==================== Main entry: inject toggle bar + hide cards ====================

/** Injection task */
function tryInjectGameModeFilter(): boolean {
  // 1) Must be in the home page's game-select area
  const navBar = document.querySelector('.parties-game-navs-list') as HTMLElement | null
  const navsHost = document.querySelector('.parties-game-navs') as HTMLElement | null
  const cardsHost = document.querySelector('.parties-game-type-select-wrapper') as HTMLElement | null

  if (!navBar || !navsHost || !cardsHost) {
    // Home page hasn't rendered yet (maybe on another page); remove any toggle bar that might exist
    removeFilterBar()
    return true
  }

  // 2) Only active on the "PvP" tab (selectedindex=0)
  const selected = navBar.getAttribute('selectedindex') ?? '0'
  if (selected !== '0') {
    removeFilterBar()
    // Not on the PvP tab; restore all cards we've hidden
    // (so they aren't still hidden after switching back -- though .game-type-card isn't rendered at all on other tabs, so this is mostly a no-op)
    return true
  }

  // 3) Collect all .game-type-card elements
  const cards = Array.from(cardsHost.querySelectorAll<HTMLElement>('.game-type-card'))
  if (cards.length === 0) return false  // cards haven't rendered yet; retry next frame

  const infos: GameModeInfo[] = []
  for (const card of cards) {
    const info = extractCardInfo(card)
    if (info) infos.push(info)
  }
  if (infos.length === 0) return false

  // 4) Apply hidden state
  applyVisibility(cards)

  // 5) Inject or update the toggle bar
  ensureFilterBar(navsHost, infos)

  return true
}

/** Apply .game-type-card visibility based on store.hiddenGameModes */
function applyVisibility(cards: HTMLElement[]) {
  const hidden = store.get('hiddenGameModes')
  const middleIndex = (cards.length - 1) / 2
  cards.forEach((card, index) => {
    card.setAttribute(CARD_ANIMATION_DIRECTION_ATTR, index <= middleIndex ? 'left' : 'right')
    const mode = card.getAttribute('data-game-mode') || ''
    const shouldHide = hidden[mode] === true
    if (shouldHide) {
      hideCard(card)
    } else {
      showCard(card)
    }
  })
}

function shouldCardBeHidden(card: HTMLElement): boolean {
  const mode = card.getAttribute('data-game-mode') || ''
  return store.get('hiddenGameModes')[mode] === true
}

function getLayoutCards(card: HTMLElement): HTMLElement[] {
  const host = card.closest('.parties-game-type-select-wrapper')
  if (!host) return []

  return Array.from(host.querySelectorAll<HTMLElement>('.game-type-card'))
}

function measureVisibleCards(cards: HTMLElement[], excludedCard?: HTMLElement): Map<HTMLElement, DOMRect> {
  const rects = new Map<HTMLElement, DOMRect>()
  cards.forEach((card) => {
    if (card === excludedCard || card.style.display === 'none') return
    rects.set(card, card.getBoundingClientRect())
  })
  return rects
}

function animateLayoutShift(beforeRects: Map<HTMLElement, DOMRect>, excludedCard?: HTMLElement) {
  beforeRects.forEach((beforeRect, card) => {
    if (card === excludedCard || !card.isConnected || card.style.display === 'none') return

    const afterRect = card.getBoundingClientRect()
    const deltaX = beforeRect.left - afterRect.left
    const deltaY = beforeRect.top - afterRect.top
    if (Math.abs(deltaX) < 0.5 && Math.abs(deltaY) < 0.5) return

    card.animate(
      [
        { transform: `translate(${deltaX}px, ${deltaY}px)` },
        { transform: 'translate(0, 0)' },
      ],
      {
        duration: CARD_LAYOUT_ANIMATION_MS,
        easing: 'cubic-bezier(0.16, 1, 0.3, 1)',
      },
    )
  })
}

function createHideGhost(card: HTMLElement) {
  const rect = card.getBoundingClientRect()
  if (rect.width <= 0 || rect.height <= 0) return

  const direction = card.getAttribute(CARD_ANIMATION_DIRECTION_ATTR) === 'left' ? 'left' : 'right'
  const ghost = card.cloneNode(true) as HTMLElement
  ghost.classList.add(CARD_GHOST_CLASS)
  ghost.removeAttribute('id')
  ghost.removeAttribute(CARD_HIDDEN_ATTR)
  ghost.setAttribute(CARD_ANIMATION_STATE_ATTR, 'visible')
  ghost.setAttribute(CARD_ANIMATION_DIRECTION_ATTR, direction)

  Object.assign(ghost.style, {
    position: 'fixed',
    left: `${rect.left}px`,
    top: `${rect.top}px`,
    width: `${rect.width}px`,
    height: `${rect.height}px`,
    margin: '0',
    pointerEvents: 'none',
    zIndex: '20',
  })

  document.body.appendChild(ghost)

  const translateX = direction === 'left' ? -32 : 32
  const animation = ghost.animate(
    [
      { opacity: 1, transform: 'translateX(0) scale(1)', filter: 'blur(0)' },
      { opacity: 0, transform: `translateX(${translateX}px) scale(0.96)`, filter: 'blur(2px)' },
    ],
    {
      duration: CARD_HIDE_ANIMATION_MS,
      easing: 'cubic-bezier(0.16, 1, 0.3, 1)',
      fill: 'forwards',
    },
  )

  let cleaned = false
  const cleanup = () => {
    if (cleaned) return
    cleaned = true
    ghost.remove()
  }
  animation.onfinish = cleanup
  animation.oncancel = cleanup
  window.setTimeout(cleanup, CARD_HIDE_ANIMATION_MS + 80)
}

function showCard(card: HTMLElement) {
  card.setAttribute(CARD_PROCESSED_ATTR, 'true')

  if (card.style.display === 'none' || card.hasAttribute(CARD_HIDDEN_ATTR)) {
    const beforeRects = measureVisibleCards(getLayoutCards(card), card)
    card.style.display = ''
    card.removeAttribute(CARD_HIDDEN_ATTR)
    card.setAttribute(CARD_ANIMATION_STATE_ATTR, 'showing')
    card.getBoundingClientRect()
    animateLayoutShift(beforeRects, card)

    requestAnimationFrame(() => {
      if (!card.isConnected || card.hasAttribute(CARD_HIDDEN_ATTR)) return
      card.setAttribute(CARD_ANIMATION_STATE_ATTR, 'visible')
    })
    return
  }

  if (card.getAttribute(CARD_ANIMATION_STATE_ATTR) !== 'visible') {
    card.setAttribute(CARD_ANIMATION_STATE_ATTR, 'visible')
  }
}

function hideCard(card: HTMLElement) {
  card.setAttribute(CARD_PROCESSED_ATTR, 'true')
  if (card.hasAttribute(CARD_HIDDEN_ATTR) && card.style.display === 'none') return

  if (!shouldCardBeHidden(card)) return

  const beforeRects = measureVisibleCards(getLayoutCards(card), card)
  createHideGhost(card)
  card.style.display = ''
  card.setAttribute(CARD_HIDDEN_ATTR, 'true')
  card.removeAttribute(CARD_ANIMATION_STATE_ATTR)
  card.style.display = 'none'
  card.getBoundingClientRect()
  animateLayoutShift(beforeRects, card)
}

/** Create (or update) the toggle bar */
function ensureFilterBar(navsHost: HTMLElement, infos: GameModeInfo[]) {
  let bar = document.getElementById(FILTER_BAR_ID) as HTMLDivElement | null

  // Compare the mode list currently in the bar; if unchanged, only refresh checked state without rebuilding
  const currentSig = bar?.getAttribute('data-sona-mode-sig') ?? ''
  const nextSig = infos.map((i) => i.mode).join(',')

  // Insert position: before .custom-game-tournament-code-container (i.e. after navs-list)
  const tournamentContainer = navsHost.querySelector('.custom-game-tournament-code-container')

  if (!bar) {
    bar = document.createElement('div')
    bar.id = FILTER_BAR_ID
    bar.className = 'sona-game-mode-filter-bar'
    bar.setAttribute(CARD_PROCESSED_ATTR, 'true')
    if (tournamentContainer) {
      navsHost.insertBefore(bar, tournamentContainer)
    } else {
      navsHost.appendChild(bar)
    }
  } else {
    // Already exists but in the wrong place (not before tournamentContainer) -> move it back
    if (tournamentContainer && bar.nextElementSibling !== tournamentContainer) {
      navsHost.insertBefore(bar, tournamentContainer)
    } else if (!bar.isConnected) {
      navsHost.appendChild(bar)
    }
  }

  if (currentSig !== nextSig) {
    bar.innerHTML = ''
    bar.setAttribute('data-sona-mode-sig', nextSig)
    for (const info of infos) {
      bar.appendChild(buildChip(info))
    }
  } else {
    // Signature matches; only update the existing chips' visual state
    refreshChipsState(bar)
  }
}

/** Build a single toggle chip */
function buildChip(info: GameModeInfo): HTMLDivElement {
  const hidden = store.get('hiddenGameModes')[info.mode] === true
  const checked = !hidden  // checked = shown

  const chip = document.createElement('div')
  chip.className = 'sona-mode-chip' + (checked ? ' sona-mode-chip--on' : ' sona-mode-chip--off')
  chip.setAttribute('data-mode', info.mode)
  chip.title = checked ? `Click to hide: ${info.name}` : `Click to show: ${info.name}`

  const icon = document.createElement('div')
  icon.className = 'sona-mode-chip__icon'
  icon.style.backgroundImage = `url('${checked ? info.activeIcon : info.disabledIcon}')`

  const name = document.createElement('div')
  name.className = 'sona-mode-chip__name'
  name.textContent = info.name

  chip.appendChild(icon)
  chip.appendChild(name)

  // Prevent click events from bubbling up to the client's nav bar
  chip.addEventListener('mousedown', (e) => e.stopPropagation())
  chip.addEventListener('click', (e) => {
    e.stopPropagation()
    e.preventDefault()
    toggleMode(info.mode)
  })

  // Cache both icon URLs so refreshing state can read them directly without querySelector
  chip.dataset.activeIcon = info.activeIcon
  chip.dataset.disabledIcon = info.disabledIcon

  return chip
}

/** Toggle the hidden state of a mode */
function toggleMode(mode: string) {
  const map = { ...store.get('hiddenGameModes') }
  if (map[mode]) {
    delete map[mode]
    logger.info('[GameModeFilter] Show mode: %s', mode)
  } else {
    map[mode] = true
    logger.info('[GameModeFilter] Hide mode: %s', mode)
  }
  store.set('hiddenGameModes', map)
  // Trigger a refresh immediately (the injector will also follow up, but instant feedback is nicer)
  tryInjectGameModeFilter()
}

/** Only refresh the visual state (checked / icon) of existing chips */
function refreshChipsState(bar: HTMLElement) {
  const hiddenMap = store.get('hiddenGameModes')
  const chips = bar.querySelectorAll<HTMLDivElement>('.sona-mode-chip')
  chips.forEach((chip) => {
    const mode = chip.getAttribute('data-mode') || ''
    const checked = !(hiddenMap[mode] === true)
    chip.classList.toggle('sona-mode-chip--on', checked)
    chip.classList.toggle('sona-mode-chip--off', !checked)

    const iconEl = chip.querySelector('.sona-mode-chip__icon') as HTMLElement | null
    if (iconEl) {
      const activeIcon = chip.dataset.activeIcon || ''
      const disabledIcon = chip.dataset.disabledIcon || ''
      iconEl.style.backgroundImage = `url('${checked ? activeIcon : disabledIcon}')`
    }

    const nameText = chip.querySelector('.sona-mode-chip__name')?.textContent ?? mode
    chip.title = checked ? `Click to hide: ${nameText}` : `Click to show: ${nameText}`
  })
}

function removeFilterBar() {
  document.getElementById(FILTER_BAR_ID)?.remove()
}

/** Restore all cards that we've marked with CARD_HIDDEN_ATTR */
function restoreAllCards() {
  const hidden = document.querySelectorAll<HTMLElement>(`.game-type-card[${CARD_HIDDEN_ATTR}]`)
  hidden.forEach((card) => {
    card.style.display = ''
    card.removeAttribute(CARD_HIDDEN_ATTR)
    card.removeAttribute(CARD_ANIMATION_STATE_ATTR)
    card.removeAttribute(CARD_ANIMATION_DIRECTION_ATTR)
  })

  document.querySelectorAll<HTMLElement>(`.game-type-card[${CARD_ANIMATION_STATE_ATTR}]`).forEach((card) => {
    card.style.display = ''
    card.removeAttribute(CARD_HIDDEN_ATTR)
    card.removeAttribute(CARD_ANIMATION_STATE_ATTR)
    card.removeAttribute(CARD_ANIMATION_DIRECTION_ATTR)
  })

  document.querySelectorAll<HTMLElement>(`.${CARD_GHOST_CLASS}`).forEach((ghost) => ghost.remove())
}

// ==================== Registration ====================

let registered = false
let storeUnsub: (() => void) | null = null

/**
 * Toggle the PvP game mode filter feature
 * - Enable: inject the toggle bar + watch for hiddenGameModes changes
 * - Disable: remove the toggle bar, restore all hidden cards, unsubscribe (hiddenGameModes config is kept)
 */
export function updateGameModeFilter(enabled: boolean) {
  if (enabled && !registered) {
    registered = true
    injector.register(tryInjectGameModeFilter)
    // Refresh immediately when the store changes (toggleMode already triggers one, but this catches external changes)
    storeUnsub = store.onChange('hiddenGameModes', () => {
      tryInjectGameModeFilter()
    })
    logger.info('[GameModeFilter] enabled ✓')
  } else if (!enabled && registered) {
    registered = false
    injector.unregister(tryInjectGameModeFilter)
    if (storeUnsub) {
      storeUnsub()
      storeUnsub = null
    }
    removeFilterBar()
    restoreAllCards()
    logger.info('[GameModeFilter] disabled')
  }
}
