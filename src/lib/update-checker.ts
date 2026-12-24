declare const __PLUGIN_VERSION__: string

import { logger } from '@/index'
import { lcu } from '@/lib/lcu'
import { store } from '@/lib/store'
import { getShellEnv } from '@/lib/shell-env'
import { MANUAL_UPDATE_REQUIRED_STORE_KEY } from '@/shell/contract'

export interface UpdateInfo {
  currentVersion: string
  latestVersion: string
  releaseName: string
  releaseUrl: string
  releaseBody: string
  publishedAt: string
}

interface GithubReleaseResponse {
  tag_name?: string
  name?: string
  html_url?: string
  body?: string
  published_at?: string
}

export interface UpdateState {
  status: 'idle' | 'checking' | 'available' | 'latest' | 'error'
  info: UpdateInfo | null
  error: string
}

const RELEASE_PAGE_URL = 'https://com.hytale.net.cn/WJZ-P/sona/releases'
const GITHUB_API_LATEST = 'https://api.github.com/repos/WJZ-P/sona/releases/latest'
const GITHUB_API_RELEASES = 'https://api.github.com/repos/WJZ-P/sona/releases'

function wrapCorsProxy(targetUrl: string): string {
  return `https://corsproxy.io/?${encodeURIComponent(targetUrl)}`
}
let state: UpdateState = {
  status: 'idle',
  info: null,
  error: '',
}
let inFlight: Promise<UpdateState> | null = null
let notifiedVersion = ''
const listeners = new Set<(state: UpdateState) => void>()

function emit() {
  const snapshot = getUpdateState()
  listeners.forEach((listener) => listener(snapshot))
}

function setState(next: UpdateState) {
  state = next
  emit()
}

export function getUpdateState(): UpdateState {
  return {
    ...state,
    info: state.info ? { ...state.info } : null,
  }
}

export function onUpdateStateChange(listener: (state: UpdateState) => void): () => void {
  listeners.add(listener)
  listener(getUpdateState())
  return () => listeners.delete(listener)
}

function normalizeVersion(version: string): string {
  return version.trim().replace(/^v/i, '')
}

function compareVersion(a: string, b: string): number {
  const left = normalizeVersion(a).split(/[.-]/)
  const right = normalizeVersion(b).split(/[.-]/)
  const length = Math.max(left.length, right.length)

  for (let index = 0; index < length; index += 1) {
    const leftPart = Number.parseInt(left[index] ?? '0', 10)
    const rightPart = Number.parseInt(right[index] ?? '0', 10)
    const leftNumber = Number.isFinite(leftPart) ? leftPart : 0
    const rightNumber = Number.isFinite(rightPart) ? rightPart : 0
    if (leftNumber !== rightNumber) return leftNumber - rightNumber
  }

  return 0
}

function getSkippedUpdateVersion(): string {
  return normalizeVersion(store.get('skippedUpdateVersion') ?? '')
}

async function fetchLatestRelease(): Promise<GithubReleaseResponse> {
  const errors: string[] = []
  const candidates: Array<{ url: string; kind: 'single' | 'array' }> = [
    { url: wrapCorsProxy(GITHUB_API_LATEST), kind: 'single' },
    { url: wrapCorsProxy(GITHUB_API_RELEASES), kind: 'array' },
  ]

  for (const { url, kind } of candidates) {
    try {
      const response = await fetch(url, {
        method: 'GET',
        mode: 'cors',
        headers: {
          Accept: 'application/vnd.github+json',
        },
      })
      const text = await response.text()

      if (!response.ok) {
        errors.push(`${url} -> ${response.status} ${response.statusText}`)
        continue
      }

      const parsed = JSON.parse(text) as unknown
      const data = kind === 'single'
        ? (parsed as GithubReleaseResponse)
        : (Array.isArray(parsed) && parsed[0] ? (parsed[0] as GithubReleaseResponse) : null)

      if (!data?.tag_name) {
        errors.push(`${url} -> missing tag_name`)
        continue
      }

      return data
    } catch (err) {
      errors.push(`${url} -> ${err instanceof Error ? err.message : String(err)}`)
    }
  }

  throw new Error(errors.join(' | ') || 'no release api response')
}

