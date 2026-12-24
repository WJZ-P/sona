/**
 * Built-in CHANGELOG parser
 *
 * At build time, the repo root's CHANGELOG.md is bundled into the core via `?raw`. A hot-updated core
 * carries the release notes for its own version, so no network fetch is needed.
 */
import changelogRaw from '../../CHANGELOG.md?raw'

export interface ChangelogEntry {
  version: string
  date: string
  /** Markdown body under the version heading (excluding the heading line and separators). */
  body: string
}

const VERSION_HEADING = /^## \[(\d+\.\d+\.\d+)\](?:\s*-\s*(.+))?\s*$/

let cachedEntries: ChangelogEntry[] | null = null

export function getChangelogEntries(): ChangelogEntry[] {
  if (cachedEntries) return cachedEntries

  const entries: ChangelogEntry[] = []
  let current: { version: string; date: string; lines: string[] } | null = null

  const flush = () => {
    if (!current) return
    const body = current.lines.join('\n').replace(/\n-{3,}\s*$/, '').trim()
    entries.push({ version: current.version, date: current.date, body })
  }

  for (const line of changelogRaw.split(/\r?\n/)) {
    const match = line.match(VERSION_HEADING)
    if (match) {
      flush()
      current = { version: match[1], date: (match[2] ?? '').trim(), lines: [] }
    } else if (current && !/^-{3,}\s*$/.test(line)) {
      current.lines.push(line)
    }
  }
  flush()

  cachedEntries = entries
  return entries
}

export function compareVersion(left: string, right: string): number {
  const a = left.replace(/^v/i, '').split('.').map((part) => Number.parseInt(part, 10) || 0)
  const b = right.replace(/^v/i, '').split('.').map((part) => Number.parseInt(part, 10) || 0)
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    const diff = (a[i] ?? 0) - (b[i] ?? 0)
    if (diff !== 0) return diff > 0 ? 1 : -1
  }
  return 0
}

/** Returns release notes in the (fromVersion, toVersion] range, newest first. */
export function getChangelogBetween(fromVersion: string, toVersion: string): ChangelogEntry[] {
  return getChangelogEntries().filter((entry) => {
    return compareVersion(entry.version, fromVersion) > 0 && compareVersion(entry.version, toVersion) <= 0
  })
}
