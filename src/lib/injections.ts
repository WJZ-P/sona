/**
 * Injection registry
 *
 * All elements that need to be injected into the League Client DOM are defined here.
 * Each injection point is a tryInjectXxx function, scheduled centrally through InjectorManager.
 *
 * To add a new injection point, just:
 * 1. Write a tryInjectXxx(): boolean function
 * 2. Call injector.register(tryInjectXxx) in registerAllInjections()
 */

import { logger } from '@/index'
import { injector } from '@/lib/InjectorManager'
import { store } from '@/lib/store'
import { openModal, onModalVisibilityChange } from '@/lib/modal'
import sonaIcon from '../../assets/Champie_Sona_profileicon.webp'
import { lcu, LcuEventUri, type LCUEventMessage } from '@/lib/lcu'
import type { Availability, ChatMe } from '@/lib/lcu'
import { sleep } from '@/lib/utils'
import { getPuuid } from '@/lib/assets'
import { getUpdateState, onUpdateStateChange } from '@/lib/update-checker'
import {
  decodeSonaStatusPayload,
  embedSonaStatusPayload,
  stripAvatarStatusPayload,
} from '@/lib/features/beautify-client/avatar-status-sync'

/** Common marker: identifies a DOM element taken over by Sona to prevent duplicate binding */
const HIJACKED_ATTR = 'data-sona-hijacked'

function replaceVisibleStatusPreservingSonaPayload(
  currentStatusMessage: string | null | undefined,
  visibleStatusMessage: string,
): string {
  const payload = decodeSonaStatusPayload(currentStatusMessage)
  return payload ? embedSonaStatusPayload(visibleStatusMessage, payload) : visibleStatusMessage
}

// ==================== Sona entry button ====================

const BUTTON_ID = 'sona-entry-btn'
const BUTTON_HIDDEN_CLASS = 'sona-entry-btn--hidden'
let entryButtonVisibilityUnsubscribe: (() => void) | null = null

function applyEntryButtonVisibility(button: HTMLElement, hidden = store.get('hideSonaIcon')) {
  button.classList.toggle(BUTTON_HIDDEN_CLASS, hidden)
  button.setAttribute('aria-hidden', String(hidden))
}

function syncEntryButtonVisibility(hidden = store.get('hideSonaIcon')) {
  const button = document.getElementById(BUTTON_ID)
  if (button) applyEntryButtonVisibility(button, hidden)
}

/**
 * Create the Sona entry button DOM element
 */
function createEntryButton(): HTMLElement {
  const btn = document.createElement('div')
  btn.id = BUTTON_ID
  btn.className = 'sona-entry-btn'
  applyEntryButtonVisibility(btn)

  btn.innerHTML = `
    <img class="sona-entry-icon" src="${sonaIcon}" alt="Sona" />
    <span class="sona-entry-update-badge" aria-hidden="true">!</span>
  `

  // Prevent underlying client mousedown/mouseup events from passing through
  btn.addEventListener('mousedown', (e) => e.stopPropagation())
  btn.addEventListener('mouseup', (e) => e.stopPropagation())

  btn.addEventListener('click', (e) => {
    e.stopPropagation()
    openModal()
    logger.info('Modal opened')
  })

  // Sync the active state when the modal closes
  onModalVisibilityChange((visible) => {
    btn.classList.toggle('sona-entry-btn--active', visible)
  })

  const syncUpdateBadge = () => {
    btn.classList.toggle('sona-entry-btn--has-update', getUpdateState().status === 'available')
  }
  syncUpdateBadge()
  onUpdateStateChange(syncUpdateBadge)

  return btn
}

/**
 * Injection task: Sona entry button
 * Injected to the left of the Play button, with self-healing (automatically restored if removed)
 */
function tryInjectSonaButton(): boolean {
  const existingButton = document.getElementById(BUTTON_ID)
  if (existingButton?.isConnected) {
    applyEntryButtonVisibility(existingButton)
    return true
  }

  const playButtonContainer = document.querySelector('.play-button-container')
  if (!playButtonContainer?.parentElement) return false

  const parent = playButtonContainer.parentElement
  parent.insertBefore(createEntryButton(), playButtonContainer)

  logger.info('Entry button injected ✓ (beside play button)')
  return true
}


// ==================== Take over the availability toggle button ====================



const MENU_ID = 'sona-availability-menu'

