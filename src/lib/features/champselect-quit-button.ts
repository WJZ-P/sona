/**
 * Champion select "Leave Match" button injection
 *
 * Background:
 *   During champion select in **non-custom games** (Normal/Ranked/ARAM, etc.), the client's built-in
 *   `.quit-button` is not rendered. Players who want to dodge have to close the client or use other
 *   hacks, which is a poor experience.
 *
 * Approach:
 *   Listen to gameflow-phase; when entering ChampSelect, register the injector task:
 *     - If `.bottom-right-buttons` already has `.quit-button` (custom game) -> do nothing
 *     - Otherwise clone an identical-looking button and insert it at the end of the container; clicking opens Sona's confirmation dialog -> `lcu.dodgeChampSelect()`
 *
 *   Why DOM injection instead of an Ember hook:
 *     1. Visibility of the native `.quit-button` is controlled by fields like `isCustomGame`; even if a mixin
 *        makes it visible, the click callback may still have a second check, making the change too invasive
 *     2. DOM injection does not depend on internal client fields, and `.bottom-right-buttons` is a very stable container
 *     3. Toggling the switch takes effect immediately (no restart needed) -- an Ember hook would have to be deployed during init
 *
 * Style reference (provided by user):
 *   .quit-button is 125px wide with a 10px right margin, inside the parent's flex layout
 */

import { logger } from '@/index'
import { lcu, LcuEventUri, type LCUEventMessage } from '@/lib/lcu'
import type { GameflowPhase } from '@/types/lcu'
import { injector } from '@/lib/InjectorManager'

// ==================== Constants ====================

const CONTAINER_SELECTOR = '.bottom-right-buttons'
const NATIVE_QUIT_SELECTOR = '.quit-button'
const SONA_QUIT_ATTR = 'data-sona-quit-button'
const CONFIRM_OVERLAY_ID = 'sona-quit-confirm-overlay'

// ==================== Confirmation dialog ====================

/**
 * Show a centered confirmation dialog (native DOM, no React -- this feature is too self-contained
 * to be worth pulling in a React root)
 */
function showConfirmDialog(onConfirm: () => void) {
  // Prevent opening twice
  if (document.getElementById(CONFIRM_OVERLAY_ID)) return

  const overlay = document.createElement('div')
  overlay.id = CONFIRM_OVERLAY_ID
  overlay.style.cssText = [
    'position:fixed',
    'inset:0',
    'background:rgba(0,0,0,0.65)',
    'z-index:821',
    'display:flex',
    'align-items:center',
    'justify-content:center',
    'backdrop-filter:blur(2px)',
  ].join(';')

  const dialog = document.createElement('div')
  dialog.style.cssText = [
    'min-width:420px',
    'max-width:480px',
    'background:#010a13',
    'border:1px solid #785a28',
    'box-shadow:0 0 32px rgba(0,0,0,0.8)',
    'padding:24px 28px',
    'font-family:var(--font-body)',
    '-webkit-font-smoothing:subpixel-antialiased',
    'color:#a09b8c',
  ].join(';')

  const title = document.createElement('div')
  title.textContent = 'Leave champion select?'
  title.style.cssText = [
    'color:#f0e6d2',
    'font-size:16px',
    'font-weight:700',
    'letter-spacing:0.075em',
    'line-height:20px',
    'text-transform:uppercase',
    'border-bottom:1px solid #3c3c41',
    'padding-bottom:10px',
    'margin-bottom:14px',
  ].join(';')
  dialog.appendChild(title)

  const desc = document.createElement('div')
  desc.innerHTML = [
    'Dodging will:',
    '<br/>• Immediately leave champion select and return to the lobby',
    '<br/>• <span style="color:#e84749;font-weight:bold;">prevent you from queueing for a short time</span>, and may deduct credit score',
    '<br/><br/>Please proceed with caution.',
  ].join('')
  desc.style.cssText = 'font-size:13px;line-height:20px;margin-bottom:20px;'
  dialog.appendChild(desc)

  const btnRow = document.createElement('div')
  btnRow.style.cssText = 'display:flex;justify-content:flex-end;gap:10px;'

  // Both buttons use the client's native <lol-uikit-flat-button>, with built-in official styles/hover/click feedback
  const cancelBtn = document.createElement('lol-uikit-flat-button')
  cancelBtn.textContent = 'Cancel'
  cancelBtn.style.minWidth = '100px'

  const confirmBtn = document.createElement('lol-uikit-flat-button')
  confirmBtn.textContent = 'Confirm Dodge'
  confirmBtn.style.minWidth = '120px'
  // Emphasize the dangerous action -- tint the text red, though it does not seem to work
  confirmBtn.style.color = '#e84749'

  const close = () => {
    overlay.remove()
  }

  cancelBtn.addEventListener('click', close)
  confirmBtn.addEventListener('click', () => {
    close()
    onConfirm()
  })
  overlay.addEventListener('click', (e) => {
    if (e.target === overlay) close()
  })

  btnRow.appendChild(cancelBtn)
  btnRow.appendChild(confirmBtn)
  dialog.appendChild(btnRow)
  overlay.appendChild(dialog)
  document.body.appendChild(overlay)
}

