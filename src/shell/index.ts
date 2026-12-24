/// <reference path="../../pengu.d.ts" />
/**
 * Sona shell (becomes the entry portion of plugins/sona/index.js after build)
 *
 * Responsibilities:
 * 1. On startup, decide which core to run: a new version downloaded via hot update into DataStore, or the bundled version installed with the plugin;
 * 2. Synchronously execute the core and hand over the Pengu init / load lifecycle, keeping the registration timing of early hooks exactly the same as before;
 * 3. After startup, check for a new version in the background: do nothing if the version is the same, download and save only if there is a new one, taking effect on next startup;
 * 4. If a hot-update version fails to boot repeatedly, automatically blocklist it and fall back to the bundled version.
 *
 * The shell itself rarely changes; after changes users must update the plugin manually. All business code lives in the core.
 */
import {
  CORE_GLOBAL_NAME,
  DYNAMIC_UPDATE_STORE_KEY,
  MANUAL_UPDATE_REQUIRED_STORE_KEY,
  SHELL_API_VERSION,
  type CoreManifest,
  type CoreSource,
  type ShellEnv,
  type SonaCoreModule,
} from './contract'

declare const __PLUGIN_VERSION__: string
/** Prepended to this file by vite.config.ts at build time; executes the bundled core and returns its exports. */
declare function __sonaLoadBundledCore(): SonaCoreModule

const BUNDLED_VERSION = __PLUGIN_VERSION__
const CDN_BASE = 'https://cdn.jsdelivr.net/gh/WJZ-P/sona'
/**
 * Preferred: fetch the latest Release tag via the GitHub API, then fetch the manifest under that tag.
 * Every version has a new URL, so it is unaffected by jsDelivr caching.
 */
const GITHUB_LATEST_RELEASE_API = 'https://api.github.com/repos/WJZ-P/sona/releases/latest'
const getTagManifestUrl = (tag: string) => `${CDN_BASE}@${tag}/core-manifest.json`
/**
 * Fallback: the manifest on the main branch. jsDelivr caches "which commit main points to" (up to ~12 hours, purge cannot clear it),
 * so a stale version may be returned when releases are close together; use only when the GitHub API is unavailable.
 */
const MAIN_MANIFEST_URL = `${CDN_BASE}@main/core-manifest.json`
const getCoreUrl = (version: string) => `${CDN_BASE}@v${version}/core.js`

const SAVED_CORE_KEY = 'sona-shell:core'
const BOOT_KEY = 'sona-shell:boot'
const BLOCKED_KEY = 'sona-shell:blocked'

/** After this many consecutive failed boots of the same hot-update version, blocklist it and fall back to the bundled version. */
const MAX_FAILED_BOOTS = 2
/** Delay the update check after startup: the manifest is only ~100 bytes, so just offset it slightly from the client startup request burst. */
const UPDATE_CHECK_DELAY_MS = 3_000
const MANIFEST_TIMEOUT_MS = 10_000
const CORE_DOWNLOAD_TIMEOUT_MS = 60_000
const LOG_PREFIX = '[Sona][Shell]'

interface SavedCore {
  version: string
  code: string
  sha256: string
  savedAt: number
}

interface BootRecord {
  version: string
  /** true means this version started booting but load has not completed yet. */
  pending: boolean
  failures: number
}

let core: SonaCoreModule | null = null
/** Source of the manifest in the most recent update check, for the debug entry point to inspect */
let lastManifestSource: 'github-release' | 'jsdelivr-main' | null = null
let runningVersion = BUNDLED_VERSION
let runningSource: CoreSource = 'bundled'

// ==================== Lifecycle ====================

export function init(context: unknown) {
  const saved = selectSavedCore()
  if (saved) {
    try {
      const remoteCore = evaluateCore(saved.code)
      remoteCore.init(context, createEnv(saved.version, 'remote'))
      core = remoteCore
      runningVersion = saved.version
      runningSource = 'remote'
      console.info('%s started hot-update version v%s (bundled v%s)', LOG_PREFIX, saved.version, BUNDLED_VERSION)
      return
    } catch (error) {
      // init may already have partially run; after fallback the bundled version will register hooks again. Duplicates are better than the plugin failing entirely.
      console.error('%s hot-update version v%s failed to start, falling back to bundled version:', LOG_PREFIX, saved.version, error)
      blockVersion(saved.version)
    }
  }

  core = __sonaLoadBundledCore()
  core.init(context, createEnv(BUNDLED_VERSION, 'bundled'))
  console.info('%s started bundled version v%s', LOG_PREFIX, BUNDLED_VERSION)
}

