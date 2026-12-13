/// <reference path="../pengu.d.ts" />
declare const __PLUGIN_VERSION__: string  //  这个变量信息在vite.config.js中定义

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
  // 本体由壳执行时 import.meta.url 不是插件目录，必须用壳传入的地址解析插件路径。
  initPluginResolver(env?.metaUrl ?? import.meta.url, context)
  installAdBlockXhrRules()
  lcu.bindContext(context)

  // 必须在 init 阶段注册 RCP hook——要赶在客户端调用 getEmber 之前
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
  registerAllInjections()  //  注册所有 DOM 注入点并启动守护
  initFeatures()           //  初始化功能监听（自动接受、解锁签名等）
  registerHotkey()         //  注册 F1 快捷键
  initAssets()             //  初始化装备/技能资源映射（异步，不阻塞）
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
 * 容器守护注入任务
 * 检测 #sona-root 是否脱离 DOM，脱离则自动重新挂载
 */
function tryGuardContainer(): boolean {
  const runtime = getRuntime()
  if (runtime.container?.isConnected) return true
  if (runtime.container) {
    // 宿主重建 DOM 时会在原位置留下一份同 id、无事件的 HTML 副本，不删掉的话
    // getElementById 会先拿到它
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

  // 将容器守护注册到全局 InjectorManager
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
    Toast.success('Sona 已启动 ♫')
    runtime.hasShownStartupToast = true
  }

  if (!runtime.hasShownSpecialDayToast && isSpecialDay()) {
    Toast.success('today is a special day! 🎉')
    runtime.hasShownSpecialDayToast = true
  }
}
