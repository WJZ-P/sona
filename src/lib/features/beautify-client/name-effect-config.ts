// Keep this order stable: the index is shared with other Sona clients.
export const NAME_EFFECT_MODES = [
  'flow', 'noise', 'glitch', 'neon',
  'prism', 'chrome', 'stars', 'flame',
  'holo', 'matrix', 'bolt', 'vortex',
  'echo', 'tide', 'candy', 'laser',
] as const

export interface NameEffect {
  startColor: string
  endColor: string
  angle: number
  mode: typeof NAME_EFFECT_MODES[number]
  speed: number
  intensity: number
}

export type NameEffectConfig = NameEffect & { enabled: boolean }

export const DEFAULT_NAME_EFFECT: NameEffect = {
  startColor: '#c8aa6e',
  endColor: '#4a9eff',
  angle: 90,
  mode: 'flow',
  speed: 100,
  intensity: 60,
}

function bounded(value: unknown, min: number, max: number, fallback: number) {
  return typeof value === 'number' && Number.isFinite(value)
    ? Math.min(max, Math.max(min, Math.round(value)))
    : fallback
}

function color(value: unknown, fallback: string) {
  return typeof value === 'string' && /^#[0-9a-f]{6}$/i.test(value.trim()) ? value.trim().toLowerCase() : fallback
}

// Older local settings and friend profiles only include colors and angle.
export function normalizeNameEffect(value: Partial<NameEffect>): NameEffect {
  const defaults = DEFAULT_NAME_EFFECT
  return {
    startColor: color(value.startColor, defaults.startColor),
    endColor: color(value.endColor, defaults.endColor),
    angle: bounded(value.angle, 0, 360, defaults.angle),
    mode: value.mode && NAME_EFFECT_MODES.includes(value.mode) ? value.mode : defaults.mode,
    speed: bounded(value.speed, 50, 200, defaults.speed),
    intensity: bounded(value.intensity, 0, 100, defaults.intensity),
  }
}

export function nameEffectVariables(effect: NameEffect) {
  return {
    '--sona-name-gradient-start': effect.startColor,
    '--sona-name-gradient-end': effect.endColor,
    '--sona-name-gradient-angle': `${effect.angle}deg`,
    '--sona-name-period': `${360 / effect.speed}s`,
    '--sona-name-power': String(effect.intensity / 100),
  }
}

export function sameNameEffect(a?: NameEffect | null, b?: NameEffect | null): boolean {
  if (!a || !b) return !a && !b
  return a.startColor === b.startColor && a.endColor === b.endColor && a.angle === b.angle
    && a.mode === b.mode && a.speed === b.speed && a.intensity === b.intensity
}
