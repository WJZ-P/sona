/**
 * Shared plugin logger utility
 * Supports banner printing, multiple log levels, and console format specifiers (%s, %d, %o, etc.)
 */

type LogLevel = 'info' | 'warn' | 'error' | 'debug'

interface LoggerOptions {
  /** Plugin name */
  name: string
  /** Plugin version */
  version: string
  /** Background color for the name area */
  primaryColor?: string
  /** Background color for the version area */
  accentColor?: string
}

const LEVEL_CONFIG: Record<LogLevel, { badge: string; color: string; method: keyof Console }> = {
  info:  { badge: 'INFO',  color: '#43b581', method: 'log'   },
  warn:  { badge: 'WARN',  color: '#faa61a', method: 'warn'  },
  error: { badge: 'ERROR', color: '#f04747', method: 'error' },
  debug: { badge: 'DEBUG', color: '#7289da', method: 'debug' },
}

export function createLogger(options: LoggerOptions) {
  const {
    name,
    version,
    primaryColor = '#66ccff',
    accentColor = '#43b581',
  } = options

  const prefix = `${name}`

  /** Print a styled banner */
  function printBanner() {
    const nameStyle = [
      'color: #fff',
      `background: ${primaryColor}`,
      'padding: 4px 8px',
      'border-radius: 4px 0 0 4px',
      'font-weight: bold',
      'font-size: 14px',
    ].join(';')

    const versionStyle = [
      'color: #fff',
      `background: ${accentColor}`,
      'padding: 4px 8px',
      'border-radius: 0 4px 4px 0',
      'font-weight: bold',
      'font-size: 14px',
    ].join(';')

    console.log(
      `%c ${name} ଘ(੭ˊᵕˋ)੭* ੈ✩‧₊˚♫ %c v${version} `,
      nameStyle,
      versionStyle,
    )
  }

  /**
   * Log output with a level badge
   * Supports native console format specifiers: %s, %d, %i, %f, %o, %O, %c
   *
   * @example
   *   logger.info('loaded in %dms', 42)
   *   logger.warn('missing key: %s', key)
   *   logger.error('request failed %o', err)
   */
  function log(level: LogLevel, message: string, ...args: unknown[]) {
    const { badge, color, method } = LEVEL_CONFIG[level]

    const nameBadgeStyle = [
      'color: #fff',
      `background: ${primaryColor}`,
      'padding: 2px 6px',
      'border-radius: 3px 0 0 3px',
      'font-weight: bold',
      'font-size: 13px',
    ].join(';')

    const levelBadgeStyle = [
      'color: #fff',
      `background: ${color}`,
      'padding: 2px 6px',
      'border-radius: 0 3px 3px 0',
      'font-weight: bold',
      'font-size: 13px',
    ].join(';')

    const resetStyle = 'color: inherit; background: inherit;'

    // %c plugin name %c level %c message (keep the specifiers for the browser to handle)
    ;(console[method] as (...a: unknown[]) => void)(
      `%c${prefix}%c${badge}%c ${message}`,
      nameBadgeStyle,
      levelBadgeStyle,
      resetStyle,
      ...args,
    )
  }

  return {
    printBanner,
    info:  (msg: string, ...args: unknown[]) => log('info',  msg, ...args),
    warn:  (msg: string, ...args: unknown[]) => log('warn',  msg, ...args),
    error: (msg: string, ...args: unknown[]) => log('error', msg, ...args),
    debug: (msg: string, ...args: unknown[]) => log('debug', msg, ...args),
  }
}