export function load() {
  if (!core) return

  try {
    core.load()
  } catch (error) {
    if (runningSource === 'remote') {
      console.error('%s hot-update version v%s failed to load, will fall back to the bundled version on next startup:', LOG_PREFIX, runningVersion, error)
      blockVersion(runningVersion)
      safeToast('error', `Sona v${runningVersion} failed to load; after restarting the client it will fall back to v${BUNDLED_VERSION}`)
    }
    throw error
  }

  if (runningSource === 'remote') {
    DataStore.set(BOOT_KEY, { version: runningVersion, pending: false, failures: 0 } satisfies BootRecord)
  }

  window.setTimeout(() => {
    void checkForCoreUpdate()
  }, UPDATE_CHECK_DELAY_MS)
}

// ==================== Debug entry point ====================

/**
 * For use in the DevTools console: window.__SONA_SHELL__
 * - status(): view the running version, saved version, boot record, and blocklist
 * - checkForUpdate(): run an update check immediately (without waiting for the post-startup automatic check)
 * - reset(): clear the hot-updated core, boot record, and blocklist; next startup returns to the bundled version
 */
const shellDebugApi = {
  apiVersion: SHELL_API_VERSION,
  bundledVersion: BUNDLED_VERSION,
  status() {
    const saved = readSavedCore()
    return {
      running: { version: runningVersion, source: runningSource },
      bundledVersion: BUNDLED_VERSION,
      saved: saved ? { version: saved.version, sha256: saved.sha256, size: saved.code.length, savedAt: new Date(saved.savedAt).toLocaleString() } : null,
      boot: DataStore.get<BootRecord>(BOOT_KEY) ?? null,
      blocked: getBlockedVersions(),
      dynamicUpdateEnabled: isDynamicUpdateEnabled(),
      manualUpdateRequired: DataStore.get<string>(MANUAL_UPDATE_REQUIRED_STORE_KEY) ?? null,
      lastManifestSource,
    }
  },
  checkForUpdate: checkForCoreUpdate,
  reset() {
    DataStore.remove(SAVED_CORE_KEY)
    DataStore.remove(BOOT_KEY)
    DataStore.remove(BLOCKED_KEY)
    DataStore.remove(MANUAL_UPDATE_REQUIRED_STORE_KEY)
    console.info('%s cleared hot-update data; next startup will use bundled version v%s', LOG_PREFIX, BUNDLED_VERSION)
  },
}

;(window as unknown as { __SONA_SHELL__?: typeof shellDebugApi }).__SONA_SHELL__ = shellDebugApi

function createEnv(coreVersion: string, coreSource: CoreSource): ShellEnv {
  return {
    apiVersion: SHELL_API_VERSION,
    metaUrl: import.meta.url,
    coreVersion,
    coreSource,
    bundledVersion: BUNDLED_VERSION,
  }
}

// ==================== Core selection ====================

function isDynamicUpdateEnabled(): boolean {
  return DataStore.get<boolean>(DYNAMIC_UPDATE_STORE_KEY) !== false
}

function readSavedCore(): SavedCore | null {
  const saved = DataStore.get<SavedCore>(SAVED_CORE_KEY)
  if (!saved || typeof saved.version !== 'string' || typeof saved.code !== 'string' || !saved.code) return null
  return saved
}

function getBlockedVersions(): string[] {
  const blocked = DataStore.get<string[]>(BLOCKED_KEY)
  return Array.isArray(blocked) ? blocked : []
}