const AVAILABILITY_OPTIONS: { value: Availability; label: string }[] = [
  { value: 'chat', label: 'Online' },
  { value: 'away', label: 'Away' },
  //{ value: 'dnd', label: 'Do Not Disturb' }, // Do Not Disturb looks the same as Away, so keeping one is enough
  { value: 'offline', label: 'Invisible' },
  { value: 'mobile', label: 'Mobile' },
]

/** Cached current status (initialized from store) */
let currentAvailability: Availability = store.get('availability') as Availability
  /**
 * Whether the player has "actually manually clicked" Invisible (offline). Only tracks Invisible:
 * after manually selecting Invisible, if the client auto-changes to "In Game" etc. when entering a game,
 * force it back to Invisible; manually clicking any other mode (Online/Away/Mobile) sets it to null, no forcing.
 * Initialized from store (only when last saved as Invisible), so the intent to stay Invisible survives a restart.
 */
let userSelectedAvailability: Availability | null =
  (store.get('availability') as Availability) === 'offline' ? 'offline' : null
let statusPersistencePausedForVerify = false

/** Get the saved status message for the current account */
function getSavedStatus(): string {
  return stripAvatarStatusPayload(store.get('statusMessage')[getPuuid()] ?? '')
}

/** Save the status message for the current account */
function setSavedStatus(msg: string) {
  const visibleStatus = stripAvatarStatusPayload(msg)
  const map = { ...store.get('statusMessage') }
  if (visibleStatus) {
    map[getPuuid()] = visibleStatus
  } else {
    delete map[getPuuid()]
  }
  store.set('statusMessage', map)
}

/**
 * Restore the persisted availability and status message on startup
 *
 * [Important safeguard] Only restore during the "idle" gameflow phases (None / Lobby), otherwise it fights Riot's underlying state machine:
 *   - When the player is in ChampSelect / InProgress / EndOfGame etc., the client's C++ layer takes over
 *     the lol object (writing "In Champ Select / In Game"). If we force PUT availability=chat at that point,
 *     the XMPP payload becomes a chimera of "green dot + In Game text"; the microphone disconnecting
 *     automatically might be related to this too?
 *
 * Also: right after LCU startup, the chat server (XMPP) isn't connected yet, and getChatMe may return a fake offline.
 * So the restore is done only once, without periodic correction.
 */
async function restoreAvailabilityAndStatus() {
  try {
    logger.info('[Availability] Starting restore of persisted state...')

    // If in-game or in any other active state, let it be without changes, to avoid the mic-mute bug.
    const phase = await lcu.getGameflowPhase()
    if (phase !== 'None' && phase !== 'Lobby') {
      logger.info('[Availability] Current phase is %s, skipping state restore (to avoid conflicting with the underlying state machine)', phase)
      return
    }

    const me = await lcu.getChatMe()
    const savedAvailability = store.get('availability') as Availability
    const savedStatus = getSavedStatus()

    logger.info(
      '[Availability] Current state snapshot: client.availability=%s, client.statusMessage=%s | saved.availability=%s, saved.statusMessage=%s',
      me.availability, JSON.stringify(me.statusMessage),
      savedAvailability, JSON.stringify(savedStatus),
    )

    // 2. Restore availability (do not restore away; the client sets it automatically and it should not be a startup default)
    if (savedAvailability && savedAvailability !== 'away' && savedAvailability !== me.availability) {
      try {
        await lcu.setAvailability(savedAvailability)
        logger.info('[Availability] Wrote availability: %s', savedAvailability)
      } catch (err) {
        logger.warn('[Availability] Failed to write availability (will verify again later):', err)
      }
      currentAvailability = savedAvailability
    } else {
      logger.info('[Availability] availability does not need restore (already matches store / not configured)')
      currentAvailability = me.availability
    }

    // 3. Status message handling (same policy: one-time write, no verification)
    //    - Client has no status (null / non-string / empty string) + store has a valid status → write
    //    - Client has a valid status → sync to store
    //    - Non-string / empty string never written to store, to avoid polluting it with empty values
    const clientStatus = hasContent(me.statusMessage) ? stripAvatarStatusPayload(me.statusMessage as string) : ''
    if (clientStatus === '' && hasContent(savedStatus)) {
      try {
        await lcu.setStatusMessage(replaceVisibleStatusPreservingSonaPayload(me.statusMessage, savedStatus))
        logger.info('[Availability] Wrote statusMessage: %s', savedStatus)
      } catch (err) {
        logger.warn('[Availability] Failed to write statusMessage (will verify again later):', err)
      }
    } else if (clientStatus !== '') {
      if (clientStatus !== savedStatus) {
        setSavedStatus(clientStatus)
        logger.info('[Availability] Client status differs from store, wrote it back to store: %s', clientStatus)
      } else {
        logger.info('[Availability] statusMessage does not need restore (client matches store)')
      }
    } else {
      logger.info('[Availability] Client has no status and store has none either, skipping')
    }
  } catch (err) {
    logger.warn('[Availability] Failed to restore availability/status:', err)
  }
}

