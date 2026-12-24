import { createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { logger } from '@/index'
import { injector } from '@/lib/InjectorManager'
import { ProfileBackgroundPicker } from '@/components/ui/ProfileBackgroundPicker'

// ==================== Custom profile background ====================

const SONA_PROFILE_BG_ATTR = 'data-sona-profile-bg-hijacked'

/** Standalone React root for the profile background modal */
let profileBgRoot: Root | null = null
let profileBgContainer: HTMLDivElement | null = null

function showProfileBgPicker() {
  if (!profileBgContainer) {
    profileBgContainer = document.createElement('div')
    profileBgContainer.id = 'sona-profile-bg-root'
    document.body.appendChild(profileBgContainer)
    profileBgRoot = createRoot(profileBgContainer)
  }

  const close = () => {
    profileBgRoot?.render(
      createElement(ProfileBackgroundPicker, { open: false, onClose: close }),
    )
  }

  profileBgRoot!.render(
    createElement(ProfileBackgroundPicker, { open: true, onClose: close }),
  )
}

function cleanupProfileBg() {
  if (profileBgRoot) {
    profileBgRoot.unmount()
    profileBgRoot = null
  }
  if (profileBgContainer) {
    profileBgContainer.remove()
    profileBgContainer = null
  }
}

/**
 * Injection task: take over clicks on the native skin picker button in the Profile view
 * Detect style-profile-skin-picker-button and open the custom modal instead
 */
function tryHijackProfileSkinButton(): boolean {
  const btn = document.querySelector('.style-profile-skin-picker-button') as HTMLElement | null
  if (!btn) return true

  if (btn.hasAttribute(SONA_PROFILE_BG_ATTR)) return true

  btn.setAttribute(SONA_PROFILE_BG_ATTR, 'true')

  btn.addEventListener('click', (e) => {
    e.stopPropagation()
    e.stopImmediatePropagation()
    e.preventDefault()
    showProfileBgPicker()
    logger.info('[ProfileBg] Intercepted native button click; opening custom modal')
  }, true)

  logger.info('[ProfileBg] Took over the skin picker button ✓')
  return true
}

let profileBgRegistered = false

export function updateCustomProfileBg(enabled: boolean) {
  if (enabled && !profileBgRegistered) {
    injector.register(tryHijackProfileSkinButton)
    profileBgRegistered = true
    logger.info('Custom profile background enabled ✓')
  } else if (!enabled && profileBgRegistered) {
    injector.unregister(tryHijackProfileSkinButton)
    profileBgRegistered = false
    cleanupProfileBg()
    // Clear the takeover marker so native behavior is restored
    document.querySelectorAll(`[${SONA_PROFILE_BG_ATTR}]`).forEach((el) => {
      el.removeAttribute(SONA_PROFILE_BG_ATTR)
    })
    logger.info('Custom profile background disabled')
  }
}
