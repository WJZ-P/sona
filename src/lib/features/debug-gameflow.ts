import { logger } from '@/index'
import { lcu, LcuEventUri } from '@/lib/lcu'
import type { LCUEventMessage, GameflowPhase } from '@/lib/lcu'

// ==================== Debug: Gameflow phase logging ====================

let debugGameflowUnsub: (() => void) | null = null

const PHASE_LABELS: Partial<Record<GameflowPhase, string>> = {
  ReadyCheck: 'Ready Check',
  ChampSelect: 'Champion Select',
  GameStart: 'Game Start',
  InProgress: 'In Progress',
  Reconnect: 'Reconnect',
  WaitingForStats: 'Waiting for Stats',
  PreEndOfGame: 'Pre-End of Game',
  EndOfGame: 'End of Game',
}

export function updateDebugGameflow(enabled: boolean) {
  if (enabled && !debugGameflowUnsub) {
    debugGameflowUnsub = lcu.observe(LcuEventUri.GAMEFLOW_PHASE_CHANGE, (event: LCUEventMessage) => {
      const phase = event.data as GameflowPhase
      const label = PHASE_LABELS[phase]

      logger.info('Gameflow phase → %s%s', phase, label ? ` (${label})` : '')

      if (!label) return

      lcu.getGameflowSession()
        .then((session) => {
          logger.info('=== %s ===', label)
          logger.info('Game mode: %s | Queue: %s (ID: %d)', session.gameData.queue.gameMode, session.gameData.queue.name, session.gameData.queue.id)
          logger.info('Game ID: %d | Custom: %s', session.gameData.gameId, session.gameData.isCustomGame)
          logger.info('Map: %s (ID: %d)', session.map.name, session.map.id)
          logger.info('Our team:', session.gameData.teamOne)
          logger.info('Enemy team:', session.gameData.teamTwo)
          if (phase === 'InProgress') {
            logger.info('Game client: running=%s, server=%s:%d', session.gameClient.running, session.gameClient.serverIp, session.gameClient.serverPort)
          }
          logger.info('Full session: %o', session)

          // Champion select phase: fetch the champ select session and print teammate info
          if (phase === 'ChampSelect') {
            lcu.getChampSelectSession()
              .then((champSelect) => {
                logger.info('--- Champion select details ---')
                logger.info('Local player cellId: %d', champSelect.localPlayerCellId)
                champSelect.myTeam.forEach((p, i) => {
                  logger.info('Ally #%d → summonerId: %d, championId: %d, cellId: %d, position: %s', i + 1, p.summonerId, p.championId, p.cellId, p.assignedPosition || 'none')
                })
                champSelect.theirTeam.forEach((p, i) => {
                  logger.info('Enemy #%d → summonerId: %d, championId: %d, cellId: %d, position: %s', i + 1, p.summonerId, p.championId, p.cellId, p.assignedPosition || 'none')
                })
                logger.info('Full champSelect: %o', champSelect)
              })
              .catch((err) => logger.error('Failed to fetch champion select details:', err))
          }
        })
        .catch((err) => logger.error('Failed to fetch %s game info:', label, err))
    })
    logger.info('Debug gameflow logging enabled ✓')
  } else if (!enabled && debugGameflowUnsub) {
    debugGameflowUnsub()
    debugGameflowUnsub = null
    logger.info('Debug gameflow logging disabled')
  }
}
