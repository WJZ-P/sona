import { logger } from '@/index'
import { store } from '@/lib/store'

// ==================== Rank disguise ====================

export async function applyRankDisguise() {
  const queue = store.get('rankQueue')
  const tier = store.get('rankTier')
  const division = store.get('rankDivision')

  try {
    const res = await fetch('/lol-chat/v1/me')
    if (!res.ok) { logger.error('[RankDisguise] Failed to fetch chat state'); return }
    const me = await res.json()
    me.lol.rankedLeagueTier = tier
    me.lol.rankedLeagueDivision = division
    me.lol.rankedLeagueQueue = queue
    const putRes = await fetch('/lol-chat/v1/me', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(me),
    })
    if (putRes.ok) {
      logger.info('[RankDisguise] Rank disguise applied ✓ %s %s %s', queue, tier, division)
    } else {
      logger.error('[RankDisguise] Failed to apply:', await putRes.text())
    }
  } catch (err) {
    logger.error('[RankDisguise] Failed to apply:', err)
  }
}

async function removeRankDisguise() {
  try {
    const res = await fetch('/lol-chat/v1/me')
    if (!res.ok) return
    const me = await res.json()
    me.lol.rankedLeagueTier = ''
    me.lol.rankedLeagueDivision = ''
    me.lol.rankedLeagueQueue = ''
    const putRes = await fetch('/lol-chat/v1/me', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(me),
    })
    if (putRes.ok) logger.info('[RankDisguise] Restored real rank ✓')
  } catch (err) {
    logger.error('[RankDisguise] Failed to restore:', err)
  }
}

export function updateRankDisguise(enabled: boolean) {
  if (enabled) {
    applyRankDisguise()
  } else {
    removeRankDisguise()
  }
}
