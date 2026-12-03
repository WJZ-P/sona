/**
 * 更新完成提示
 *
 * 本体版本比上次运行的版本新时（热更新或手动更新），首次启动自动弹窗告诉用户已更新，
 * 并列出这期间每个版本的 CHANGELOG。
 */
declare const __PLUGIN_VERSION__: string

import { createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { logger } from '@/index'
import { store } from '@/lib/store'
import { getShellEnv } from '@/lib/shell-env'
import { compareVersion, getChangelogBetween } from '@/lib/changelog'
import { UpdateNotesModal } from '@/components/ui/UpdateNotesModal'

/** 等面板与客户端首屏渲染完再弹，避免和客户端启动动画抢焦点。 */
const SHOW_DELAY_MS = 2_000
/** 跳过很多版本时只展示最近的几个，避免弹窗过长。 */
const MAX_VERSIONS = 6
const MODAL_CLOSE_ANIMATION_MS = 240

const CONTAINER_ID = 'sona-update-notes-root'
/** 跨本体实例的全局标记：热更新回退等情况下可能有两份本体代码，弹窗只允许出现一次。 */
const SHOWN_FLAG = '__SONA_UPDATE_NOTES_SHOWN__'

let container: HTMLDivElement | null = null
let root: Root | null = null

/**
 * 推断上一次运行的版本。
 *
 * lastSeenVersion 是 1.13.1 才引入的；从更早版本热更新上来时还没有这个记录，
 * 此时用随插件安装的内置版本作为起点（热更新一定是从它开始的）。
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
    `[UpdateNotes] v${previousVersion} → v${currentVersion}（${autoUpdated ? '热更新' : '手动更新'}），共 ${entries.length} 个版本的更新说明`,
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
