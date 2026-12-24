import { logger } from '@/index'
import { store } from '@/lib/store'
import { lcu, LcuEventUri } from '@/lib/lcu'
import type { ChampSelectSession, GameflowPhase, LCUEventMessage } from '@/lib/lcu'
import type { ChampSelectAction } from '@/types/lcu'
import { sleep } from '@/lib/utils'
import { getChampionById, getQueue } from '@/lib/assets'
import { translate } from '@/i18n'

const AUTO_BAN_MAX_ATTEMPTS = 600
const AUTO_BAN_POLL_INTERVAL_MS = 500
const AUTO_BAN_CONFIRM_DELAYS = [80, 180]
const AUTO_BAN_WAIT_LOG_INTERVAL = 20

async function notifyAutoBanSuccess(championId: number) {
  const champInfo = getChampionById(championId)
  const champName = champInfo?.name || `Champion #${championId}`
  const msg = translate('champSelect.autoBan.message', { championName: champName })

  try {
    await lcu.sendChampSelectMessage(msg, 'celebration')
  } catch {
    // Silently ignore when the chat room isn't ready yet.
  }
}

function getConfiguredChampionIds(): number[] {
  return [...new Set(store.get('autoBanChampionIds').filter((id) => id > 0))]
}

async function getOptionalIdSet(loader: () => Promise<number[]>): Promise<Set<number> | null> {
  try {
    return new Set(await loader())
  } catch {
    return null
  }
}

function collectUnavailableBanIds(session: ChampSelectSession): Set<number> {
  const unavailable = new Set<number>()

  session.actions.flat(2).forEach((action) => {
    if (action.type === 'ban' && action.completed && action.championId > 0) {
      unavailable.add(action.championId)
    }
  })

  ;[...session.bans.myTeamBans, ...session.bans.theirTeamBans].forEach((id) => {
    if (id > 0) unavailable.add(id)
  })

  session.myTeam.forEach((player) => {
    if (player.cellId !== session.localPlayerCellId && player.championPickIntent > 0) {
      unavailable.add(player.championPickIntent)
    }
  })

  return unavailable
}

/** Reason the previous target resolution failed; only log it when it changes to avoid polluting logs on every poll. */
let lastUnresolvedReason = ''

/**
 * Pick the first bannable champion in the configured order.
 *
 * The rules match League Akari's getExpectedBans: only look at the server's bannable list
 * (bannable-champion-ids) and the facts in the session (already banned, pre-picked by a teammate).
 * We no longer use disabled-champion-ids: the client uses it to gray out champion slots, so it
 * changes with local selection state, and at the start of the ban phase it also includes
 * bannable champions, forcing the player to click a champion to refresh the state before a ban
 * can happen.
 */
async function resolveTargetChampionId(session: ChampSelectSession, banAction: ChampSelectAction): Promise<number | null> {
  const championIds = getConfiguredChampionIds()
  if (championIds.length === 0) return null

  const rawBannableIds = await getOptionalIdSet(() => lcu.getBannableChampionIds())
  // This endpoint occasionally returns an empty array briefly at the start of the ban phase;
  // an empty set shouldn't make us treat every candidate as unbannable. The action API still
  // does the final validation on submit.
  const bannableIds = rawBannableIds && rawBannableIds.size > 0 ? rawBannableIds : null
  const unavailableIds = collectUnavailableBanIds(session)

  const reasons: string[] = []
  const target = championIds.find((id) => {
    // The champion currently hovered by our own ban action shouldn't stop us from banning it.
    if (id === banAction.championId && !unavailableIds.has(id)) return true
    if (unavailableIds.has(id)) {
      reasons.push(`${id}:already banned or pre-picked by a teammate`)
      return false
    }
    if (bannableIds && !bannableIds.has(id)) {
      reasons.push(`${id}:not in the bannable list (${bannableIds.size} total)`)
      return false
    }
    return true
  }) ?? null

  const reason = target ? '' : reasons.join(', ') || 'no candidate champions'
  if (reason && reason !== lastUnresolvedReason) {
    // Build it straight into the string: the client log file only records the format string, not %s arguments.
    logger.warn(`[AutoBan] No bannable target available: ${reason}`)
  }
  lastUnresolvedReason = reason
  return target
}

/**
 * Determine whether it is the local ban action's turn
 *
 * The rules match the client's rcp-fe-lol-champ-select sessionActions: in the BAN_PICK phase,
 * the first action set in session.actions that still has incomplete actions is the current
 * action group. The client itself doesn't read isInProgress at all, so this field isn't
 * guaranteed to be true when the UI already shows this ban; we can't rely on it alone, or we'd
 * only start banning after the player clicks a champion and creates a new action state.
 */
