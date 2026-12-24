/**
 * Champion select anonymous mode XORs the UUID with a fixed 16-byte mask.
 * XOR is reversible, so the same operation turns obfuscatedPuuid back into the real PUUID.
 */
const CHAMP_SELECT_PUUID_MASK = [
  129, 112, 118, 169, 244, 81, 80, 155,
  149, 152, 104, 19, 206, 145, 23, 231,
] as const

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/**
 * Restores obfuscatedPuuid from a champion select session into a PUUID usable for LCU / SGP queries.
 * Returns an empty string on malformed input so invalid IDs never reach query endpoints.
 */
export function deobfuscateChampSelectPuuid(obfuscatedPuuid: string): string {
  const normalized = obfuscatedPuuid.trim().toLowerCase()
  if (!UUID_PATTERN.test(normalized)) return ''

  const sourceHex = normalized.replace(/-/g, '')
  let resultHex = ''

  for (let index = 0; index < CHAMP_SELECT_PUUID_MASK.length; index++) {
    const sourceByte = Number.parseInt(sourceHex.slice(index * 2, index * 2 + 2), 16)
    resultHex += (sourceByte ^ CHAMP_SELECT_PUUID_MASK[index]).toString(16).padStart(2, '0')
  }

  return [
    resultHex.slice(0, 8),
    resultHex.slice(8, 12),
    resultHex.slice(12, 16),
    resultHex.slice(16, 20),
    resultHex.slice(20),
  ].join('-')
}
