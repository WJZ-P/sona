/// <reference path="../pengu.d.ts" />
declare const __PLUGIN_VERSION__: string  //  This variable is defined in vite.config.js

import { createRoot } from 'react-dom/client'
import { App } from '@/App'
import { createLogger } from '@/lib/logger'
import { registerAllInjections } from '@/lib/injections'
import { initFeatures } from '@/lib/features'
import { registerHotkey } from '@/lib/modal'
import { initAssets } from '@/lib/assets'
import { injector } from '@/lib/InjectorManager'
import { lcu } from '@/lib/lcu'
import { initPluginResolver } from '@/lib/plugin-resolver'
import { installEmberHook } from '@/lib/ember-hook'
import { registerChromaRules } from '@/lib/features/chroma-unlock'
import { checkForUpdates } from '@/lib/update-checker'
import { maybeShowUpdateNotes } from '@/lib/features/update-notes-popup'
import { installAdBlockXhrRules } from '@/lib/xhr'
import { injectCoreStyle } from '@/lib/core-style'
import { setShellEnv } from '@/lib/shell-env'
import type { ShellEnv } from '@/shell/contract'
import '@/styles/index.css'
import '@/styles/inject.css'
import '@/styles/availabilityMenu.css'
import '@/styles/gameModeFilter.css'

const PLUGIN_NAME = 'Sona'
const PLUGIN_VERSION = __PLUGIN_VERSION__
const CONTAINER_ID = 'sona-root'

export const logger = createLogger({
  name: PLUGIN_NAME,
  version: PLUGIN_VERSION,
})

function getRuntime(): SonaRuntime {
  if (!window.__SONA_RUNTIME__) {
    window.__SONA_RUNTIME__ = {
      container: null,
      root: null,
      hasShownStartupToast: false,
      hasShownSpecialDayToast: false,
    }
  }

  return window.__SONA_RUNTIME__
}

function appendContainer(container: HTMLDivElement) {
  const host = document.body ?? document.documentElement
  host.appendChild(container)
}

function ensureContainer(runtime: SonaRuntime) {
  const existing = document.getElementById(CONTAINER_ID)
  if (existing instanceof HTMLDivElement) {
    runtime.container = existing
  }

  if (!runtime.container) {
    runtime.container = document.createElement('div')
    runtime.container.id = CONTAINER_ID
    logger.info('Created app container')
  }

  if (!runtime.container.isConnected) {
    appendContainer(runtime.container)
    logger.warn('App container was missing from DOM and has been reattached')
  }

  return runtime.container
}

// Store context for use across the plugin
let penguContext: PenguContext | null = null

/**
 * Called before League Client initializes its scripts.
 * Use this for early hooks like RCP interception.
 */
export function init(context: PenguContext, env?: ShellEnv) {
  penguContext = context
  setShellEnv(env)
  injectCoreStyle()
  // When the core runs inside the shell, import.meta.url is not the plugin directory,
  // so the plugin path must be resolved using the URL passed in by the shell.
  initPluginResolver(env?.metaUrl ?? import.meta.url, context)
  installAdBlockXhrRules()
  lcu.bindContext(context)

  // The RCP hook must be registered during init, before the client calls getEmber
  installEmberHook(context)
  registerChromaRules()

  logger.printBanner()
}

/**
 * Called after the window is loaded.
 * Safe to manipulate DOM here.
 */
export function load() {
  logger.info('Plugin loading...')
  registerAllInjections()  //  Register all DOM injection points and start guards
  initFeatures()           //  Initialize feature listeners (auto accept, unlock status message, etc.)
  registerHotkey()         //  Register the F1 hotkey
  initAssets()             //  Initialize item/spell asset mappings (async, non-blocking)
  mountApp()
  void checkForUpdates()
  maybeShowUpdateNotes()
}

/**
 * Get the stored Pengu context
 */
export function getContext(): PenguContext | null {
  return penguContext
}

/**
 * Container guard injection task
 * Detects whether #sona-root has detached from the DOM and reattaches it automatically
 */
function tryGuardContainer(): boolean {
  const runtime = getRuntime()
  if (runtime.container?.isConnected) return true
  if (runtime.container) {
    // When the host rebuilds the DOM, it leaves a same-id, listener-less HTML copy in place;
    // unless it is removed, getElementById will find it first
    document.querySelectorAll(`#${CONTAINER_ID}`).forEach((el) => {
      if (el !== runtime.container) el.remove()
    })
    appendContainer(runtime.container)
    logger.warn('Detected host DOM refresh; restored app container')
  }
  return Boolean(runtime.container?.isConnected)
}

function isSpecialDay(date = new Date()): boolean {
  return date.getMonth() === 7 && date.getDate() === 21
}

/**
 * Mount the React application into the League Client
 */
function mountApp() {
  const runtime = getRuntime()
  const container = ensureContainer(runtime)

  // Register the container guard with the global InjectorManager
  injector.register(tryGuardContainer)

  if (!runtime.root) {
    runtime.root = createRoot(container)
    logger.info('Created React root')
  } else {
    logger.info('Reusing existing React root')
  }

  runtime.root.render(<App />)

  logger.info('Mounted ✓ (container connected: %s)', String(container.isConnected))

  if (!runtime.hasShownStartupToast) {
    Toast.success('Sona is running ♫')
    runtime.hasShownStartupToast = true
  }

  if (!runtime.hasShownSpecialDayToast && isSpecialDay()) {
    Toast.success('today is a special day! 🎉')
    runtime.hasShownSpecialDayToast = true
  }
}
