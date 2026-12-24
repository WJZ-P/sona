/**
 * PenguLoader Runtime API Type Declarations
 * @see https://pengu.lol/runtime-api
 */

import type { Root } from 'react-dom/client'

declare global {
  interface PenguContext {
    meta: {
      name: string
      version?: string
      [key: string]: unknown
    }
    rcp: {
      preInit: (name: string, callback: (api: unknown) => void) => void
      /**
       * Fires the callback once the specified RCP module has initialized.
       *
       * @param name Target RCP module name (e.g. 'rcp-fe-ember-libs')
       * @param callback Callback that receives the module's api object
       * @param blocking Important:
       *   - false (default): only applies to "future initialization events"; if the target module has already initialized, the callback is not replayed.
       *                     This means callbacks registered after a Pengu HMR / page reload may miss the window.
       *   - true: even if the target module has already initialized, the callback is immediately replayed once with the cached api;
       *           and the target module waits for the callback Promise to resolve before continuing initialization --
       *           hook-style usage (such as hijacking getEmber) must pass true, otherwise the hijack window may be missed.
       */
      postInit: (name: string, callback: (api: unknown) => unknown, blocking?: boolean) => void
      /**
       * Waits for an RCP module to be ready like postInit, but returns a Promise, **and still resolves even if the target plugin has already loaded**.
       * A more robust choice than postInit -- unaffected by plugin load timing.
       *
       * @example
       *   const chat = await context.rcp.whenReady('rcp-be-lol-chat')
       *   const [a, b] = await context.rcp.whenReady(['rcp-a', 'rcp-b'])
       */
      whenReady: {
        (name: string): Promise<unknown>
        (names: string[]): Promise<unknown[]>
      }
      /** Synchronously gets an RCP plugin registered in the callbacks map (must be registered via whenReady/postInit first) */
      get: (name: string) => unknown
    }
    socket: {
      observe: (uri: string, callback: (data: unknown) => void) => void
      disconnect: () => void
    }
  }

  interface Window {
    /** Opens Chrome DevTools window */
    openDevTools(remote?: boolean): void
    /** Opens the plugins folder */
    openPluginsFolder(path?: string): void
    /** Reloads the client (ignores cache) */
    reloadClient(): void
    /** Restarts the client (all UX processes) */
    restartClient(): void
    /** Gets the current script path */
    getScriptPath(): string
    /** Sona plugin runtime state */
    __SONA_RUNTIME__?: SonaRuntime
  }

  /** Pengu Loader namespace */
  const Pengu: {
    /** Current Pengu Loader version */
    version: string
  }

  /** Toast notification API @since v1.1.0 */
  const Toast: {
    /** Push a notification with a success checkmark icon */
    success(message: string): void
    /** Push a notification with a failure icon */
    error(message: string): void
    /** Push a progress notification that awaits a promise */
    promise<T>(promise: Promise<T>, msg: { loading: string; success: string; error: string }): Promise<T>
  }

  /**
   * DataStore - persistent storage API
   * Data is stored on disk in JSON format
   * @see https://pengu.lol/runtime-api/data-store
   */
  const DataStore: {
    /** Stores data, returns whether it succeeded */
    set(key: string | number, value: unknown): boolean
    /** Reads data, returns fallback or undefined if it does not exist */
    get<T = unknown>(key: string | number, fallback?: T): T | undefined
    /** Checks whether a key exists */
    has(key: string | number): boolean
    /** Removes data, returns whether it succeeded */
    remove(key: string | number): boolean
  }

  /**
   * Effect - window visual effects API
   * @see https://pengu.dev/runtime-api/effect
   */
  const Effect: {
    /** Applies a window visual effect */
    apply(name: 'transparent' | 'blurbehind' | 'acrylic' | 'unified' | 'mica' | 'vibrancy', options?: { color?: string; material?: string; alwaysOn?: boolean }): void
    /** Clears the current effect */
    clear(): void
    /** Sets the theme */
    setTheme(theme: 'light' | 'dark'): void
  }

  type SonaRuntime = {
    container: HTMLDivElement | null
    root: Root | null
    hasShownStartupToast: boolean
    hasShownSpecialDayToast: boolean
  }
}

export {}
