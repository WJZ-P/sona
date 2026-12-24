import { createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { logger } from '@/index'
import { lcu, LcuEventUri } from '@/lib/lcu'
import type { LCUEventMessage, GameflowPhase } from '@/lib/lcu'
import { injector } from '@/lib/InjectorManager'
import { GameAnalysisModal } from '@/components/ui/GameAnalysisModal'

// ==================== Auto-popup match analysis on entering game ====================

/** Standalone React root for GameAnalysisModal */
let gameAnalysisRoot: Root | null = null
let gameAnalysisContainer: HTMLDivElement | null = null
let gameAnalysisCloseTimer: number | null = null
let popupRequestToken = 0
let autoPopupAttempted = false

const MODAL_CLOSE_ANIMATION_MS = 240

function showGameAnalysisModal() {
  if (gameAnalysisCloseTimer != null) {
    window.clearTimeout(gameAnalysisCloseTimer)
    gameAnalysisCloseTimer = null
  }

  if (!gameAnalysisContainer) {
    gameAnalysisContainer = document.createElement('div')
    gameAnalysisContainer.id = 'sona-game-analysis-root'
    document.body.appendChild(gameAnalysisContainer)
    gameAnalysisRoot = createRoot(gameAnalysisContainer)
  }

  const close = () => {
    // Remember the user's dismissal intent: do not auto-reopen this game even if the phase flaps (reconnect, etc.)
    dismissedPopupGameId = lastPopupGameId
    const rootAtClose = gameAnalysisRoot
    rootAtClose?.render(
      createElement(GameAnalysisModal, { open: false, onClose: close }),
    )
    logger.info('[GameAnalysis] Rating analysis popup closed → dismissedGameId=%d', dismissedPopupGameId)

    if (gameAnalysisCloseTimer != null) window.clearTimeout(gameAnalysisCloseTimer)
    gameAnalysisCloseTimer = window.setTimeout(() => {
      gameAnalysisCloseTimer = null
      if (gameAnalysisRoot === rootAtClose) cleanupGameAnalysisModal()
    }, MODAL_CLOSE_ANIMATION_MS)
  }

  gameAnalysisRoot!.render(
    createElement(GameAnalysisModal, { open: true, onClose: close }),
  )
  logger.info('[GameAnalysis] Rating analysis popup shown')
}

function cleanupGameAnalysisModal() {
  if (gameAnalysisCloseTimer != null) {
    window.clearTimeout(gameAnalysisCloseTimer)
    gameAnalysisCloseTimer = null
  }
  const root = gameAnalysisRoot
  const container = gameAnalysisContainer
  gameAnalysisRoot = null
  gameAnalysisContainer = null
  try {
    root?.unmount()
  } catch (err) {
    // React may not find the original node if the host DOM was rebuilt; clear state anyway and rebuild the root on next open
    logger.warn(`[GameAnalysis] Error unmounting popup: ${err instanceof Error ? err.message : String(err)}`)
  } finally {
    container?.remove()
  }
}

// ---- Client-embedded button ----

const GAME_ANALYSIS_BTN_ATTR = 'data-sona-game-analysis'

/**
 * Injection task: inject a "Match Analysis" button into game-in-progress-container
 * Uses the client's native <lol-uikit-flat-button>, with built-in official gold borders, hover effects, and click feedback
 */
function tryInjectGameAnalysisButton(): boolean {
  const container = document.querySelector('.game-in-progress-container')
  if (!container) return false

  // Already injected, skip
  if (container.querySelector(`[${GAME_ANALYSIS_BTN_ATTR}]`)) return true

  const btn = document.createElement('lol-uikit-flat-button')
  btn.setAttribute(GAME_ANALYSIS_BTN_ATTR, 'true')
  btn.textContent = 'Match Analysis'
  // Layout (display / spacing) is handled uniformly in inject.css; the injection order of the two buttons is not fixed

  btn.addEventListener('click', (e) => {
    e.stopPropagation()
    e.preventDefault()
    showGameAnalysisModal()
    logger.info('[GameAnalysis] Opened analysis popup')
  })

  container.appendChild(btn)
  logger.info('[GameAnalysis] Client-embedded button injected ✓')
  return true
}

/** Clean up the client-embedded button */
function cleanupGameAnalysisButton() {
  document.querySelectorAll(`[${GAME_ANALYSIS_BTN_ATTR}]`).forEach((el) => el.remove())
}

let gameAnalysisBtnRegistered = false

/** Track the current game ID to ensure the popup shows only once per game */
let lastPopupGameId = 0

/**
 * The gameId of the game in which the user manually dismissed the popup
 *
 * Non-InProgress phases clear lastPopupGameId / autoPopupAttempted, but disconnecting mid-game
 * and reconnecting goes InProgress -> Reconnect -> InProgress; upon returning to InProgress both guards are
 * already invalid, so the popup would reopen automatically -- the user sees "clicking close does nothing". Here we remember the user's
 * dismissal intent by gameId: do not auto-popup this game, it naturally expires on a new game (gameId changes), and the embedded button can still open it manually.
 */
let dismissedPopupGameId = 0

let gameAnalysisPopupUnsub: (() => void) | null = null

export function updateGameAnalysisPopup(enabled: boolean) {
  if (enabled && !gameAnalysisPopupUnsub) {
    gameAnalysisPopupUnsub = lcu.observe(LcuEventUri.GAMEFLOW_PHASE_CHANGE, (event: LCUEventMessage) => {
      const phase = event.data as GameflowPhase
      if (phase === 'InProgress') {
        const requestToken = ++popupRequestToken
        // Register the embedded button injection
        if (!gameAnalysisBtnRegistered) {
          injector.register(tryInjectGameAnalysisButton)
          gameAnalysisBtnRegistered = true
        }
        // Query the current gameId to avoid duplicate popups on reconnect
        lcu.getGameflowSession()
          .then((session) => {
            if (requestToken !== popupRequestToken || !gameAnalysisPopupUnsub) return
            const gid = session.gameData?.gameId ?? 0
            if (gid > 0 && gid === dismissedPopupGameId) {
              logger.info('[GameAnalysis] This game was manually dismissed by the user, skipping auto popup → gameId=%d', gid)
              return
            }
            if (!autoPopupAttempted && gid > 0 && gid !== lastPopupGameId) {
              autoPopupAttempted = true
              lastPopupGameId = gid
              showGameAnalysisModal()
            }
          })
          .catch(() => {
            if (requestToken !== popupRequestToken || !gameAnalysisPopupUnsub || autoPopupAttempted) return
            // Still try to show the popup if the session query fails (might be custom game or other special cases)
            autoPopupAttempted = true
            showGameAnalysisModal()
          })
      } else {
        // Any non-InProgress phase cancels pending requests and cleans up the popup, avoiding leftovers
        // in Lobby / None, or being reopened by a late-returning async request.
        popupRequestToken += 1
        lastPopupGameId = 0
        autoPopupAttempted = false
        // Cancel the button injection
        if (gameAnalysisBtnRegistered) {
          injector.unregister(tryInjectGameAnalysisButton)
          gameAnalysisBtnRegistered = false
        }
        cleanupGameAnalysisButton()
        cleanupGameAnalysisModal()
      }
    })
    logger.info('Game analysis popup enabled ✓')
  } else if (!enabled && gameAnalysisPopupUnsub) {
    popupRequestToken += 1
    gameAnalysisPopupUnsub()
    gameAnalysisPopupUnsub = null
    lastPopupGameId = 0
    autoPopupAttempted = false
    if (gameAnalysisBtnRegistered) {
      injector.unregister(tryInjectGameAnalysisButton)
      gameAnalysisBtnRegistered = false
    }
    cleanupGameAnalysisButton()
    cleanupGameAnalysisModal()
    logger.info('Game analysis popup disabled')
  }
}
