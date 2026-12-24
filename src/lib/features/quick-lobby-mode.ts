/**
 * Quick Lobby Mode
 *
 * Background:
 *   When clicking the big Play button on the home page, the client first expands the
 *   "game mode selection" panel, and the player has to click the desired mode again to
 *   enter the lobby. For players who always play a single mode, that's one extra step.
 *
 * Approach:
 *   Bind a capture-phase click listener to `.play-button-content`:
 *     - When the feature is enabled, intercept the native expand behavior
 *       (stopImmediatePropagation + preventDefault) and directly call
 *       `lcu.createLobby(target queueId)` to enter the configured target queue's lobby
 *     - The target queue ID is read live from the store on click, so changing the dropdown
 *       doesn't require restarting the feature
 *
 *   Why capture:
 *     The client's click handling uses bubbling delegation. The capture phase fires on the
 *     button element before bubbling, so combined with stopPropagation we can intercept the
 *     event before it reaches the delegated handler and block the native expand.
 */

import { logger } from '@/index'
import { lcu, LcuEventUri, type LCUEventMessage } from '@/lib/lcu'
import { store } from '@/lib/store'
import { injector } from '@/lib/InjectorManager'
import type { GameflowPhase } from '@/types/lcu'

const PLAY_BUTTON_SELECTOR = '.play-button-container'
const BOUND_ATTR = 'data-sona-quick-lobby-bound'

let registered = false
let phaseUnsub: (() => void) | null = null
// Cache of the current gameflow phase. Click interception must be synchronous (preventDefault
// can't wait for async), so the phase is cached live and read synchronously on click.
// Empty initially means unknown -> always let the native logic through.
let currentPhase: GameflowPhase | '' = ''

async function handlePlayClick(e: Event) {
  if (!store.get('quickLobbyMode')) return

  // Only take over when completely idle (None). In any non-None state (lobby/matching/champ select/etc.)
  // let the native logic through, otherwise native clicks like "return to lobby" would be blocked too,
  // leaving the player unable to get back.
  if (currentPhase !== 'None') return

  const queueId = store.get('quickLobbyQueueId')
  if (!queueId || queueId <= 0) {
    logger.warn('[QuickLobby] no target queue configured; letting native Play behavior through')
    return
  }

  // Intercept the native "expand mode selection" and enter the target queue lobby directly
  e.stopImmediatePropagation()
  e.stopPropagation()
  e.preventDefault()

  try {
    await lcu.createLobby(queueId)
    logger.info('[QuickLobby] quick-created lobby -> queueId=%d ✓', queueId)
  } catch (err) {
    logger.error('[QuickLobby] failed to create lobby queueId=%d:', queueId, err)
  }
}

/** Bind the Play button click listener (idempotent) */
function tryBindPlayButton(): boolean {
  const btn = document.querySelector(PLAY_BUTTON_SELECTOR)
  if (!btn) return false
  if (btn.getAttribute(BOUND_ATTR) === 'true') return true

  btn.addEventListener('click', handlePlayClick, true)
  btn.setAttribute(BOUND_ATTR, 'true')
  logger.info('[QuickLobby] bound Play button click listener ✓')
  return true
}

function unbindPlayButtons() {
  document.querySelectorAll(`[${BOUND_ATTR}]`).forEach((btn) => {
    btn.removeEventListener('click', handlePlayClick, true)
    btn.removeAttribute(BOUND_ATTR)
  })
}

/** Enable/disable "Quick Lobby Mode" */
export function updateQuickLobbyMode(enabled: boolean) {
  if (enabled && !registered) {
    registered = true
    injector.register(tryBindPlayButton)

    // Track the gameflow phase live for synchronous checks on click
    phaseUnsub = lcu.observe(LcuEventUri.GAMEFLOW_PHASE_CHANGE, (event: LCUEventMessage) => {
      currentPhase = event.data as GameflowPhase
    })
    lcu.getGameflowPhase()
      .then((phase) => { currentPhase = phase })
      .catch(() => { /* ignore */ })

    logger.info('[QuickLobby] Quick Lobby Mode enabled ✓')
  } else if (!enabled && registered) {
    registered = false
    injector.unregister(tryBindPlayButton)
    unbindPlayButtons()
    if (phaseUnsub) {
      phaseUnsub()
      phaseUnsub = null
    }
    currentPhase = ''
    logger.info('[QuickLobby] Quick Lobby Mode disabled')
  }
}
