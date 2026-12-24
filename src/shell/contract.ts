/**
 * Contract between the shell (plugins/sona/index.js) and the core (core.js).
 *
 * The shell rarely updates, while the core can be replaced via hot update. As long as the interface here stays unchanged, a new core can run on an old shell;
 * if the interface changes incompatibly, SHELL_API_VERSION must be incremented by 1. Old shells will refuse to download cores requiring a higher version,
 * and users will need to update the plugin manually once.
 */

/** Current shell interface version. Increment only on incompatible changes to the shell-core interface. */
export const SHELL_API_VERSION = 1

/** Global variable name exposed by the core IIFE build; the shell reads the exports from here after executing the code. */
export const CORE_GLOBAL_NAME = 'SonaCore'

/** DataStore key for the hot update switch (matches the `sona:` prefix in store.ts). */
export const DYNAMIC_UPDATE_STORE_KEY = 'sona:dynamicCoreUpdate'

/**
 * When a new version requires a higher shell API and cannot hot-update, the shell writes that version to this DataStore key;
 * the core's update check uses it to decide whether to still prompt the user to download manually.
 */
export const MANUAL_UPDATE_REQUIRED_STORE_KEY = 'sona-shell:manual-update-required'

export type CoreSource = 'bundled' | 'remote'

/** Runtime environment passed by the shell to the core's init. */
export interface ShellEnv {
  apiVersion: number
  /** The shell module's own import.meta.url; the core uses it to resolve the plugin directory. */
  metaUrl: string
  /** Version of the currently running core. */
  coreVersion: string
  /** Core source: the bundled version installed with the plugin, or the hot-update downloaded version. */
  coreSource: CoreSource
  /** Bundled core version installed with the plugin. */
  bundledVersion: string
}

/** Entry points exported by the core. */
export interface SonaCoreModule {
  init(context: unknown, env?: ShellEnv): void
  load(): void
}

/** Release manifest on the main branch of jsDelivr, generated at build time and committed with each version. */
export interface CoreManifest {
  version: string
  /** Minimum shell API version required to run this core. */
  minShellApi: number
  /** SHA-256 (hex) of the core.js contents. */
  sha256: string
  size: number
}