export function getReleasePageUrl(): string {
  return RELEASE_PAGE_URL
}

export function checkForUpdates(): Promise<UpdateState> {
  if (inFlight) return inFlight

  setState({ status: 'checking', info: null, error: '' })

  inFlight = fetchLatestRelease()
    .then((release) => {
      const currentVersion = normalizeVersion(__PLUGIN_VERSION__)
      const latestVersion = normalizeVersion(release.tag_name ?? '')
      const skippedVersion = getSkippedUpdateVersion()
      if (skippedVersion && compareVersion(currentVersion, skippedVersion) >= 0) {
        store.set('skippedUpdateVersion', null)
      }

      if (isHandledByDynamicUpdate(latestVersion)) {
        const next: UpdateState = { status: 'latest', info: null, error: '' }
        setState(next)
        logger.info('[Update] New version %s is downloaded in the background by hot update; skipping manual update prompt.', latestVersion)
        return next
      }

      if (!latestVersion || compareVersion(latestVersion, currentVersion) <= 0) {
        const next: UpdateState = { status: 'latest', info: null, error: '' }
        setState(next)
        return next
      }

      if (latestVersion === skippedVersion) {
        const next: UpdateState = { status: 'latest', info: null, error: '' }
        setState(next)
        logger.info('[Update] Skipped version %s; no prompt this time.', latestVersion)
        return next
      }

      const next: UpdateState = {
        status: 'available',
        error: '',
        info: {
          currentVersion,
          latestVersion,
          releaseName: release.name || `Sona v${latestVersion}`,
          releaseUrl: release.html_url || RELEASE_PAGE_URL,
          releaseBody: release.body || 'No release notes were provided for this version.',
          publishedAt: release.published_at || '',
        },
      }
      setState(next)
      logger.info('[Update] New version detected: %s -> %s', currentVersion, latestVersion)
      notifyUpdateAvailable(currentVersion, latestVersion)
      return next
    })
    .catch((err) => {
      const message = err instanceof Error ? err.message : String(err)
      const next: UpdateState = { status: 'error', info: null, error: message }
      setState(next)
      logger.warn('[Update] Failed to check for updates:', err)
      return next
    })
    .finally(() => {
      inFlight = null
    })

  return inFlight
}

/**
 * When running on the shell with hot update enabled, the shell downloads new versions in the background,
 * so no manual download prompt is needed. Prompt as usual only when the new version requires a newer shell
 * API (the shell writes MANUAL_UPDATE_REQUIRED_STORE_KEY).
 */
function isHandledByDynamicUpdate(latestVersion: string): boolean {
  if (!getShellEnv() || !store.get('dynamicCoreUpdate')) return false
  const manualVersion = DataStore.get<string>(MANUAL_UPDATE_REQUIRED_STORE_KEY)
  return !manualVersion || compareVersion(latestVersion, normalizeVersion(manualVersion)) < 0
}

export function skipUpdateVersion(version: string): UpdateState {
  const normalizedVersion = normalizeVersion(version)
  if (!normalizedVersion) return getUpdateState()

  store.set('skippedUpdateVersion', normalizedVersion)
  notifiedVersion = normalizedVersion

  if (state.info?.latestVersion === normalizedVersion) {
    setState({ status: 'latest', info: null, error: '' })
  } else {
    emit()
  }

  logger.info('[Update] Skipping update prompt for version: %s', normalizedVersion)
  return getUpdateState()
}

export function clearSkippedUpdateVersion() {
  store.set('skippedUpdateVersion', null)
  notifiedVersion = ''
}

function notifyUpdateAvailable(currentVersion: string, latestVersion: string) {
  if (notifiedVersion === latestVersion) return
  notifiedVersion = latestVersion

  void lcu.sendNotification(
    'New Sona version available',
    `${currentVersion} → ${latestVersion}. Open the Sona panel to see what's new.`,
  ).catch((err) => {
    notifiedVersion = ''
    logger.warn('[Update] Failed to send update notification:', err)
  })
}