/**
 * **Delayed verification** after subscribing to WS.
 *
 * Background:
 *   On a full client restart, there is a time window:
 *     T0: Sona restore writes status → client PUT returns success
 *     T1: Our WS listeners are attached
 *     T2: The client's own late XMPP initialization completes and pushes a "clean initial state" to chat/me → status cleared
 *   In theory our WS can catch the T2 push, but the client may take a local "sync" path instead of the event path,
 *   so our listener never fires -- the symptom is "the write-success log is printed, but the client still shows empty".
 *
 * Solution:
 *   After attaching WS, wait a while (let the client finish all startup syncing), then fetch /lol-chat/v1/me again to check:
 *     - If it still differs from store → write again (the client is stable by now, so the write will definitely take effect)
 *     - If it matches → restore really succeeded, do nothing
 */
const AVAILABILITY_VERIFY_DELAYS_MS = [2000, 3000, 4000] as const

async function verifyAvailabilitySnapshot(label: string) {
  try {
    const phase = await lcu.getGameflowPhase()
    if (phase !== 'None' && phase !== 'Lobby') {
      logger.info('[Availability] Phase is %s during delayed verification (%s), skipping', label, phase)
      return
    }

    const me = await lcu.getChatMe()
    const savedAvailability = store.get('availability') as Availability
    const savedStatus = getSavedStatus()

    const clientStatus = hasContent(me.statusMessage) ? stripAvatarStatusPayload(me.statusMessage as string) : ''

    logger.info(
      '[Availability] Delayed verification (%s) snapshot: client.availability=%s, client.statusMessage=%s | saved.availability=%s, saved.statusMessage=%s',
      label,
      me.availability, JSON.stringify(me.statusMessage),
      savedAvailability, JSON.stringify(savedStatus),
    )

    // Verify availability
    if (savedAvailability && savedAvailability !== me.availability) {
      logger.warn('[Availability] Delayed verification (%s) found availability reverted by the client, writing again: %s', label, savedAvailability)
      await lcu.setAvailability(savedAvailability).catch((err) => {
        logger.warn('[Availability] Delayed verification (%s) failed to write availability:', label, err)
      })
    }

    // Verify statusMessage
    if (hasContent(savedStatus) && clientStatus !== savedStatus) {
      logger.warn('[Availability] Delayed verification (%s) found statusMessage reverted by the client ("%s" → "%s"), writing again', label, savedStatus, clientStatus)
      await lcu.setStatusMessage(replaceVisibleStatusPreservingSonaPayload(me.statusMessage, savedStatus)).catch((err) => {
        logger.warn('[Availability] Delayed verification (%s) failed to write statusMessage:', label, err)
      })
    }
  } catch (err) {
    logger.warn('[Availability] Delayed verification (%s) failed:', label, err)
  }
}

async function verifyAfterSubscribe() {
  // The client's presence may arrive late and be written back multiple times during startup; protect status/availability over several rounds.
  try {
    let elapsed = 0
    for (const delay of AVAILABILITY_VERIFY_DELAYS_MS) {
      await sleep(delay - elapsed)
      elapsed = delay
      await verifyAvailabilitySnapshot(`${delay}ms`)
    }
  } finally {
    statusPersistencePausedForVerify = false
    logger.info('[Availability] Delayed verification protection window ended, resuming status change persistence')
  }
}

/** Determine whether a value counts as "valid status content": it must be a non-empty string */
function hasContent(v: unknown): v is string {
  return typeof v === 'string' && v.length > 0
}

