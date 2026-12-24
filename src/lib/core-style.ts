/**
 * Core style injection
 *
 * The core runs as an IIFE executed by the shell (possibly from a hot update), so it can no longer rely on Pengu handling `import "./index.css"`.
 * At build time, vite.config.ts replaces __SONA_CORE_CSS__ with the bundled CSS text; in dev mode it is null,
 * and the styles are injected by Vite itself.
 */
declare const __SONA_CORE_CSS__: string | null

const STYLE_ELEMENT_ID = 'sona-core-style'

export function injectCoreStyle() {
  const css = __SONA_CORE_CSS__
  if (!css || document.getElementById(STYLE_ELEMENT_ID)) return

  const append = () => {
    if (document.getElementById(STYLE_ELEMENT_ID)) return
    const style = document.createElement('style')
    style.id = STYLE_ELEMENT_ID
    style.textContent = css
    ;(document.head ?? document.documentElement).appendChild(style)
  }

  if (document.head) {
    append()
  } else {
    document.addEventListener('DOMContentLoaded', append, { once: true })
  }
}
