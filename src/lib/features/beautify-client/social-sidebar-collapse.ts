/**
 * 好友列表可收起
 *
 * 在右侧好友列表（section.rcp-fe-viewport-sidebar）左边缘外侧挂一个把手：
 * - 展开时：按住把手向右拖，好友列表跟手移出，松手超过阈值就收起，否则弹回；直接点击也会收起。
 * - 收起时：整块侧边栏平移出窗口，把手正好停在窗口右边缘；往左拖或点击即可展开。
 *
 * 只用 transform 平移整块侧边栏，不改宽度，避免客户端内部布局错乱。
 */
import { injector } from '@/lib/InjectorManager'
import { store } from '@/lib/store'
import { translate } from '@/i18n'

const SIDEBAR_SELECTOR = 'section.rcp-fe-viewport-sidebar'
const COLLAPSIBLE_ATTR = 'data-sona-sidebar-collapsible'
const COLLAPSED_ATTR = 'data-sona-sidebar-collapsed'
const DRAGGING_ATTR = 'data-sona-sidebar-dragging'
const POSITION_ATTR = 'data-sona-sidebar-original-position'
const STYLE_ID = 'sona-sidebar-collapse-style'
const HANDLE_CLASS = 'sona-sidebar-handle'

/** 把手宽度：挂在侧边栏左边缘外侧，收起后正好露在窗口右边缘。 */
const HANDLE_WIDTH_PX = 16
/** 拖动超过侧边栏宽度的这个比例，松手后切换收起 / 展开。 */
const TOGGLE_THRESHOLD_RATIO = 0.25
/** 移动距离小于这个值视为点击而非拖动。 */
const DRAG_START_PX = 4

let enabled = false
let registered = false

const STYLE_TEXT = `
  ${SIDEBAR_SELECTOR}[${COLLAPSIBLE_ATTR}] {
    /* 把手挂在侧边栏左边缘外侧，不能被侧边栏自身裁掉 */
    overflow: visible !important;
    transition: transform 0.25s ease;
  }

  ${SIDEBAR_SELECTOR}[${DRAGGING_ATTR}] {
    transition: none !important;
  }

  ${SIDEBAR_SELECTOR}[${COLLAPSED_ATTR}] {
    transform: translateX(100%) !important;
  }

  .${HANDLE_CLASS} {
    position: absolute;
    left: -${HANDLE_WIDTH_PX}px;
    top: 50%;
    z-index: 1000;
    display: flex;
    align-items: center;
    justify-content: center;
    box-sizing: border-box;
    width: ${HANDLE_WIDTH_PX}px;
    height: 64px;
    transform: translateY(-50%);
    border: 1px solid rgba(200, 170, 110, 0.7);
    border-right: none;
    border-radius: 6px 0 0 6px;
    background: rgba(1, 10, 19, 0.85);
    box-shadow: -2px 0 8px rgba(0, 0, 0, 0.45);
    color: #c8aa6e;
    font-size: 16px;
    line-height: 1;
    cursor: grab;
    user-select: none;
    touch-action: none;
    pointer-events: auto;
    transition: color 0.15s ease, border-color 0.15s ease, background 0.15s ease;
  }

  .${HANDLE_CLASS}::before {
    content: '›';
  }

  ${SIDEBAR_SELECTOR}[${COLLAPSED_ATTR}] .${HANDLE_CLASS}::before {
    content: '‹';
  }

  .${HANDLE_CLASS}:hover,
  ${SIDEBAR_SELECTOR}[${DRAGGING_ATTR}] .${HANDLE_CLASS} {
    color: #f0e6d2;
    border-color: #f0e6d2;
    background: rgba(30, 35, 40, 0.95);
  }

  ${SIDEBAR_SELECTOR}[${DRAGGING_ATTR}] .${HANDLE_CLASS} {
    cursor: grabbing;
  }
`

function isCollapsed(): boolean {
  return store.get('socialSidebarCollapsed')
}

function setCollapsed(collapsed: boolean) {
  if (isCollapsed() !== collapsed) store.set('socialSidebarCollapsed', collapsed)
  applyCollapsedState()
}

function applyCollapsedState() {
  const sidebar = document.querySelector<HTMLElement>(SIDEBAR_SELECTOR)
  if (!sidebar) return

  const collapsed = enabled && isCollapsed()
  sidebar.toggleAttribute(COLLAPSED_ATTR, collapsed)
  const handle = sidebar.querySelector<HTMLElement>(`:scope > .${HANDLE_CLASS}`)
  if (handle) {
    handle.title = translate(collapsed ? 'beautify.sidebarCollapse.restore' : 'beautify.sidebarCollapse.handle')
  }
}