/**
 * Subscribe to real-time changes of /lol-chat/v1/me and sync the client's availability/statusMessage to store.
 *
 * Scenario being solved:
 *   The player edits their status in the **client's native status input box** (unlocked by unlockStatus) → client PUT /lol-chat/v1/me
 *   → we previously only fetched a snapshot once at startup, so if the player edits their status without restarting Sona,
 *   the store would never update.
 *
 * Sync policy:
 *   - Like restoreAvailabilityAndStatus, only sync in None/Lobby phases to avoid capturing auto statuses like "In Champ Select / In Game XX"
 *   - Availability writes are already handled by the menu click logic; this only does one-way sync of "client-initiated changes"
 */
let chatMeUnsub: (() => void) | null = null

function subscribeChatMeSync() {
  if (chatMeUnsub) return // Already subscribed

  chatMeUnsub = lcu.observe(LcuEventUri.CHAT_ME, async (event: LCUEventMessage) => {
    const me = event.data as ChatMe | null
    if (!me) return

    // Strong enforcement (not phase-limited): after the player manually selects Invisible, the client auto-changes
    // the status to "In Game" (dnd/chat etc.) when entering a game; if a deviation is detected here, force it back
    // to Invisible until the player manually clicks another availability mode.
    if (userSelectedAvailability === 'offline' && me.availability && me.availability !== 'offline') {
      logger.info('[Availability] Invisible was changed by the client to %s, forcing it back to Invisible', me.availability)
      lcu.setAvailability('offline')
        .then(() => { currentAvailability = 'offline' })
        .catch((err) => logger.warn('[Availability] Failed to force Invisible:', err))
      return
    }

    // Only sync during idle phases, to avoid saving auto statuses like "In Champ Select XX" by mistake
    try {
      const phase = await lcu.getGameflowPhase()
      if (phase !== 'None' && phase !== 'Lobby') return
    } catch {
      // If phase can't be fetched, conservatively don't sync
      return
    }

    // Sync status: don't write to store during the startup delayed-verification protection window, to avoid mistaking
    // temporary states like client reverts / avatar zero-width padding writes for player-initiated status changes.
    if (statusPersistencePausedForVerify) {
      if (hasContent(me.statusMessage)) {
        logger.info('[Availability] Ignoring status change during delayed verification protection window, not persisting: %s', me.statusMessage)
      }
    } else if (hasContent(me.statusMessage)) {
      const visibleStatusMessage = stripAvatarStatusPayload(me.statusMessage as string)
      const savedStatus = getSavedStatus()
      if (hasContent(visibleStatusMessage) && visibleStatusMessage !== savedStatus) {
        setSavedStatus(visibleStatusMessage)
        logger.info('[Availability] Status changed → persisted: %s', visibleStatusMessage)
      }
    }

    // Sync availability (the menu click path already wrote to store once; this is a fallback, e.g. if the player changes
    // availability from another plugin / CLI tool, we capture it too)
    // Note: don't persist away status, because the client sets it automatically (player idle for a while),
    // and it should not be the default on next startup
    if (me.availability && me.availability !== 'away' && store.get('availability') !== me.availability) {
      store.set('availability', me.availability)
      currentAvailability = me.availability
      logger.info('[Availability] Availability changed → persisted: %s', me.availability)
    }
  })

  logger.info('[Availability] Subscribed to /lol-chat/v1/me real-time sync')
}

function unsubscribeChatMeSync() {
  if (chatMeUnsub) {
    chatMeUnsub()
    chatMeUnsub = null
    logger.info('[Availability] Unsubscribed from /lol-chat/v1/me')
  }
}

/** Close an existing menu */
function closeAvailabilityMenu() {
  document.getElementById(MENU_ID)?.remove()
}