function isLocalBanTurn(session: ChampSelectSession, action: ChampSelectAction): boolean {
  // Queues like Ranked have a "pick intent" (PLANNING) phase before bans: the server's current
  // action group is already the ban group at this point, but submitting a ban gets rejected
  // (UPDATE_ACTION_FAILURE). Custom draft has no such phase, so previously only Normal/Ranked
  // had this problem.
  if (session.timer.phase === 'PLANNING') return false
  if (action.isInProgress) return true
  if (session.timer.phase !== 'BAN_PICK') return false

  const currentActionSet = session.actions
    .map((actionSet) => actionSet.flat())
    .find((actionSet) => actionSet.some((item) => !item.completed))
  return currentActionSet?.some((item) => item.id === action.id) ?? false
}

function findActionById(session: ChampSelectSession, actionId: number): ChampSelectAction | undefined {
  return session.actions.flat(2).find((action) => action.id === actionId)
}

async function confirmBanCompleted(actionId: number, championId: number): Promise<boolean | null> {
  let readSucceeded = false

  for (const delay of AUTO_BAN_CONFIRM_DELAYS) {
    await sleep(delay)
    try {
      const session = await lcu.getChampSelectSession()
      readSucceeded = true
      const action = findActionById(session, actionId)
      const appearsInBanList = session.bans.myTeamBans.includes(championId)
        || session.bans.theirTeamBans.includes(championId)
      if (appearsInBanList || (action?.completed && action.championId === championId)) return true
    } catch {
      // The session just ended or the client briefly switched; keep the API success result and don't treat a read-back failure as a ban failure.
    }
  }

  return readSucceeded ? false : null
}

async function submitBanAction(action: ChampSelectAction, championId: number): Promise<boolean> {
  const actionUrl = `/lol-champ-select/v1/session/actions/${action.id}`

  try {
    const patchRes = await fetch(actionUrl, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        championId,
        completed: true,
        type: 'ban',
      }),
    })

    if (patchRes.ok) {
      const confirmed = await confirmBanCompleted(action.id, championId)
      if (confirmed !== false) return true
      logger.warn('[AutoBan] Single-step PATCH returned success but the session did not confirm completion, falling back to two-step')
    } else {
      logger.warn('[AutoBan] Single-step PATCH failed (status=%d), falling back to two-step', patchRes.status)
    }
  } catch (error) {
    logger.warn('[AutoBan] Single-step PATCH request threw, falling back to two-step:', error)
  }

  try {
    await lcu.lockChampion(championId, action.id)
    const confirmed = await confirmBanCompleted(action.id, championId)
    if (confirmed === false) {
      logger.warn('[AutoBan] Two-step commit completed, but the session still did not confirm the ban result')
      return false
    }
    return true
  } catch (error) {
    logger.warn('[AutoBan] Two-step commit failed:', error)
    return false
  }
}

let autoBanRunToken = 0
let autoBanRunPromise: Promise<void> | null = null
/** Games already handled (ban complete / mode needs no ban), so we don't restart a detection round on every champ select event. */
let settledGameId = 0

function markSettled(session: ChampSelectSession) {
  if (session.gameId > 0) settledGameId = session.gameId
}

