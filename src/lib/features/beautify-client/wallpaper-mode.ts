import { injector } from '@/lib/InjectorManager'
import type { BeautifyGlassConfig } from '@/lib/features/beautify-client/social-sidebar-glass'

const ACTIVITY_CENTER_SELECTOR = 'section#activity-center'
const ACTIVITY_SCREEN_SELECTOR = 'div.screen-root[data-screen-name="rcp-fe-lol-activity-center"]'
const SIDEBAR_SELECTOR = 'section.rcp-fe-viewport-sidebar'
/** Background switcher for mode select / lobby scenes; its inner img covers our wallpaper, so clear its src */
const BG_SWITCHER_SELECTOR = '.bg-current.uikit-background-switcher'
/** All background switchers whose inner img src should be cleared (including the profile background switcher) */
const IMG_CLEAR_SELECTORS = [
  BG_SWITCHER_SELECTOR,
  '.style-profile-background-image.uikit-background-switcher',
].join(', ')
const WALLPAPER_STYLE_ID = 'sona-wallpaper-mode-style'

/**
 * Wallpaper mode clears the client background switcher's img src; these original URLs must be
 * restored when it's disabled.
 *
 * Saved by element reference rather than writing to a data attribute, to avoid leaving client
 * resource URLs in the DOM. If the client switches scenes while wallpaper mode is active, the
 * record is updated with the latest non-empty src before the next clear.
 */
const originalBackgroundImageSources = new Map<HTMLImageElement, string>()

let glassConfig: BeautifyGlassConfig = {
  blur: 14,
  opacity: 28,
}
/** Frosted glass params for the mode select / lobby scene background switcher */
let sceneConfig: BeautifyGlassConfig = {
  blur: 0,
  opacity: 0,
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(Math.max(value, min), max)
}

function ensureWallpaperModeStyle() {
  let style = document.getElementById(WALLPAPER_STYLE_ID)
  if (!style) {
    style = document.createElement('style')
    style.id = WALLPAPER_STYLE_ID
    document.head.appendChild(style)
  }

  const blur = clamp(glassConfig.blur, 0, 40)
  const opacity = clamp(glassConfig.opacity, 0, 100) / 100
  const sceneBlurPx = clamp(sceneConfig.blur, 0, 40)
  const sceneOpacity = clamp(sceneConfig.opacity, 0, 100) / 100

  style.textContent = `
    ${ACTIVITY_CENTER_SELECTOR} {
      display: none !important;
    }

    ${ACTIVITY_SCREEN_SELECTOR} {
      opacity: 0 !important;
    }

    ${SIDEBAR_SELECTOR} {
      background: rgba(1, 10, 19, ${opacity}) !important;
      backdrop-filter: blur(${blur}px) !important;
      -webkit-backdrop-filter: blur(${blur}px) !important;
    }

    ${BG_SWITCHER_SELECTOR} {
      background: rgba(1, 10, 19, ${sceneOpacity}) !important;
      backdrop-filter: blur(${sceneBlurPx}px) !important;
      -webkit-backdrop-filter: blur(${sceneBlurPx}px) !important;
    }
  `
}

/** Clear inner img src of background switchers so lobby scene backgrounds don't cover the custom wallpaper */
function clearBackgroundSwitcherImages() {
  document.querySelectorAll<HTMLElement>(IMG_CLEAR_SELECTORS).forEach((switcher) => {
    switcher.querySelectorAll('img').forEach((img) => {
      // The client may write src back repeatedly; only clear when non-empty to avoid pointless DOM churn
      const src = img.getAttribute('src')
      if (!src) return

      originalBackgroundImageSources.set(img, src)
      img.setAttribute('src', '')
    })
  })
}

/** Restore native background images still kept empty by wallpaper mode. */
function restoreBackgroundSwitcherImages() {
  originalBackgroundImageSources.forEach((src, img) => {
    // No need to restore if the node was destroyed by the client; non-empty means the client already wrote a newer background.
    if (!img.isConnected || img.getAttribute('src') !== '') return
    img.setAttribute('src', src)
  })
  originalBackgroundImageSources.clear()
}

function tryApplyWallpaperMode(): boolean {
  ensureWallpaperModeStyle()
  clearBackgroundSwitcherImages()

  return true
}

let registered = false

export function updateBeautifyWallpaperMode(enabled: boolean) {
  if (enabled && !registered) {
    registered = true
    injector.register(tryApplyWallpaperMode)
    tryApplyWallpaperMode()
  } else if (!enabled && registered) {
    registered = false
    injector.unregister(tryApplyWallpaperMode)
    document.getElementById(WALLPAPER_STYLE_ID)?.remove()
    restoreBackgroundSwitcherImages()
  }
}

export function updateBeautifyWallpaperModeGlassConfig(config: BeautifyGlassConfig) {
  glassConfig = config
  if (registered) {
    ensureWallpaperModeStyle()
  }
}

export function updateBeautifyWallpaperSceneConfig(config: BeautifyGlassConfig) {
  sceneConfig = config
  if (registered) {
    ensureWallpaperModeStyle()
  }
}
