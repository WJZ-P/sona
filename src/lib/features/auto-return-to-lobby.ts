import { logger } from '@/index'
import { store } from '@/lib/store'
import { lcu, LcuEventUri } from '@/lib/lcu'
import type { LCUEventMessage, GameflowPhase } from '@/lib/lcu'
import { sleep } from '@/lib/utils'

// ==================== Auto-return to lobby after match ends ====================

let autoReturnUnsub: (() => void) | null = null

export function updateAutoReturnToLobby(enabled: boolean) {
  if (enabled && !autoReturnUnsub) {
    autoReturnUnsub = lcu.observe(LcuEventUri.GAMEFLOW_PHASE_CHANGE, async (event: LCUEventMessage) => {
      const phase = event.data as GameflowPhase

      if (phase === 'EndOfGame') {
        const mode = store.get('autoReturnMode')
        logger.info('[AutoReturn] Match ended, preparing auto-return flow...')

        // Delay a bit: right after End of Game the server may still be tallying honors
        await sleep(2000);

        try {
          // Always rebuild the lobby via playAgain
          await lcu.playAgain()
          logger.info('[AutoReturn] Lobby rebuilt via play-again (original team preserved) ✓')

          // Auto-queue mode: also call startMatchmaking (with retries, teammates may not be ready yet)
          if (mode === 'queue') {
            logger.info('[AutoReturn] Mode is auto-queue, starting matchmaking...')
            const MAX_RETRIES = 15
            for (let i = 1; i <= MAX_RETRIES; i++) {
              await sleep(1000)
              try {
                await lcu.startMatchmaking()
                logger.info('[AutoReturn] Auto-queuing... ✓ (attempt %d)', i)
                break
              } catch (err) {
                if (i < MAX_RETRIES) {
                  logger.info('[AutoReturn] Failed to start queue (teammates may not be ready), retrying in 1s... (%d/%d)', i, MAX_RETRIES)
                } else {
                  logger.error('[AutoReturn] Failed to start queue, reached max retries (%d):', MAX_RETRIES, err)
                }
              }
            }
          }
        } catch (err) {
          logger.error('[AutoReturn] Auto-return flow error:', err)
        }
      }
    })
    logger.info('Auto return to lobby enabled ✓')
  } else if (!enabled && autoReturnUnsub) {
    autoReturnUnsub()
    autoReturnUnsub = null
    logger.info('Auto return to lobby disabled')
  }
}