// ==================== Button construction ====================

/**
 * Summon the client's native custom element `<lol-uikit-flat-button>` directly --
 * the browser automatically generates a Shadow DOM with official gold borders, hover effects, and click feedback.
 * We only set the text and bind events; styles/interactions come for free.
 */
function buildSonaQuitButton(): HTMLElement {
  const btn = document.createElement('lol-uikit-flat-button')
  btn.setAttribute(SONA_QUIT_ATTR, 'true')
  btn.textContent = 'Leave Match'
  // Match the native quit-button layout spec: 125px wide + 10px right margin, inside the parent's flex layout
  btn.style.width = '125px'
  btn.style.marginRight = '10px'

  btn.addEventListener('click', (e) => {
    e.stopPropagation()
    e.preventDefault()
    showConfirmDialog(async () => {
      try {
        await lcu.dodgeChampSelect()
        logger.info('[QuitButton] Dodge request sent ✓')
      } catch (err) {
        logger.error('[QuitButton] Dodge request failed:', err)
      }
    })
  })

  return btn
}

// ==================== Injection task ====================

/**
 * Check for and inject the quit button (idempotent):
 *   - Native `.quit-button` already exists (custom game) -> do not inject
 *   - Our button already exists -> skip
 *   - Otherwise: clone and insert
 */
function tryInjectQuitButton(): boolean {
  const container = document.querySelector(CONTAINER_SELECTOR)
  if (!container) return false

  // Native button already exists (custom game), do not interfere
//   if (container.querySelector(NATIVE_QUIT_SELECTOR)) {
//     const ours = container.querySelector(`[${SONA_QUIT_ATTR}]`)
//     if (ours) ours.remove()
//     return true
//   }

  // Already injected, ok
  if (container.querySelector(`[${SONA_QUIT_ATTR}]`)) return true

  const btn = buildSonaQuitButton()
  // Insert at the front of the container, visually on the left -- matching the native quit-button position
  container.insertBefore(btn, container.firstChild)
  logger.info('[QuitButton] Injected champion select quit button ✓')
  return true
}

// ==================== Lifecycle ====================

let phaseUnsub: (() => void) | null = null
let injectRegistered = false

function mount() {
  if (injectRegistered) return
  injector.register(tryInjectQuitButton)
  injectRegistered = true
}

function unmount() {
  if (injectRegistered) {
    injector.unregister(tryInjectQuitButton)
    injectRegistered = false
  }
  // Clean up injected buttons and any open confirmation dialog
  document.querySelectorAll(`[${SONA_QUIT_ATTR}]`).forEach((el) => el.remove())
  const overlay = document.getElementById(CONFIRM_OVERLAY_ID)
  if (overlay) overlay.remove()
}

// ==================== Public API ====================

/**
 * Enable/disable the "champion select quit button" feature
 * Mounts the injector task only during ChampSelect and cleans up immediately when leaving the phase
 */
export function updateChampSelectQuitButton(enabled: boolean) {
  if (enabled && !phaseUnsub) {
    phaseUnsub = lcu.observe(LcuEventUri.GAMEFLOW_PHASE_CHANGE, (event: LCUEventMessage) => {
      const phase = event.data as GameflowPhase
      if (phase === 'ChampSelect') {
        mount()
      } else {
        unmount()
      }
    })

    // If already in ChampSelect at startup, mount immediately
    lcu.getGameflowPhase().then((phase) => {
      if (phase === 'ChampSelect') mount()
    }).catch(() => { /* ignore */ })

    logger.info('[QuitButton] Champion select quit button enabled ✓')
  } else if (!enabled && phaseUnsub) {
    phaseUnsub()
    phaseUnsub = null
    unmount()
    logger.info('[QuitButton] Champion select quit button disabled')
  }
}
