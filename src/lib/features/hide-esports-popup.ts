/**
 * Close the esports live stream popup in the bottom-right corner
 *
 * The client shows an official esports stream floating window in the bottom-right corner,
 * which is an iframe#tv-official-pop. Using the global InjectorManager to keep watch,
 * we remove the iframe as soon as it is detected, so repeated popups from the client
 * keep getting cleared.
 */

import { logger } from '@/index'
import { injector } from '@/lib/InjectorManager'

const POPUP_SELECTOR = 'iframe#tv-official-pop'

function tryRemoveEsportsPopup(): boolean {
  const popup = document.querySelector(POPUP_SELECTOR)
  if (popup) {
    popup.remove()
    logger.info('[HideEsportsPopup] Removed bottom-right esports popup')
  }
  return true
}

let registered = false

export function updateHideEsportsPopup(enabled: boolean) {
  if (enabled && !registered) {
    registered = true
    injector.register(tryRemoveEsportsPopup)
    logger.info('Hide esports popup enabled ✓')
  } else if (!enabled && registered) {
    registered = false
    injector.unregister(tryRemoveEsportsPopup)
    logger.info('Hide esports popup disabled')
  }
}