function blockVersion(version: string) {
  const blocked = getBlockedVersions()
  if (!blocked.includes(version)) {
    DataStore.set(BLOCKED_KEY, [...blocked, version].slice(-20))
  }
  if (readSavedCore()?.version === version) {
    DataStore.remove(SAVED_CORE_KEY)
  }
  DataStore.remove(BOOT_KEY)
  console.warn('%s blocklisted hot-update version v%s', LOG_PREFIX, version)
}

/**
 * Returns the hot-update version to start this time; returns null if conditions are not met so the caller uses the bundled version.
 * Also maintains the boot record: if the previous startup did not reach load completion, it counts as one failure.
 */
function selectSavedCore(): SavedCore | null {
  if (!isDynamicUpdateEnabled()) return null

  const saved = readSavedCore()
  if (!saved) return null

  if (compareVersion(saved.version, BUNDLED_VERSION) <= 0) {
    // The user manually installed the same or a newer plugin version, so the saved hot-update code is stale.
    DataStore.remove(SAVED_CORE_KEY)
    DataStore.remove(BOOT_KEY)
    return null
  }

  if (getBlockedVersions().includes(saved.version)) return null

  const boot = DataStore.get<BootRecord>(BOOT_KEY)
  const failures = boot?.pending && boot.version === saved.version ? boot.failures + 1 : 0
  if (failures >= MAX_FAILED_BOOTS) {
    console.error('%s hot-update version v%s failed to complete startup %d times in a row, falling back to bundled version', LOG_PREFIX, saved.version, failures)
    blockVersion(saved.version)
    return null
  }

  DataStore.set(BOOT_KEY, { version: saved.version, pending: true, failures } satisfies BootRecord)
  return saved
}

/** Synchronously execute the core IIFE code and extract its exports. */
function evaluateCore(code: string): SonaCoreModule {
  const factory = new Function(`${code}\n;return ${CORE_GLOBAL_NAME};`) as () => SonaCoreModule
  const coreModule = factory()
  if (!coreModule || typeof coreModule.init !== 'function' || typeof coreModule.load !== 'function') {
    throw new Error('Core exports are missing init / load')
  }
  return coreModule
}

// ==================== Check and download updates ====================

/** Update check result, for viewing in the console via the debug entry point. */
type UpdateCheckResult =
  | 'disabled'
  | 'latest'
  | 'blocked'
  | 'shell-too-old'
  | 'downloaded'
  | 'failed'

async function checkForCoreUpdate(): Promise<UpdateCheckResult> {
  if (!isDynamicUpdateEnabled()) return 'disabled'

  try {
    const manifest = await fetchManifest()
    DataStore.remove(MANUAL_UPDATE_REQUIRED_STORE_KEY)
    const saved = readSavedCore()
    const newestLocal = saved && compareVersion(saved.version, runningVersion) > 0 ? saved.version : runningVersion

    if (compareVersion(manifest.version, newestLocal) <= 0) {
      console.info('%s already on the latest version v%s', LOG_PREFIX, newestLocal)
      return 'latest'
    }
    if (getBlockedVersions().includes(manifest.version)) {
      console.warn('%s latest version v%s is blocklisted, skipping download', LOG_PREFIX, manifest.version)
      return 'blocked'
    }
    if (manifest.minShellApi > SHELL_API_VERSION) {
      DataStore.set(MANUAL_UPDATE_REQUIRED_STORE_KEY, manifest.version)
      console.warn(
        '%s v%s requires shell API version %d (current %d), please update Sona manually',
        LOG_PREFIX,
        manifest.version,
        manifest.minShellApi,
        SHELL_API_VERSION,
      )
      return 'shell-too-old'
    }

    console.info('%s found new version v%s, starting download', LOG_PREFIX, manifest.version)
    const code = await fetchWithTimeout(getCoreUrl(manifest.version), {}, CORE_DOWNLOAD_TIMEOUT_MS)
      .then((resp) => {
        if (!resp.ok) throw new Error(`Failed to download core.js: HTTP ${resp.status}`)
        return resp.text()
      })

    const sha256 = await sha256Hex(code)
    if (sha256 !== manifest.sha256) {
      throw new Error(`core.js checksum mismatch: expected ${manifest.sha256}, got ${sha256}`)
    }
    // Compile only, do not execute, to catch syntax errors early and avoid saving code that would crash on startup.
    new Function(code)

    DataStore.set(SAVED_CORE_KEY, { version: manifest.version, code, sha256, savedAt: Date.now() } satisfies SavedCore)
    DataStore.remove(BOOT_KEY)
    console.info('%s v%s saved, will take effect on next startup', LOG_PREFIX, manifest.version)
    // Ctrl+Enter is the restart-client hotkey in the current Pengu Loader version; after restart the shell will read the newly saved version.
    safeToast('success', `Sona v${manifest.version} downloaded; press Ctrl+Enter to restart the client and apply it`)
    return 'downloaded'
  } catch (error) {
    console.warn('%s failed to check for or download updates, will retry on next startup:', LOG_PREFIX, error)
    return 'failed'
  }
}