/** Create and show the status selection menu */
function showAvailabilityMenu(anchor: HTMLElement) {
  closeAvailabilityMenu()

  const menu = document.createElement('div')
  menu.id = MENU_ID
  menu.className = 'sona-availability-menu'

  for (const option of AVAILABILITY_OPTIONS) {
    const btn = document.createElement('button')
    btn.className = `sona-availability-option${currentAvailability === option.value ? ' sona-availability-option--active' : ''}`
    btn.type = 'button'
    btn.innerHTML = `
      <span class="sona-availability-dot sona-availability-dot--${option.value}"></span>
      <span>${option.label}</span>
    `

    btn.addEventListener('mousedown', (e) => e.stopPropagation())
    btn.addEventListener('click', (e) => {
      e.stopPropagation()
      e.stopImmediatePropagation()

      // Record only Invisible: only manual Invisible selection is forced to persist; manually clicking any other mode clears the enforcement
      userSelectedAvailability = option.value === 'offline' ? 'offline' : null

      if (option.value !== currentAvailability) {
        currentAvailability = option.value

        // Check the current phase before writing to store: only persist during idle phases (None/Lobby).
        // A temporary switch during In Game / Champ Select / End of Game should not become the "default on next startup",
        // otherwise it snowballs: "player switches to DND in game → next startup restores DND → triggers the chimera again".
        // Also don't persist away status; the client sets it automatically (player idle for a while),
        // and it should not be the default on next startup.
        lcu.getGameflowPhase()
          .then((phase) => {
            if ((phase === 'None' || phase === 'Lobby') && option.value !== 'away') {
              store.set('availability', option.value)
              logger.info('[Availability] Persisted: %s (phase=%s)', option.value, phase)
            } else {
              logger.info('[Availability] Temporary switch only (phase %s, not persisted)', phase)
            }
          })
          .catch(() => {
            // If phase can't be fetched, conservatively don't write to store
            logger.warn('[Availability] Could not get gameflow phase, skipping persistence')
          })

        // The PUT availability request itself is not phase-limited -- if the user clicked it, send it as the user intends
        lcu.setAvailability(option.value)
          .then(() => logger.info('[Availability] Switched: %s', option.value))
          .catch((err) => logger.error('[Availability] Switch failed:', err))
      }
      closeAvailabilityMenu()
    }, true)

    menu.appendChild(btn)
  }

  // Compute fixed positioning coordinates based on the anchor's position
  const rect = anchor.getBoundingClientRect()
  menu.style.top = `${rect.bottom + 6}px`
  menu.style.left = `${rect.left + rect.width / 2 - 6}px` // 60 ≈ min-width/2

  document.body.appendChild(menu)

  // Close when clicking outside
  const onOutsideClick = (e: MouseEvent) => {
    if (!menu.contains(e.target as Node)) {
      closeAvailabilityMenu()
      document.removeEventListener('mousedown', onOutsideClick, true)
    }
  }
  // Delay binding by one frame to avoid the current click immediately closing the menu
  requestAnimationFrame(() => {
    document.addEventListener('mousedown', onOutsideClick, true)
  })
}

/** Whether the "unlock availability toggle" feature is enabled (controlled by the toggle in features.ts) */
let availabilityHijackEnabled = false

/** Set the toggle state (called by features.ts) */
export function setAvailabilityHijackEnabled(enabled: boolean) {
  availabilityHijackEnabled = enabled
  if (enabled) {
    // When enabled: register the status menu takeover task. restore is handled centrally by registerAllInjections, so not duplicated here.
    injector.register(tryHijackAvailabilityHitbox)
  } else {
    // When disabled: unregister the injection task and close any menu that may be open
    injector.unregister(tryHijackAvailabilityHitbox)
    closeAvailabilityMenu()
  }
}

/**
 * Injection task: take over click events on .lol-social-availability-hitbox
 * Block the client's original logic and replace it with the custom status selection menu
 *
 * Note: the event listener can only be bound once (HIJACKED_ATTR ensures idempotence);
 *    when the toggle is off, the availabilityHijackEnabled flag lets the listener pass through the client's original logic.
 */
function tryHijackAvailabilityHitbox(): boolean {
  const hitbox = document.querySelector(`.social-identity-block .lol-social-availability-hitbox:not([${HIJACKED_ATTR}])`) as HTMLElement | null
  if (!hitbox) return true

  hitbox.setAttribute(HIJACKED_ATTR, 'true')

  hitbox.addEventListener('click', (e) => {
    // Toggle off: pass through and use the client's default behavior
    if (!availabilityHijackEnabled) return

    e.stopPropagation()
    e.stopImmediatePropagation()
    e.preventDefault()
    logger.debug('Availability hitbox clicked')
    // Close if already open, otherwise open
    if (document.getElementById(MENU_ID)) {
      closeAvailabilityMenu()
      logger.debug('Availability menu closed')
    } else {
      showAvailabilityMenu(hitbox)
      logger.debug('Availability menu shown')
    }
  }, true)

  logger.info('Availability hitbox hijacked ✓')
  return true
}

