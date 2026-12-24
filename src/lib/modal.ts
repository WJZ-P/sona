/**
 * Modal window state management
 * Pure state logic with zero DOM operations, safe to import from any module.
 */

import { store } from '@/lib/store'

type VisibilityListener = (visible: boolean) => void
const listeners: Set<VisibilityListener> = new Set()

let modalVisible = false

export function isModalVisible() {
  return modalVisible
}

export function openModal() {
  modalVisible = true
  listeners.forEach((fn) => fn(modalVisible))
}

export function closeModal() {
  modalVisible = false
  listeners.forEach((fn) => fn(modalVisible))
}

export function toggleModal() {
  if (modalVisible) closeModal()
  else openModal()
}

/**
 * Listen for changes to modal window visibility
 * @returns A function to unsubscribe
 */
export function onModalVisibilityChange(fn: VisibilityListener) {
  listeners.add(fn)
  return () => {
    listeners.delete(fn)
  }
}

// ==================== Hotkey ====================

let currentHotkey = ''

function onKeyDown(e: KeyboardEvent) {
  if (e.key === currentHotkey) {
    e.preventDefault()
    e.stopPropagation()
    toggleModal()
  }
}

/**
 * Register the global hotkey and watch the store to rebind automatically
 */
export function registerHotkey() {
  currentHotkey = store.get('hotkey')
  document.addEventListener('keydown', onKeyDown, true)

  store.onChange('hotkey', (newKey) => {
    currentHotkey = newKey
  })
}
