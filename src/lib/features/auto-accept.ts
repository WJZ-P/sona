import { logger } from '@/index'
import { store } from '@/lib/store'
import { lcu, LcuEventUri } from '@/lib/lcu'
import type { LCUEventMessage, GameflowPhase, ReadyCheck } from '@/lib/lcu'

// ==================== Auto accept match ====================

const AUTO_ACCEPT_MAX_DELAY_MS = 15000

let autoAcceptUnsub: (() => void) | null = null
/** Unsubscribe handle for ready-check events, used to watch for the player's own decline (fallback safety net) */
let readyCheckUnsub: (() => void) | null = null
/** Timer scheduled for the current ReadyCheck; clear it when phase leaves ReadyCheck to avoid accidental accepts */
let autoAcceptTimer: ReturnType<typeof setTimeout> | null = null
/**
 * Whether we already auto-accepted during this ReadyCheck.
 *
 * Events keep firing during ReadyCheck; accepting every time would immediately re-accept
 * after the player manually declines, conflicting with the "allow decline after accept"
 * feature. So we accept only once when entering ReadyCheck, and reset on leaving ReadyCheck
 * (decline/timeout/entering champ select) so the next match can still be auto-accepted.
 */
let hasAcceptedThisReadyCheck = false
/**
 * Whether the user actively declined during this matchmaking session.
 *
 * After the player clicks decline, the client often immediately re-queues and pops ReadyCheck
 * again; if auto accept instant-accepts it, the player's "decline" intent gets overridden
 * repeatedly (declined and then accepted anyway). So once the player actively declines we pause
 * auto accept until the player returns to the lobby (Lobby/None) to queue again, or actively
 * accepts. Notified by the "allow decline after accept" feature.
 */
let userDeclinedThisSession = false

/**
 * Computes the delay in ms for this accept:
 *   - If minMs / maxMs is non-finite, negative, or max > 15000 -> treat as no delay (instant accept)
 *   - min > max -> invalid, instant accept
 *   - min === max -> fixed delay
 *   - otherwise random in the closed interval [min, max]
 *
 * Validation is strict: even if "the player fat-fingered 99999", we never actually sleep that long
 * and fall back to instant accept.
 */
function computeAcceptDelayMs(): number {
  const minMs = store.get('autoAcceptDelayMin')
  const maxMs = store.get('autoAcceptDelayMax')

  const isValidRange =
    Number.isFinite(minMs) && Number.isFinite(maxMs) &&
    minMs >= 0 && maxMs >= 0 &&
    maxMs <= AUTO_ACCEPT_MAX_DELAY_MS &&
    minMs <= maxMs &&
    maxMs > 0  // all zero = user didn't configure = instant accept

  if (!isValidRange) return 0

  // uniform random in [min, max]
  return Math.round(minMs + Math.random() * (maxMs - minMs))
}

function scheduleAcceptMatch() {
  // Clear any leftover timer from the previous schedule (defensive)
  if (autoAcceptTimer) {
    clearTimeout(autoAcceptTimer)
    autoAcceptTimer = null
  }

  const delayMs = computeAcceptDelayMs()

  const doAccept = () => {
    autoAcceptTimer = null
    lcu.acceptMatch()
      .then(() => logger.info('Auto accepted match ✓ (delay=%dms)', delayMs))
      .catch((err) => logger.error('Auto accept failed:', err))
  }

  if (delayMs === 0) {
    doAccept()
  } else {
    logger.info('[AutoAccept] accepting after random delay of %dms', delayMs)
    autoAcceptTimer = setTimeout(doAccept, delayMs)
  }
}

/**
 * Pauses auto accept because the player actively declined:
 *   - synchronously cancels any pending delayed accept (crucial: cancel immediately even if the delay hasn't elapsed)
 *   - marks this round as handled + pauses for the session, so re-queuing doesn't instant-accept
 */
function suppressAutoAcceptForDecline(source: string) {
  const hadPending = autoAcceptTimer != null
  if (autoAcceptTimer) {
    clearTimeout(autoAcceptTimer)
    autoAcceptTimer = null
  }

  // Don't log again if already paused with no pending timer
  if (userDeclinedThisSession && !hadPending) return

  userDeclinedThisSession = true
  hasAcceptedThisReadyCheck = true
  logger.info('[AutoAccept] player declined (%s); cancelled pending accept and paused auto accept until back in lobby', source)
}

/**
 * Notification: the player actively declined the match (clicked in the "allow decline after accept" feature).
 * Synchronously cancels a not-yet-fired delayed accept, preventing "3s delay, player declines at 2s, still accepted".
 */
export function notifyUserManuallyDeclined() {
  suppressAutoAcceptForDecline('click')
}

/**
 * Notification: the player actively accepted the match (clicked in the "allow decline after accept" feature).
 * Lifts the "active decline" pause so auto accept can resume.
 */
export function notifyUserManuallyAccepted() {
  if (userDeclinedThisSession) {
    userDeclinedThisSession = false
    logger.info('[AutoAccept] player actively accepted; resuming auto accept')
  }
}

export function updateAutoAccept(enabled: boolean) {
  if (enabled && !autoAcceptUnsub) {
    autoAcceptUnsub = lcu.observe(LcuEventUri.GAMEFLOW_PHASE_CHANGE, (event: LCUEventMessage) => {
      const phase = event.data as GameflowPhase
      if (phase === 'ReadyCheck') {
        // Accept only once per ReadyCheck; skip auto accept if the player already actively declined this session
        if (!hasAcceptedThisReadyCheck && !userDeclinedThisSession) {
          hasAcceptedThisReadyCheck = true
          scheduleAcceptMatch()
        }
      } else {
        // Leaving ReadyCheck (player manually declined / timed out / teammate declined / entered champ select):
        // reset the once-per-check flag so the next match can still be auto-accepted; also clear any leftover
        // delayed timer to avoid accidental accepts
        hasAcceptedThisReadyCheck = false
        if (autoAcceptTimer) {
          clearTimeout(autoAcceptTimer)
          autoAcceptTimer = null
        }
        // Back in lobby / idle = new matchmaking session, lift the "active decline" pause
        if (phase === 'Lobby' || phase === 'None') {
          userDeclinedThisSession = false
        }
      }
    })
    // Fallback safety net: independent of the "allow decline after accept" feature; as soon as this
    // player's response becomes Declined (native button / our button / any route), immediately cancel
    // pending accepts and pause
    readyCheckUnsub = lcu.observe(LcuEventUri.READY_CHECK, (event: LCUEventMessage) => {
      const rc = event.data as ReadyCheck | null
      if (rc?.playerResponse === 'Declined') {
        suppressAutoAcceptForDecline('ready-check')
      }
    })
    logger.info('Auto accept enabled ✓')
  } else if (!enabled && autoAcceptUnsub) {
    autoAcceptUnsub()
    autoAcceptUnsub = null
    if (readyCheckUnsub) {
      readyCheckUnsub()
      readyCheckUnsub = null
    }
    hasAcceptedThisReadyCheck = false
    userDeclinedThisSession = false
    if (autoAcceptTimer) {
      clearTimeout(autoAcceptTimer)
      autoAcceptTimer = null
    }
    logger.info('Auto accept disabled')
  }
}
