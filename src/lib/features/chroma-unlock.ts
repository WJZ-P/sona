/**
 * Chroma tab unlock (CN server)
 *
 * Problem: the CN LoL client hides the "Chromas" sub-tab on the Profile Collection page --
 *          not via CSS hiding, but because the collections-sub-nav component template in
 *          rcp-fe-lol-collections uses a {{#unless isChromasDisabled}} condition that simply
 *          doesn't render that <a href="/chromas">.
 *
 * Approach: hijack Component.extend via the Ember hook, matching component classNames =
 *           'collections-sub-nav-component', and use a mixin to override these two properties to false:
 *             - isChromasDisabled  controls whether the chroma tab is disabled from rendering (true by default on CN)
 *             - isTencentRegion    marks the Tencent region, usually an upstream dependency of isChromasDisabled
 *
 * Why false instead of true:
 *           Disabled=true means disabled, so to show it we must set it to false.
 *
 * Note: the Ember hook is only registered once at init, and component classes are created only once --
 *       so the toggle state is read at **plugin load time**; flipping the toggle at runtime does **not**
 *       take effect immediately and requires a client restart. The UI description already notes this.
 */

import { registerEmberRule } from '@/lib/ember-hook'
import { store } from '@/lib/store'
import { logger } from '@/index'

export function registerChromaRules() {
  // If the toggle is off, don't register the rule; no hijacking at all
  if (!store.get('unlockChromas')) {
    logger.info('[ChromaUnlock] toggle is off, skipping registration')
    return
  }

  registerEmberRule({
    name: 'unlock-chromas',
    matcher: 'collections-sub-nav-component',
    mixin: () => ({
      // Override as plain properties (shadows computed getters of the same name)
      isChromasDisabled: false,
      isTencentRegion: false,
    }),
  })
}
