/**
 * Champion balance data updater script (Node environment)
 *
 * Pulls the official Lua data from the LoL Wiki's Module:ChampionData/data,
 * parses it and extracts special-mode balance adjustments, then writes them to
 * src/data/champion-balance.json.
 *
 * Data source: https://wiki.leagueoflegends.com/en-us/Module:ChampionData/data
 *        (Scrapes the HTML page directly and extracts the Lua return table inside the `-- <pre>` markers)
 * Data characteristics: fields are naturally sparse -- if there is no adjustment, the field does not exist; simply ignore it
 *
 * Exit codes:
 *   0 - Updated (data written)
 *   1 - No change or failed (callers do not need to bump the version)
 *
 * Usage:
 *   npx tsx scripts/update-champion-balance.ts
 */

import fs from 'node:fs'
import path from 'node:path'
import crypto from 'node:crypto'
import { execSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import luaparse from 'luaparse'
import { ProxyAgent, setGlobalDispatcher } from 'undici'

const __filename = fileURLToPath(import.meta.url)
const __dirname = path.dirname(__filename)

const WIKI_DATA_URL = 'https://wiki.leagueoflegends.com/en-us/Module:ChampionData/data'
const OUTPUT_PATH = path.resolve(__dirname, '..', 'src', 'data', 'champion-balance.json')

/** Supported modes (raw Wiki keys) */
const GAME_MODES = ['aram', 'urf', 'ofa', 'nb', 'ar', 'usb'] as const

/** Balance stats we care about (raw Wiki field names) */
const STAT_PROPS = [
  'dmg_dealt',
  'dmg_taken',
  'healing',
  'shielding',
  'ability_haste',
  'mana_regen',
  'energy_regen',
  'attack_speed',
  'movement_speed',
  'tenacity',
] as const

// ==================== Lua AST parsing helpers ====================

type LuaField = {
  key?: { raw?: string }
  value: LuaValue
}
type LuaValue = {
  type?: string
  value?: number | string
  raw?: string
  operator?: string
  argument?: { value: number }
  fields?: LuaField[]
}

/** Look up a field in a table by key */
function getField(fields: LuaField[] | undefined, key: string): LuaValue | undefined {
  if (!Array.isArray(fields)) return undefined
  const quoted = `"${key}"`
  for (const f of fields) {
    if (f.key?.raw === quoted) return f.value
  }
  return undefined
}

/** Extract a number (handles UnaryExpression for negative values) */
function getFieldNumber(fields: LuaField[] | undefined, key: string): number | undefined {
  const field = getField(fields, key)
  if (!field) return undefined
  if (typeof field.value === 'number') return field.value
  if (field.operator === '-' && typeof field.argument?.value === 'number') return -field.argument.value
  return undefined
}

/** Extract a string (strip the double quotes) */
function getFieldString(fields: LuaField[] | undefined, key: string): string | undefined {
  const field = getField(fields, key)
  if (!field?.raw) return undefined
  return field.raw.replace(/^"|"$/g, '')
}

// ==================== Main flow ====================

function sha1(text: string): string {
  return crypto.createHash('sha1').update(text).digest('hex')
}

/** Decode HTML entities (&amp; goes last to avoid double decoding) */
function decodeHtmlEntities(text: string): string {
  return text
    .replace(/&quot;/g, '"')
    .replace(/&#0?39;/g, "'")
    .replace(/&apos;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
}

/**
 * Extract the Lua return table from the wiki page HTML.
 * The data is wrapped in the `-- <pre> ... -- </pre>` comment markers (in HTML, `<` is escaped as `&lt;`).
 */
function extractLuaTable(html: string): string {
  // Anchor on the `-- <pre>` marker first to avoid matching "return {" in other scripts on the page
  let preIdx = html.indexOf('&lt;pre')
  if (preIdx < 0) preIdx = html.indexOf('<pre')
  const searchFrom = preIdx >= 0 ? preIdx : 0

  const startIdx = html.indexOf('return {', searchFrom)
  if (startIdx < 0) throw new Error('Start marker "return {" not found')

  // End marker: the lua comment `-- </pre>` (`<` is escaped in HTML); fall back to the real </pre> tag if not found
  let endIdx = html.indexOf('&lt;/pre', startIdx)
  if (endIdx < 0) endIdx = html.indexOf('</pre', startIdx)
  if (endIdx < 0) endIdx = html.length

  // Back up to the `--` before the end comment to strip the trailing `-- </pre>`
  const dashIdx = html.lastIndexOf('--', endIdx)
  if (dashIdx > startIdx) endIdx = dashIdx

  return decodeHtmlEntities(html.substring(startIdx, endIdx)).replace(/\r\n/g, '\n').trimEnd()
}

/** Read the Windows system proxy (WinINET); node's fetch does not use the system proxy by default */
function detectWinInetProxy(): string {
  if (process.platform !== 'win32') return ''
  try {
    const base =
      'reg query "HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Internet Settings"'
    const enable = execSync(`${base} /v ProxyEnable`, { encoding: 'utf-8' })
    if (!/ProxyEnable\s+REG_DWORD\s+0x1/i.test(enable)) return ''

    const server = execSync(`${base} /v ProxyServer`, { encoding: 'utf-8' })
    const match = server.match(/ProxyServer\s+REG_SZ\s+(.+)/i)
    if (!match) return ''

    let value = match[1].trim()
    // For values like "http=host:port;https=host:port", prefer https/http
    if (value.includes('=')) {
      const map = Object.fromEntries(value.split(';').map((s) => s.split('=')))
      value = map['https'] || map['http'] || ''
    }
    if (!value) return ''
    return /^https?:\/\//i.test(value) ? value : `http://${value}`
  } catch {
    return ''
  }
}

/** Resolve proxy: environment variables first, then the Windows system proxy */
function resolveProxy(): string {
  return (
    process.env.HTTPS_PROXY ||
    process.env.https_proxy ||
    process.env.HTTP_PROXY ||
    process.env.http_proxy ||
    process.env.ALL_PROXY ||
    process.env.all_proxy ||
    detectWinInetProxy()
  )
}

async function fetchLuaSource(): Promise<string> {
  // Cloudflare blocks direct node connections by TLS fingerprint; route fetch through a proxy if one exists
  const proxyUrl = resolveProxy()
  if (proxyUrl) {
    setGlobalDispatcher(new ProxyAgent(proxyUrl))
    console.log(`[update-balance] Using proxy: ${proxyUrl}`)
  }

  console.log(`[update-balance] Fetching from LoL Wiki: ${WIKI_DATA_URL}`)
  const res = await fetch(WIKI_DATA_URL, {
    headers: {
      // Cloudflare blocks "browser-spoofing" UAs, but lets simple UAs like curl/wget through
      'Accept': '*/*',
      'User-Agent': 'curl/8.13.0',
    },
    signal: AbortSignal.timeout(30_000),
  })
  if (!res.ok) throw new Error(`HTTP ${res.status}`)

  const html = await res.text()
  return extractLuaTable(html)
}

async function main() {
  const lua = await fetchLuaSource()
  console.log(`[update-balance] Raw Lua length: ${lua.length} bytes`)

  // Parse AST
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const ast = luaparse.parse(lua) as any
  const table = ast.body[0].arguments[0]
  console.log(`[update-balance] Top-level champions: ${table.fields.length}`)

  // Iterate over each champion
  const champions: Record<string, unknown> = {}
  let count = 0

  for (const rootField of table.fields as LuaField[]) {
    const champFields = rootField.value.fields
    if (!champFields) continue

    const id = getFieldNumber(champFields, 'id')
    const apiname = getFieldString(champFields, 'apiname')
    if (!id || id <= 0 || !apiname) continue

    const stats = getField(champFields, 'stats')
    if (!stats?.fields) continue

    // Collect balance adjustments for each mode
    const modeStats: Record<string, Record<string, number>> = {}

    for (const mode of GAME_MODES) {
      const modeNode = getField(stats.fields, mode)
      if (!modeNode?.fields) continue

      const propMap: Record<string, number> = {}
      for (const prop of STAT_PROPS) {
        const value = getFieldNumber(modeNode.fields, prop)
        // Only keep fields that "have an adjustment": the value exists and is not the default 1
        // Wiki data is naturally sparse (no adjustment means the field is absent), but some explicitly set = 1; filter those out
        if (value != null && value !== 1) {
          propMap[prop] = value
        }
      }

      if (Object.keys(propMap).length > 0) {
        modeStats[mode] = propMap
      }
    }

    champions[String(id)] = {
      id,
      alias: apiname,
      stats: modeStats,
    }
    count++
  }

  // Compute a hash of the core data (excluding _meta)
  const championsJson = JSON.stringify(champions)
  const hash = sha1(championsJson)

  // Compare with the old file
  let oldHash = ''
  if (fs.existsSync(OUTPUT_PATH)) {
    try {
      const oldData = JSON.parse(fs.readFileSync(OUTPUT_PATH, 'utf-8'))
      oldHash = oldData?._meta?.sha1 ?? ''
    } catch {
      oldHash = ''
    }
  }

  if (hash === oldHash) {
    console.log(`[update-balance] Data unchanged (sha1=${hash.slice(0, 8)}), skipping update`)
    process.exit(1)
  }

  // Write the new file
  const output = {
    _meta: {
      source: 'lol-wiki',
      sourceUrl: 'https://wiki.leagueoflegends.com/en-us/Module:ChampionData/data',
      updatedAt: new Date().toISOString(),
      sha1: hash,
      championCount: count,
    },
    champions,
  }

  fs.mkdirSync(path.dirname(OUTPUT_PATH), { recursive: true })
  fs.writeFileSync(OUTPUT_PATH, JSON.stringify(output, null, 2) + '\n', 'utf-8')

  console.log(`[update-balance] ✓ Update complete: ${count} champions`)
  console.log(`[update-balance]   old hash: ${oldHash.slice(0, 8) || '(empty)'}`)
  console.log(`[update-balance]   new hash: ${hash.slice(0, 8)}`)
  console.log(`[update-balance]   written to: ${OUTPUT_PATH}`)
  process.exit(0)
}

main().catch((err) => {
  console.error('[update-balance] Failed:', err)
  process.exit(1)
})
