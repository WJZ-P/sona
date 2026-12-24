import type { ShellEnv } from '@/shell/contract'

/** Runtime environment passed in by the shell; null in dev mode or when the core is loaded directly from the legacy entry. */
let shellEnv: ShellEnv | null = null

export function setShellEnv(env: ShellEnv | null | undefined) {
  shellEnv = env ?? null
}

export function getShellEnv(): ShellEnv | null {
  return shellEnv
}
