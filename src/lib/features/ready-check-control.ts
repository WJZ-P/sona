/**
 * Allow declining after accepting a match
 *
 * Unlock the ReadyCheck accept/decline buttons so players can still change their mind after responding,
 * without conflicting with "auto accept".
 *
 * Design notes:
 *   1. State source - listen to /lol-matchmaking/v1/ready-check (LcuEventUri.READY_CHECK) ws events,
 *      reading playerResponse (None/Accepted/Declined), i.e. ready-check-data-player-response in the state machine.
 *   2. Targeted unlock - Accepted only re-enables "Decline", Declined only re-enables "Accept",
 *      None keeps native behavior (both are already clickable), avoiding the awkward "both lit at once".
 *   3. Trigger - purely event-driven: READY_CHECK events are pushed every second for 15s, and each push
 *      unlocks based on the latest state, without relying on DOM changes (greying is attribute/shadowRoot
 *      changes, and MutationObserver timing is unreliable and easy to miss); clean up once ChampSelect is
 *      properly entered (or ReadyCheck is left).
 *   4. Click takeover - the buttons' native handler stops handling clicks after a response, so add a click
 *      to each button that directly calls lcu.acceptMatch()/declineMatch() and notifies the auto-accept module
 *      (decline pauses it, accept resumes it).
 */

import { logger } from '@/index'
import { lcu, LcuEventUri } from '@/lib/lcu'
import type { ReadyCheck, LCUEventMessage, GameflowPhase } from '@/lib/lcu'
import { notifyUserManuallyAccepted, notifyUserManuallyDeclined } from '@/lib/features/auto-accept'

const BUTTONS_CONTAINER_SELECTOR = '.ready-check-buttons-element'
const ACCEPT_BUTTON_SELECTOR = '.ready-check-button-accept'
const DECLINE_BUTTON_SELECTOR = '.ready-check-button-decline'
/** Elements inside shadowRoot that need unlocking */
const SHADOW_BUTTON_SELECTOR = '.lol-uikit-flat-button-wrapper, .lol-uikit-flat-button'
/** Marker for elements that already have a click handler bound, to avoid double binding */
const CLICK_BOUND_ATTR = 'data-sona-readycheck-bound'

type PlayerResponse = ReadyCheck['playerResponse']

/** Polling interval during the ReadyCheck phase (ReadyCheck lasts only ~15s, so polling stays short) */
const POLL_INTERVAL_MS = 300

/** Current player's response in this ReadyCheck, deciding which button to unlock */
let currentResponse: PlayerResponse = 'None'
/** gameflow phase subscription (cleaned up when leaving ReadyCheck) */
let phaseUnsub: (() => void) | null = null
/** ready-check state subscription (WS fast path: update playerResponse and unlock) */
let readyCheckUnsub: (() => void) | null = null
/** Polling timer during the ReadyCheck phase (fallback: still works when the WS subscription does not take effect on first cold start) */
let pollTimer: ReturnType<typeof setInterval> | null = null

// ==================== Targeted unlock ====================

/** Unlock a single button: remove *-disabled from light DOM and .disabled inside shadowRoot; return how many were removed */
function unlockButton(container: Element, target: 'accept' | 'decline'): number {
  const el = container.querySelector(target === 'accept' ? ACCEPT_BUTTON_SELECTOR : DECLINE_BUTTON_SELECTOR)
  if (!el) return 0

  let removed = 0

  // light DOM: remove grey-out classes like ready-check-button-xxx-disabled
  Array.from(el.classList).forEach((cls) => {
    if (cls.endsWith('-disabled')) {
      el.classList.remove(cls)
      removed++
    }
  })

  // shadowRoot: remove disabled from wrapper / button
  el.querySelectorAll('lol-uikit-flat-button').forEach((host) => {
    const root = (host as HTMLElement).shadowRoot
    if (!root) return
    root.querySelectorAll(SHADOW_BUTTON_SELECTOR).forEach((b) => {
      if (b.classList.contains('disabled')) {
        b.classList.remove('disabled')
        removed++
      }
    })
  })

  return removed
}

/**
 * Unlock the "opposite" button based on the current response:
 *   - Accepted → enable the Decline button
 *   - Declined → enable the Accept button
 *   - None → keep native (do not interfere)
 */
function applyUnlock() {
  const container = document.querySelector(BUTTONS_CONTAINER_SELECTOR)
  if (!container) return

  if (currentResponse === 'Accepted') {
    const removed = unlockButton(container, 'decline')
    // Only log when something was actually removed, to avoid spamming every 300ms from polling
    if (removed > 0) logger.info('[ReadyCheckControl] Accepted → unlocked Decline button, removed %d disabled marker(s)', removed)
  } else if (currentResponse === 'Declined') {
    const removed = unlockButton(container, 'accept')
    if (removed > 0) logger.info('[ReadyCheckControl] Declined → unlocked Accept button, removed %d disabled marker(s)', removed)
  }
}

// ==================== Click takeover ====================

/** Record bound elements and handlers so they can all be unbound together on stop */
const boundClicks: Array<{ el: Element; handler: EventListener }> = []