async function fetchManifest(): Promise<CoreManifest> {
  try {
    const tag = await fetchLatestReleaseTag()
    const manifest = await fetchManifestFrom(getTagManifestUrl(tag))
    if (compareVersion(manifest.version, tag) !== 0) {
      throw new Error(`Manifest version under ${tag} is ${manifest.version}, which does not match the tag`)
    }
    lastManifestSource = 'github-release'
    return manifest
  } catch (error) {
    // The GitHub API is unstable on some networks, or anonymous requests exceed the rate limit (60 per hour)
    console.warn('%s failed to fetch the latest version via GitHub Release, falling back to the main branch manifest:', LOG_PREFIX, error)
    const manifest = await fetchManifestFrom(MAIN_MANIFEST_URL)
    lastManifestSource = 'jsdelivr-main'
    return manifest
  }
}

async function fetchLatestReleaseTag(): Promise<string> {
  const resp = await fetchWithTimeout(
    GITHUB_LATEST_RELEASE_API,
    { cache: 'no-store', headers: { Accept: 'application/vnd.github+json' } },
    MANIFEST_TIMEOUT_MS,
  )
  if (!resp.ok) throw new Error(`GitHub API HTTP ${resp.status}`)

  const release = await resp.json() as { tag_name?: unknown }
  const tag = typeof release.tag_name === 'string' ? release.tag_name : ''
  if (!/^v\d+\.\d+\.\d+$/.test(tag)) throw new Error(`Unrecognized tag: ${tag || '(empty)'}`)
  return tag
}

async function fetchManifestFrom(url: string): Promise<CoreManifest> {
  // Bypass the browser HTTP cache; especially important for the main branch manifest
  const resp = await fetchWithTimeout(url, { cache: 'no-store' }, MANIFEST_TIMEOUT_MS)
  if (!resp.ok) throw new Error(`Failed to fetch version manifest: HTTP ${resp.status}`)

  const manifest = await resp.json() as Partial<CoreManifest>
  if (
    typeof manifest.version !== 'string'
    || typeof manifest.sha256 !== 'string'
    || typeof manifest.minShellApi !== 'number'
  ) {
    throw new Error('Invalid version manifest format')
  }
  return manifest as CoreManifest
}

async function fetchWithTimeout(url: string, init: RequestInit, timeoutMs: number): Promise<Response> {
  const controller = new AbortController()
  const timer = window.setTimeout(() => controller.abort(), timeoutMs)
  try {
    return await fetch(url, { ...init, signal: controller.signal })
  } finally {
    window.clearTimeout(timer)
  }
}

async function sha256Hex(text: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text))
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('')
}

// ==================== Utilities ====================

function compareVersion(left: string, right: string): number {
  const a = left.replace(/^v/i, '').split('.').map((part) => Number.parseInt(part, 10) || 0)
  const b = right.replace(/^v/i, '').split('.').map((part) => Number.parseInt(part, 10) || 0)
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    const diff = (a[i] ?? 0) - (b[i] ?? 0)
    if (diff !== 0) return diff > 0 ? 1 : -1
  }
  return 0
}

function safeToast(type: 'success' | 'error', message: string) {
  try {
    if (typeof Toast !== 'undefined') Toast[type](message)
  } catch {
    // Ignore when Toast is unavailable; the log already has a record.
  }
}
