import { logger } from '@/index'
import { lcu, LcuEventUri } from '@/lib/lcu'
import type { LCUEventMessage, GameflowPhase } from '@/lib/lcu'

// ==================== Auto honor after game ====================

const HONOR_CATEGORIES = ['HEART', 'COOL', 'SHOTCALLER'] as const

/** Ballot API response type */
interface HonorBallot {
  gameId: number
  eligibleAllies: Array<{
    botPlayer: boolean
    championId: number
    championName: string
    puuid: string
    summonerId: number
    role: string
  }>
  eligibleOpponents: Array<{
    botPlayer: boolean
    championId: number
    championName: string
    puuid: string
    summonerId: number
    role: string
  }>
  honoredPlayers: unknown[]
  votePool: {
    fromGamePlayed: number
    fromHighHonor: number
    fromRecentHonors: number
    fromRollover: number
    votes: number
  }
}

async function autoHonorTeammate() {
  try {
    const ballotRes = await fetch('/lol-honor-v2/v1/ballot')
    if (!ballotRes.ok) {
      logger.info('[AutoHonor] no match awaiting honor')
      return
    }

    const ballot = await ballotRes.json() as HonorBallot
    const allies = [...(ballot.eligibleAllies || [])]
    const opponents = [...(ballot.eligibleOpponents || [])]

    if (allies.length === 0 && opponents.length === 0) {
      logger.info('[AutoHonor] no players available to honor')
      return
    }

    const votes = ballot.votePool?.votes ?? 1
    logger.info('[AutoHonor] available votes: %d, allies: %d, opponents: %d', votes, allies.length, opponents.length)

    // Shuffle allies; at most 1 vote per player
    for (let i = allies.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1))
      ;[allies[i], allies[j]] = [allies[j], allies[i]]
    }
    // Shuffle opponents
    for (let i = opponents.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1))
      ;[opponents[i], opponents[j]] = [opponents[j], opponents[i]]
    }

    // Honor allies first, then opponents with any remaining votes
    const targets = [...allies, ...opponents].slice(0, votes)

    for (let i = 0; i < targets.length; i++) {
      const target = targets[i]
      const category = HONOR_CATEGORIES[Math.floor(Math.random() * HONOR_CATEGORIES.length)]
      const isAlly = i < allies.length

      const honorRes = await fetch('/lol-honor-v2/v1/honor-player', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          puuid: target.puuid,
          summonerId: target.summonerId,
          gameId: ballot.gameId,
          honorCategory: category,
        }),
      })

      if (honorRes.ok) {
        logger.info('[AutoHonor] vote #%d ✓ -> [%s] given to %s%s', i + 1, category, target.championName, isAlly ? '' : ' (opponent)')
      } else {
        logger.error('[AutoHonor] vote #%d failed:', i + 1, honorRes.status, await honorRes.text())
      }
    }

    logger.info('[AutoHonor] auto honor complete, %d vote(s) cast', targets.length)
  } catch (err) {
    logger.error('[AutoHonor] auto honor error:', err)
  }
}

let autoHonorUnsub: (() => void) | null = null

export function updateAutoHonor(enabled: boolean) {
  if (enabled && !autoHonorUnsub) {
    autoHonorUnsub = lcu.observe(LcuEventUri.GAMEFLOW_PHASE_CHANGE, (event: LCUEventMessage) => {
      const phase = event.data as GameflowPhase
      if (phase === 'PreEndOfGame') {
        autoHonorTeammate()
      }
    })
    logger.info('Auto honor enabled ✓')
  } else if (!enabled && autoHonorUnsub) {
    autoHonorUnsub()
    autoHonorUnsub = null
    logger.info('Auto honor disabled')
  }
}