// ==================== Hide the Teamfight Tactics entry ====================

/** Whether the "hide Teamfight Tactics entry" feature is enabled */
let hideTFTEnabled = false

/** Set the toggle state (called by features.ts) */
export function setHideTFTEnabled(enabled: boolean) {
  hideTFTEnabled = enabled
  if (enabled) {
    injector.register(tryRemoveTFT)
  } else {
    injector.unregister(tryRemoveTFT)
    // Restore hidden elements: remove the data-sona-hidden marker so they show again
    document.querySelectorAll(`[${HIJACKED_ATTR}-tft]`).forEach((el) => {
      (el as HTMLElement).style.display = ''
      el.removeAttribute(`${HIJACKED_ATTR}-tft`)
    })
  }
}

const TFT_HIDDEN_ATTR = `${HIJACKED_ATTR}-tft`

/**
 * Injection task: hide the Teamfight Tactics entry
 * Hide the TFT menu item in the top navbar
 */
function tryRemoveTFT(): boolean {
  if (!hideTFTEnabled) return true

  // Top navbar TFT menu item. Since 16.23, the CN server class changed from menu_item_navbar_tft to the localized
  // name menu_item_云顶之弈; match both for compatibility with old and new clients.
  const navItems = document.querySelectorAll(
    `.menu_item_navbar_tft:not([${TFT_HIDDEN_ATTR}]), .menu_item_云顶之弈:not([${TFT_HIDDEN_ATTR}])`,
  )
  navItems.forEach((navItem) => {
    navItem.setAttribute(TFT_HIDDEN_ATTR, 'true')
    ;(navItem as HTMLElement).style.display = 'none'
  })

  // Main screen TFT game mode card
  // const gameCard = document.querySelector(`[data-game-mode="TFT"].game-type-card:not([${TFT_HIDDEN_ATTR}])`)
  // if (gameCard) {
  //   gameCard.setAttribute(TFT_HIDDEN_ATTR, 'true')
  //   ;(gameCard as HTMLElement).style.display = 'none'
  // }

  return true
}

// ==================== Hide the Classic mode entry ====================

/** Whether the "hide Classic mode entry" feature is enabled */
let hideClassicModeEnabled = false

const CLASSIC_MODE_HIDDEN_ATTR = `${HIJACKED_ATTR}-classic-mode`

/** Set the toggle state (called by features.ts) */
export function setHideClassicModeEnabled(enabled: boolean) {
  hideClassicModeEnabled = enabled
  if (enabled) {
    injector.register(tryRemoveClassicMode)
  } else {
    injector.unregister(tryRemoveClassicMode)
    // Restore hidden elements: remove the marker so they show again
    document.querySelectorAll(`[${CLASSIC_MODE_HIDDEN_ATTR}]`).forEach((el) => {
      (el as HTMLElement).style.display = ''
      el.removeAttribute(CLASSIC_MODE_HIDDEN_ATTR)
    })
  }
}

/**
 * Injection task: hide the Classic mode entry
 * Hide the Classic mode menu item in the top navbar
 */
function tryRemoveClassicMode(): boolean {
  if (!hideClassicModeEnabled) return true

  // Top navbar Classic mode menu item
  const navItem = document.querySelector(`.menu_item_navbar_demacia:not([${CLASSIC_MODE_HIDDEN_ATTR}])`)
  if (navItem) {
    navItem.setAttribute(CLASSIC_MODE_HIDDEN_ATTR, 'true')
    ;(navItem as HTMLElement).style.display = 'none'
  }

  return true
}

// ==================== Hide right-side navbar text ====================

/** Whether the "hide right-side navbar text" feature is enabled */
let hideRightNavTextEnabled = false

const NAV_TEXT_HIDDEN_ATTR = `${HIJACKED_ATTR}-nav-text`
const NAV_TEXT_ELEMENT_HIDDEN_ATTR = `${NAV_TEXT_HIDDEN_ATTR}-element`

function getRightNavTextElements(nav: Element): HTMLElement[] {
  const textElements = new Set<HTMLElement>()

  nav.querySelectorAll<HTMLElement>('.menu-item-small-text').forEach((text) => textElements.add(text))
  nav.querySelectorAll('lol-uikit-navigation-item').forEach((item) => {
    const shadowRoot = (item as HTMLElement).shadowRoot
    shadowRoot?.querySelectorAll<HTMLElement>('.menu-item-small-text').forEach((text) => textElements.add(text))
  })

  return Array.from(textElements)
}

