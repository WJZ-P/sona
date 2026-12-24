/**
 * Collapsible friends list
 *
 * Attaches a handle outside the left edge of the right-side friends list (section.rcp-fe-viewport-sidebar):
 * - Expanded: drag the handle right to slide the friends list out with the pointer; releasing past the threshold collapses it, otherwise it snaps back; a plain click also collapses it.
 * - Collapsed: the whole sidebar is translated off-screen and the handle sits at the window's right edge; drag left or click to expand.
 *
 * Only transform is used to slide the whole sidebar, never width, to avoid breaking the client's internal layout.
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

/** Handle width: sits outside the sidebar's left edge and stays visible at the window's right edge when collapsed. */
const HANDLE_WIDTH_PX = 16
/** Dragging past this fraction of the sidebar width toggles collapse / expand on release. */
const TOGGLE_THRESHOLD_RATIO = 0.25
/** Movement below this distance counts as a click rather than a drag. */
const DRAG_START_PX = 4

let enabled = false
let registered = false

const STYLE_TEXT = `
  ${SIDEBAR_SELECTOR}[${COLLAPSIBLE_ATTR}] {
    /* The handle sits outside the sidebar's left edge and must not be clipped by the sidebar itself */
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
      // When expanded, only drag right (collapse); when collapsed, only drag left (expand).
      delta = startCollapsed
        ? Math.min(Math.max(moveEvent.clientX - startX, -width), 0)
        : Math.min(Math.max(moveEvent.clientX - startX, 0), width)
      if (!dragging && Math.abs(delta) < DRAG_START_PX) return

      dragging = true
      sidebar.setAttribute(DRAGGING_ATTR, '')
      const offset = (startCollapsed ? width : 0) + delta
      // The collapsed CSS transform uses !important, so override it with the same priority while dragging.
      sidebar.style.setProperty('transform', `translateX(${offset}px)`, 'important')
    }

    const onUp = () => {
      handle.removeEventListener('pointermove', onMove)
      handle.removeEventListener('pointerup', onUp)
      handle.removeEventListener('pointercancel', onUp)

      // Restore the transition first, then clear the dragged offset so the sidebar glides smoothly from its current position to the final state.
      sidebar.removeAttribute(DRAGGING_ATTR)
      sidebar.style.removeProperty('transform')

      // A click toggles directly; a drag only toggles past the threshold, otherwise it snaps back.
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
    // The handle is absolutely positioned outside the sidebar's left edge, so the sidebar must be a positioning context.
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