async function tryAutoBanChampion(runToken: number, reason: string) {
  if (getConfiguredChampionIds().length === 0) {
    logger.warn('[AutoBan] No target champion queue configured')
    return
  }

  logger.info('[AutoBan] Watching ban actions this game: %s', reason)
  lastUnresolvedReason = ''

  // Champ select events wake us up promptly; polling covers lost WS updates.
  for (let attempt = 0; attempt < AUTO_BAN_MAX_ATTEMPTS; attempt++) {
    if (runToken !== autoBanRunToken || !store.get('autoBanChampion')) return

    try {
      const session = await lcu.getChampSelectSession()
      const allActions = session.actions.flat(2)
      if (allActions.length === 0) {
        await sleep(AUTO_BAN_POLL_INTERVAL_MS)
        continue
      }

      const myBanActions = allActions.filter(
        (action) => action.actorCellId === session.localPlayerCellId && action.type === 'ban',
      )
      const myBanAction = myBanActions.find((action) => !action.completed)

      if (!myBanAction) {
        if (myBanActions.some((action) => action.completed)) {
          logger.info('[AutoBan] Ban action already completed this game, nothing to process')
          markSettled(session)
          return
        }

        const queue = getQueue(session.queueId)
        if (queue?.gameTypeConfig.maxAllowableBans === 0 || session.benchEnabled) {
          logger.info('[AutoBan] Current mode does not allow bans, skipping')
          markSettled(session)
          return
        }

        if (session.timer.phase === 'FINALIZATION' || session.timer.phase === 'GAME_STARTING') {
          logger.info('[AutoBan] Champ select already at %s and no local ban action found, stopping wait', session.timer.phase)
          markSettled(session)
          return
        }

        // Right after entering champ select, the first session updates may only contain pick/reveal
        // actions; ban actions are added later. We can't stop early here, or we'd have to rely on
        // the player clicking a champion to trigger the next update.
        if (attempt === 0 || attempt % AUTO_BAN_WAIT_LOG_INTERVAL === 0) {
          logger.debug(
            '[AutoBan] Waiting for local ban action: attempt=%d phase=%s actions=%d numBans=%d',
            attempt + 1,
            session.timer.phase,
            allActions.length,
            session.bans.numBans,
          )
        }
        await sleep(AUTO_BAN_POLL_INTERVAL_MS)
        continue
      }

      if (!isLocalBanTurn(session, myBanAction)) {
        await sleep(AUTO_BAN_POLL_INTERVAL_MS)
        continue
      }

      const championId = await resolveTargetChampionId(session, myBanAction)
      if (!championId) {
        // The bannable list may also not be initialized yet at phase transitions; keep polling. The reason was already logged in resolveTargetChampionId.
        await sleep(AUTO_BAN_POLL_INTERVAL_MS)
        continue
      }

      logger.info(
        `[AutoBan] Ban turn started, target champion ID: ${championId} (actionId: ${myBanAction.id}, isInProgress: ${myBanAction.isInProgress}, phase: ${session.timer.phase})`,
      )

      if (await submitBanAction(myBanAction, championId)) {
        logger.info('[AutoBan] Auto ban succeeded ✓')
        void notifyAutoBanSuccess(championId)
        markSettled(session)
        return
      } else {
        logger.warn('[AutoBan] Submission did not complete this time, waiting for the next session update to retry')
      }

      await sleep(AUTO_BAN_POLL_INTERVAL_MS)
    } catch (error) {
      const phase = await lcu.getGameflowPhase().catch(() => null)
      if (phase !== 'ChampSelect') {
        logger.info('[AutoBan] Left champion select, stopping auto ban for this game')
        return
      }
      if (attempt === 0 || attempt % 10 === 0) {
        logger.warn('[AutoBan] Failed to read session, retrying:', error)
      }
      await sleep(AUTO_BAN_POLL_INTERVAL_MS)
    }
  }

  logger.warn('[AutoBan] Wait timed out (5 minutes), auto ban failed')
}

let autoBanChampionUnsub: (() => void) | null = null
let autoBanSessionUnsub: (() => void) | null = null

function stopAutoBanRun() {
  autoBanRunToken++
  autoBanRunPromise = null
}

function startAutoBanRun(reason: string, gameId = 0) {
  if (!store.get('autoBanChampion') || autoBanRunPromise) return
  if (gameId > 0 && gameId === settledGameId) return

  const runToken = ++autoBanRunToken
  const task = tryAutoBanChampion(runToken, reason)
  autoBanRunPromise = task
  void task.finally(() => {
    if (autoBanRunPromise === task) autoBanRunPromise = null
  })
}

function probeCurrentAutoBanPhase(reason: string) {
  void lcu.getGameflowPhase()
    .then((phase) => {
      if (phase === 'ChampSelect') startAutoBanRun(reason)
    })
    .catch((error) => logger.debug('[AutoBan] Current phase probe not ready yet:', error))
}

export function updateAutoBanChampion(enabled: boolean) {
  if (enabled && !autoBanChampionUnsub) {
    autoBanChampionUnsub = lcu.observe(LcuEventUri.GAMEFLOW_PHASE_CHANGE, (event: LCUEventMessage) => {
      const phase = event.data as GameflowPhase
      if (phase === 'ChampSelect') {
        startAutoBanRun('gameflow-phase')
      } else {
        settledGameId = 0
        stopAutoBanRun()
      }
    })
    autoBanSessionUnsub = lcu.observe(LcuEventUri.CHAMP_SELECT, (event: LCUEventMessage) => {
      if (event.eventType === 'Delete') {
        stopAutoBanRun()
        return
      }
      startAutoBanRun('champ-select-session', (event.data as ChampSelectSession | null)?.gameId ?? 0)
    })
    probeCurrentAutoBanPhase('enable-probe')
    logger.info('Auto ban champion enabled ✓')
  } else if (!enabled && autoBanChampionUnsub) {
    autoBanChampionUnsub()
    autoBanChampionUnsub = null
    autoBanSessionUnsub?.()
    autoBanSessionUnsub = null
    stopAutoBanRun()
    logger.info('Auto ban champion disabled')
  } else if (enabled) {
    probeCurrentAutoBanPhase('config-refresh')
  }
}