function restoreRightNavText() {
  document.querySelectorAll('.right-nav-menu').forEach((nav) => {
    const wasHiddenBySona = nav.hasAttribute(NAV_TEXT_HIDDEN_ATTR)
    nav.removeAttribute(NAV_TEXT_HIDDEN_ATTR)

    getRightNavTextElements(nav).forEach((text) => {
      if (text.hasAttribute(NAV_TEXT_ELEMENT_HIDDEN_ATTR) || (wasHiddenBySona && text.style.display === 'none')) {
        text.style.removeProperty('display')
        text.removeAttribute(NAV_TEXT_ELEMENT_HIDDEN_ATTR)
      }
    })
  })
}

/** Set the toggle state (called by features.ts) */
export function setHideRightNavTextEnabled(enabled: boolean) {
  hideRightNavTextEnabled = enabled
  if (enabled) {
    injector.register(tryHideRightNavText)
  } else {
    injector.unregister(tryHideRightNavText)
    restoreRightNavText()
  }
}

/**
 * Injection task: hide right-side navbar text on the home screen
 * Find all lol-uikit-navigation-item inside right-nav-menu and access shadowRoot to hide menu-item-small-text
 */
function tryHideRightNavText(): boolean {
  if (!hideRightNavTextEnabled) return true

  const navs = document.querySelectorAll('.right-nav-menu')
  if (navs.length === 0) return true

  let hiddenCount = 0
  navs.forEach((nav) => {
    // Combined with global CSS, the container state automatically covers text nodes that Ember creates later.
    nav.setAttribute(NAV_TEXT_HIDDEN_ATTR, 'true')

    getRightNavTextElements(nav).forEach((text) => {
      const alreadyHidden = text.hasAttribute(NAV_TEXT_ELEMENT_HIDDEN_ATTR)
        && text.style.getPropertyValue('display') === 'none'
        && text.style.getPropertyPriority('display') === 'important'
      if (alreadyHidden) return

      text.style.setProperty('display', 'none', 'important')
      text.setAttribute(NAV_TEXT_ELEMENT_HIDDEN_ATTR, 'true')
      hiddenCount++
    })
  })

  if (hiddenCount > 0) {
    logger.info('[HideRightNavText] Hid or repaired %d right-side nav text nodes', hiddenCount)
  }
  return true
}

// ==================== Register all injection points ====================

/**
 * Register all injection tasks and start the global DOM guard
 * Call once in load() of index.tsx
 */
export function registerAllInjections() {
  injector.register(tryInjectSonaButton)
  if (!entryButtonVisibilityUnsubscribe) {
    entryButtonVisibilityUnsubscribe = store.onChange('hideSonaIcon', syncEntryButtonVisibility)
  }
  // tryHijackAvailabilityHitbox is registered on demand by the unlockAvailability toggle in features.ts

  // Status sync startup order (important!):
  //   1. First actively fetch a ChatMe snapshot for restore: align store and client state (write only, no verification)
  //   2. Then subscribe to /lol-chat/v1/me real-time events: handle all subsequent changes
  //   3. After subscribing, wait 3s and verify once: covers the time window where "restore write succeeded but the client later clears the status"
  //
  // Why put verification after subscribe?
  //   On a full client restart, the client's own XMPP init is later than Sona's, and it may push /lol-chat/v1/me
  //   to a "clean initial state" (status cleared) at T2. In theory our WS can catch this push, but the client sometimes takes
  //   a "local sync" path instead of the event path, so the listener never fires. So the most reliable approach is: verify again after subscribing.
  restoreAvailabilityAndStatus().finally(() => {
    // Whether restore succeeds or fails, attach the listener -- otherwise later status edits by the player can't be captured
    statusPersistencePausedForVerify = true
    subscribeChatMeSync()
    // Do a delayed verification after attaching listeners (fire-and-forget, doesn't block injector.start)
    verifyAfterSubscribe()
  })

  injector.start()
}

/** For testing/cleanup (not actually called, since the plugin lifecycle is process-wide) */
export function unregisterAllInjections() {
  entryButtonVisibilityUnsubscribe?.()
  entryButtonVisibilityUnsubscribe = null
  unsubscribeChatMeSync()
}
