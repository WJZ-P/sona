/**
 * Update-complete notice
 *
 * When the core version is newer than the last-run version (hot update or manual update), automatically show
 * a popup on first start to tell the user it was updated, listing the CHANGELOG for each version since then.
 */
declare const __PLUGIN_VERSION__: string

import { createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { logger } from '@/index'
import { store } from '@/lib/store'
import { getShellEnv } from '@/lib/shell-env'
import { compareVersion, getChangelogBetween } from '@/lib/changelog'
import { UpdateNotesModal } from '@/components/ui/UpdateNotesModal'

/** Wait for the panel and client first paint before showing, so it does not fight the client startup animation for focus. */
const SHOW_DELAY_MS = 2_000
/** When many versions were skipped, show only the most recent few to keep the popup from getting too long. */
const MAX_VERSIONS = 6
const MODAL_CLOSE_ANIMATION_MS = 240

const CONTAINER_ID = 'sona-update-notes-root'
/** Global flag shared across core instances: hot-update rollback can leave two copies of core code, and the popup may appear only once. */
const SHOWN_FLAG = '__SONA_UPDATE_NOTES_SHOWN__'

let container: HTMLDivElement | null = null
let root: Root | null = null

/**
 * Infer the previously running version.
 *
 * lastSeenVersion was introduced in 1.13.1; when hot-updating from an older version there is no such
 * record yet, so use the bundled version installed with the plugin as the starting point (hot updates
 * always start from it).
 */
function resolvePreviousVersion(currentVersion: string): string | null {
  const lastSeen = store.get('lastSeenVersion')
  if (lastSeen) return lastSeen

  const env = getShellEnv()
  if (env?.coreSource === 'remote' && compareVersion(currentVersion, env.bundledVersion) > 0) {
    return env.bundledVersion
  }
  return null
}

export function maybeShowUpdateNotes() {
  const currentVersion = __PLUGIN_VERSION__
  const previousVersion = resolvePreviousVersion(currentVersion)
  store.set('lastSeenVersion', currentVersion)

  if (!previousVersion || compareVersion(currentVersion, previousVersion) <= 0) return

  const entries = getChangelogBetween(previousVersion, currentVersion).slice(0, MAX_VERSIONS)
  const autoUpdated = getShellEnv()?.coreSource === 'remote'
  logger.info(
    `[UpdateNotes] v${previousVersion} → v${currentVersion} (${autoUpdated ? 'hot update' : 'manual update'}), release notes for ${entries.length} version(s)`,
  )

  window.setTimeout(() => show({ previousVersion, currentVersion, autoUpdated, entries }), SHOW_DELAY_MS)
}

function show(props: Omit<Parameters<typeof UpdateNotesModal>[0], 'open' | 'onClose'>) {
  const flags = window as unknown as Record<string, boolean | undefined>
  if (flags[SHOWN_FLAG] || document.getElementById(CONTAINER_ID)) return
  flags[SHOWN_FLAG] = true

  if (!container) {
    container = document.createElement('div')
    container.id = CONTAINER_ID
    document.body.appendChild(container)
    root = createRoot(container)
  }

  const close = () => {
    root?.render(createElement(UpdateNotesModal, { ...props, open: false, onClose: close }))
    window.setTimeout(() => {
      root?.unmount()
      container?.remove()
      root = null
      container = null
    }, MODAL_CLOSE_ANIMATION_MS)
  }

  root!.render(createElement(UpdateNotesModal, { ...props, open: true, onClose: close }))
}