function ensureStyle() {
  if (document.getElementById(STYLE_ID)) return
  const style = document.createElement('style')
  style.id = STYLE_ID
  style.textContent = STYLE_TEXT
  ;(document.head ?? document.documentElement).appendChild(style)
}

function createHandle(sidebar: HTMLElement): HTMLDivElement {
  const handle = document.createElement('div')
  handle.className = HANDLE_CLASS

  handle.addEventListener('pointerdown', (event) => {
    if (event.button !== 0) return
    event.preventDefault()
    event.stopPropagation()

    const startX = event.clientX
    const width = sidebar.offsetWidth || 1
    const startCollapsed = isCollapsed()
    let delta = 0
    let dragging = false
    handle.setPointerCapture(event.pointerId)

    const onMove = (moveEvent: PointerEvent) => {
      // 展开时只能往右拖（收起），收起时只能往左拖（展开）。
      delta = startCollapsed
        ? Math.min(Math.max(moveEvent.clientX - startX, -width), 0)
        : Math.min(Math.max(moveEvent.clientX - startX, 0), width)
      if (!dragging && Math.abs(delta) < DRAG_START_PX) return

      dragging = true
      sidebar.setAttribute(DRAGGING_ATTR, '')
      const offset = (startCollapsed ? width : 0) + delta
      // 收起状态的 CSS transform 带 !important，拖动期间要用同样的优先级覆盖。
      sidebar.style.setProperty('transform', `translateX(${offset}px)`, 'important')
    }

    const onUp = () => {
      handle.removeEventListener('pointermove', onMove)
      handle.removeEventListener('pointerup', onUp)
      handle.removeEventListener('pointercancel', onUp)

      // 先恢复过渡动画、再清掉跟手的位移，侧边栏会从当前位置平滑滑到最终状态。
      sidebar.removeAttribute(DRAGGING_ATTR)
      sidebar.style.removeProperty('transform')

      // 点击直接切换；拖动则超过阈值才切换，否则弹回原状态。
      const shouldToggle = !dragging || Math.abs(delta) >= width * TOGGLE_THRESHOLD_RATIO
      setCollapsed(shouldToggle ? !startCollapsed : startCollapsed)
    }

    handle.addEventListener('pointermove', onMove)
    handle.addEventListener('pointerup', onUp)
    handle.addEventListener('pointercancel', onUp)
  })

  return handle
}

function tryApplySidebarCollapse(): boolean {
  if (!enabled) return true

  ensureStyle()

  const sidebar = document.querySelector<HTMLElement>(SIDEBAR_SELECTOR)
  if (!sidebar) return false

  if (!sidebar.hasAttribute(COLLAPSIBLE_ATTR)) {
    sidebar.setAttribute(COLLAPSIBLE_ATTR, '')
    // 把手绝对定位在侧边栏左边缘外侧，侧边栏需要是定位上下文。
    if (window.getComputedStyle(sidebar).position === 'static') {
      sidebar.setAttribute(POSITION_ATTR, sidebar.style.position)
      sidebar.style.position = 'relative'
    }
  }

  if (!sidebar.querySelector(`:scope > .${HANDLE_CLASS}`)) {
    sidebar.appendChild(createHandle(sidebar))
  }

  applyCollapsedState()
  return true
}

function cleanup() {
  const sidebar = document.querySelector<HTMLElement>(SIDEBAR_SELECTOR)
  if (sidebar) {
    sidebar.querySelectorAll(`:scope > .${HANDLE_CLASS}`).forEach((handle) => handle.remove())
    sidebar.removeAttribute(COLLAPSIBLE_ATTR)
    sidebar.removeAttribute(COLLAPSED_ATTR)
    sidebar.removeAttribute(DRAGGING_ATTR)
    sidebar.style.removeProperty('transform')
    if (sidebar.hasAttribute(POSITION_ATTR)) {
      sidebar.style.position = sidebar.getAttribute(POSITION_ATTR) ?? ''
      sidebar.removeAttribute(POSITION_ATTR)
    }
  }
  document.getElementById(STYLE_ID)?.remove()
}

export function updateSocialSidebarCollapse(nextEnabled: boolean) {
  enabled = nextEnabled

  if (enabled && !registered) {
    registered = true
    injector.register(tryApplySidebarCollapse)
  } else if (!enabled && registered) {
    registered = false
    injector.unregister(tryApplySidebarCollapse)
    cleanup()
  }
}

export function refreshSocialSidebarCollapsed() {
  if (enabled) applyCollapsedState()
}