function bindClickHandler(el: Element | null, kind: 'accept' | 'decline') {
  if (!el || el.hasAttribute(CLICK_BOUND_ATTR)) return
  el.setAttribute(CLICK_BOUND_ATTR, 'true')

  const handler: EventListener = () => {
    // Notify auto-accept first: manual player action takes priority; decline pauses it, accept resumes it
    if (kind === 'accept') {
      notifyUserManuallyAccepted()
    } else {
      notifyUserManuallyDeclined()
    }

    // Do not block default/bubbling so native logic (if still active) runs as usual; we only add an extra action
    const action = kind === 'accept' ? lcu.acceptMatch() : lcu.declineMatch()
    action
      .then(() => logger.info('[ReadyCheckControl] Manually %s match ✓', kind === 'accept' ? 'accepted' : 'declined'))
      .catch((err) => logger.error('[ReadyCheckControl] %s call failed:', kind, err))
  }

  el.addEventListener('click', handler)
  boundClicks.push({ el, handler })
}

function bindClickHandlers(container: Element) {
  bindClickHandler(container.querySelector(ACCEPT_BUTTON_SELECTOR), 'accept')
  bindClickHandler(container.querySelector(DECLINE_BUTTON_SELECTOR), 'decline')
}

function unbindClickHandlers() {
  for (const { el, handler } of boundClicks) {
    el.removeEventListener('click', handler)
    el.removeAttribute(CLICK_BOUND_ATTR)
  }
  boundClicks.length = 0
}

// ==================== Trigger and cleanup ====================

/**
 * Ensure the Accept/Decline buttons have click takeover (idempotent).
 * This is fully independent from "unlocking" - it only binds clicks forwarded to the LCU API,
 * and does not participate in or trigger any unlock logic.
 */
function ensureClickHandlers() {
  const container = document.querySelector(BUTTONS_CONTAINER_SELECTOR)
  if (!container) return
  bindClickHandlers(container)
}

/**
 * Refresh from the latest player response: update state + take over clicks + targeted unlock.
 * Shared entry point for WS events and polling.
 */
function refreshFromResponse(next: PlayerResponse) {
  if (next !== currentResponse) {
    currentResponse = next
    logger.info('[ReadyCheckControl] Player response changed → %s', currentResponse)
  }
  ensureClickHandlers()
  applyUnlock()
}

/** Poll ready-check state once (REST; HTTP requests are unaffected by WS subscription timing and work on cold start) */
async function pollReadyCheckOnce() {
  try {
    const rc = await lcu.getReadyCheck()
    refreshFromResponse(rc?.playerResponse ?? 'None')
  } catch {
    // Ignore errors such as ReadyCheck not existing (e.g. just left)
  }
}

/** Enter ReadyCheck: start polling (fallback when the WS subscription does not take effect on first cold start) */
function startPolling() {
  if (pollTimer) return
  logger.info('[ReadyCheckControl] Entered ReadyCheck, starting unlock polling (every %dms)', POLL_INTERVAL_MS)
  void pollReadyCheckOnce()
  pollTimer = setInterval(() => void pollReadyCheckOnce(), POLL_INTERVAL_MS)
}

function stopPolling() {
  if (pollTimer) {
    clearInterval(pollTimer)
    pollTimer = null
  }
}

/** Clean up when leaving ReadyCheck (entering ChampSelect, etc.): stop polling, unbind clicks, reset state */
function cleanup() {
  stopPolling()
  unbindClickHandlers()
  currentResponse = 'None'
}

// ==================== Lifecycle ====================

let registered = false

export function updateAllowDeclineAfterAccept(enabled: boolean) {
  logger.info('[ReadyCheckControl] updateAllowDeclineAfterAccept called → enabled=%s, registered=%s', enabled, registered)
  if (enabled && !registered) {
    registered = true
    currentResponse = 'None'

    // WS fast path: unlock immediately when READY_CHECK events are available (after hot restart), more responsive
    readyCheckUnsub = lcu.observe(LcuEventUri.READY_CHECK, (event: LCUEventMessage) => {
      const rc = event.data as ReadyCheck | null
      refreshFromResponse(rc?.playerResponse ?? 'None')
    })

    // Reliable driver: gameflow phase (works even on cold start). Enter ReadyCheck to start polling, leave to clean up
    phaseUnsub = lcu.observe(LcuEventUri.GAMEFLOW_PHASE_CHANGE, (event: LCUEventMessage) => {
      const phase = event.data as GameflowPhase
      logger.info('[ReadyCheckControl] gameflow phase changed → %s', phase)
      if (phase === 'ReadyCheck') {
        startPolling()
      } else {
        cleanup()
      }
    })

    // The plugin may be enabled while already in ReadyCheck (hot restart); catch up immediately
    lcu.getGameflowPhase().then((phase) => {
      if (phase === 'ReadyCheck') startPolling()
    }).catch(() => { /* ignore */ })

    logger.info('[ReadyCheckControl] Allow decline after accept enabled ✓')
  } else if (!enabled && registered) {
    registered = false
    if (phaseUnsub) {
      phaseUnsub()
      phaseUnsub = null
    }
    if (readyCheckUnsub) {
      readyCheckUnsub()
      readyCheckUnsub = null
    }
    cleanup()
    logger.info('[ReadyCheckControl] Allow decline after accept disabled')
  }
}
