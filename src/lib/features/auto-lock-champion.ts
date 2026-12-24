import { logger } from '@/index'
import { store } from '@/lib/store'
import { lcu, LcuEventUri } from '@/lib/lcu'
import type { LCUEventMessage, GameflowPhase, ChampSelectSession } from '@/lib/lcu'
import { sleep } from '@/lib/utils'
import { getChampionById, getQueue } from '@/lib/assets'
import { translate } from '@/i18n'

// ==================== Auto-lock champion ====================

/**
 * Send a celebration message to chat after a successful instant lock / preselect
 */
async function notifyAutoLockSuccess(championId: number, isLock: boolean) {
  const champInfo = getChampionById(championId)
  const champName = champInfo?.name || `Champion #${championId}`
  const action = isLock ? translate('champSelect.autoLock.lock') : translate('champSelect.autoLock.preselect')
  const msg = translate('champSelect.autoLock.message', { action, championName: champName })
  try {
    await lcu.sendChampSelectMessage(msg, 'celebration')
  } catch {
    // Silently ignore when the chat room is not ready yet
  }
}

function getConfiguredChampionIds(): number[] {
  return [...new Set(store.get('autoLockChampionIds').filter((id) => id > 0))]
}

function isRankedQueue(queueId: number): boolean {
  return getQueue(queueId)?.isRanked === true || queueId === 420 || queueId === 440
}

function normalizePosition(position: string | null | undefined): string {
  switch (position?.trim().toLowerCase()) {
    case 'middle': return 'mid'
    case 'bottom': return 'bot'
    case 'adc': return 'bot'
    case 'support': return 'utility'
    default: return position?.trim().toLowerCase() ?? ''
  }
}

function parseSelectedRoleAssignmentReason(selectedRole: string | null | undefined): string {
  const segments = selectedRole?.split('.') ?? []
  return segments.length === 4 ? segments[1].toUpperCase() : ''
}

async function getRankedAutofillReason(session: ChampSelectSession): Promise<string | null> {
  if (!isRankedQueue(session.queueId)) return null

  const localPlayer = session.myTeam.find((player) => player.cellId === session.localPlayerCellId)
  if (localPlayer?.isAutofilled === true) return 'champ-select:isAutofilled'

  // Some client versions do not populate myTeam.isAutofilled. The gameflow selectedRole format is
  // CURRENT.ASSIGNMENT_REASON.PRIMARY.SECONDARY, so AUTOFILL can be detected directly.
  const gameflow = await lcu.getGameflowSession().catch(() => null)
  if (gameflow) {
    const localPuuid = localPlayer?.puuid || (await lcu.getSummonerInfo().catch(() => null))?.puuid || ''
    const gameflowPlayer = [...(gameflow.gameData?.teamOne ?? []), ...(gameflow.gameData?.teamTwo ?? [])]
      .find((player) => player.puuid === localPuuid || player.summonerId === localPlayer?.summonerId)
    const assignmentReason = parseSelectedRoleAssignmentReason(gameflowPlayer?.selectedRole)
    if (assignmentReason === 'AUTOFILL') return 'gameflow:selectedRole'
  }

  // Final fallback: compare the assigned ranked position with the two queue preferences.
  // Only treat it as autofill when both preferences are concrete roles and the assigned position matches neither, avoiding false autofill stops when data is missing.
  const lobby = await lcu.getLobby().catch(() => null)
  const assignedPosition = normalizePosition(localPlayer?.assignedPosition)
  const primary = normalizePosition(lobby?.localMember.firstPositionPreference)
  const secondary = normalizePosition(lobby?.localMember.secondPositionPreference)
  if (
    assignedPosition
    && primary
    && secondary
    && primary !== 'fill'
    && secondary !== 'fill'
    && assignedPosition !== primary
    && assignedPosition !== secondary
  ) {
    return `position-mismatch:${primary}/${secondary}->${assignedPosition}`
  }

  return null
}

async function getOptionalIdSet(loader: () => Promise<number[]>): Promise<Set<number> | null> {
  try {
    return new Set(await loader())
  } catch {
    return null
  }
}

function collectUnavailablePickIds(session: ChampSelectSession, actionChampionId: number): Set<number> {
  const unavailable = new Set<number>()

  session.actions.flat(2).forEach((action) => {
    if (action.type === 'ban' && action.completed && action.championId > 0) {
      unavailable.add(action.championId)
    }
  })

  ;[...session.bans.myTeamBans, ...session.bans.theirTeamBans].forEach((id) => {
    if (id > 0) unavailable.add(id)
  })

  if (!session.allowDuplicatePicks) {
    ;[...session.myTeam, ...session.theirTeam].forEach((player) => {
      if (player.championId > 0 && player.championId !== actionChampionId) {
        unavailable.add(player.championId)
      }
    })
  }

  session.myTeam.forEach((player) => {
    if (player.cellId !== session.localPlayerCellId && player.championPickIntent > 0) {
      unavailable.add(player.championPickIntent)
    }
  })

  return unavailable
}

async function resolveTargetChampionId(session: ChampSelectSession, actionChampionId = 0): Promise<number | null> {
  const championIds = getConfiguredChampionIds()
  if (championIds.length === 0) return null

  const [pickableIds, disabledIds] = await Promise.all([
    getOptionalIdSet(() => lcu.getPickableChampionIds()),
    getOptionalIdSet(() => lcu.getDisabledChampionIds()),
  ])
  const unavailableIds = collectUnavailablePickIds(session, actionChampionId)

  return championIds.find((id) => {
    if (unavailableIds.has(id)) return false
    if (disabledIds?.has(id)) return false
    if (pickableIds && !pickableIds.has(id)) return false
    return true
  }) ?? null
}

/**
 * Watch champion select action changes and instant-lock when our pick action is isInProgress.
 * Only applies to modes with pick actions (Ranked/Normal, etc.); modes without picks such as ARAM are unaffected.
 */
async function tryAutoLockChampion() {
  if (getConfiguredChampionIds().length === 0) {
    logger.warn('[AutoLock] No target champion queue configured')
    return
  }

  let lastPreselectedChampionId = 0
  let autofillCheckCompleted = false

  // Ranked pick/ban can last up to 5 minutes; 300 × 1s polls is enough to cover it
  for (let attempt = 0; attempt < 300; attempt++) {
    try {
      const session = await lcu.getChampSelectSession()

      // When autofilled in Ranked, the assigned role is not one of the player's preferences, so preselecting
      // or instant-locking could lock a champion unsuited to that role. LCU marks isAutofilled directly on the local player entry.
      if (!autofillCheckCompleted) {
        const localPlayer = session.myTeam.find((player) => player.cellId === session.localPlayerCellId)
        // Ranked role info may arrive slightly after the first session snapshot; wait for it and check only once,
        // avoiding repeated gameflow / lobby requests across the rest of pick/ban polling.
        if (session.queueId <= 0 || (isRankedQueue(session.queueId) && !localPlayer?.assignedPosition)) {
          await sleep(250)
          continue
        }

        const autofillReason = await getRankedAutofillReason(session)
        if (autofillReason) {
          logger.info(
            '[AutoLock] Autofill detected for this match (assignedPosition=%s, reason=%s), skipping preselect and instant lock',
            localPlayer?.assignedPosition || 'unknown',
            autofillReason,
          )
          return
        }
        autofillCheckCompleted = true
      }

      const allActions = session.actions.flat(2)
      if (allActions.length === 0) {
        await sleep(1000)
        continue
      }

      const myPickAction = allActions.find(
        (a) => a.actorCellId === session.localPlayerCellId && a.type === 'pick' && !a.completed
      )

      if (!myPickAction) {
        if (allActions.every((a) => a.type !== 'pick' || a.actorCellId !== session.localPlayerCellId)) {
          logger.info('[AutoLock] Current mode needs no champion pick (ARAM, etc.), skipping')
          return
        }
        await sleep(1000)
        continue
      }

      if (session.timer.phase === 'PLANNING') {
        const championId = await resolveTargetChampionId(session, myPickAction.championId)
        if (!championId) {
          await sleep(1000)
          continue
        }

        const localPlayer = session.myTeam.find((player) => player.cellId === session.localPlayerCellId)
        const alreadyPreselected = localPlayer?.championPickIntent === championId || myPickAction.championId === championId

        if (lastPreselectedChampionId !== championId && !alreadyPreselected) {
          const actionUrl = `/lol-champ-select/v1/session/actions/${myPickAction.id}`
          const patchRes = await fetch(actionUrl, {
            method: 'PATCH',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ championId }),
          })

          if (patchRes.ok) {
            lastPreselectedChampionId = championId
            logger.info('[AutoLock] Showed champion during planning phase, ID: %d (actionId: %d)', championId, myPickAction.id)
          } else {
            logger.warn('[AutoLock] Failed to show champion during planning phase (status=%d)', patchRes.status)
          }
        }

        await sleep(1000)
        continue
      }

      if (myPickAction.isInProgress) {
        const championId = await resolveTargetChampionId(session, myPickAction.championId)
        if (!championId) {
          logger.warn('[AutoLock] No currently pickable champion in the target champion queue')
          return
        }

        const instant = store.get('autoLockInstant')
        const actionUrl = `/lol-champ-select/v1/session/actions/${myPickAction.id}`

        if (instant) {
          logger.info('[AutoLock] It is our pick turn! Instant-locking champion ID: %d (actionId: %d)', championId, myPickAction.id)

          // Approach: PATCH with completed:true selects and locks in one step
          const patchRes = await fetch(actionUrl, {
            method: 'PATCH',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              actorCellId: session.localPlayerCellId,
              championId,
              completed: true,
              id: myPickAction.id,
              isAllyAction: true,
              type: 'pick',
            }),
          })

          if (patchRes.ok) {
            logger.info('[AutoLock] Instant lock succeeded (PATCH completed:true) ✓')
            notifyAutoLockSuccess(championId, true)
          } else {
            // Fallback: PATCH the pick first, then POST /select to lock
            logger.warn('[AutoLock] PATCH approach failed, trying fallback /select')
            await fetch(actionUrl, {
              method: 'PATCH',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ championId }),
            })
            await sleep(200)
            const selectRes = await fetch(`${actionUrl}/select`, { method: 'POST' })
            if (selectRes.ok) {
              logger.info('[AutoLock] Instant lock succeeded (/select fallback) ✓')
              notifyAutoLockSuccess(championId, true)
            } else {
              logger.error('[AutoLock] Instant lock failed; champion may have been taken or banned')
            }
          }
        } else {
          logger.info('[AutoLock] Our pick turn: preselecting champion ID: %d (no lock)', championId)
          await fetch(actionUrl, {
            method: 'PATCH',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ championId }),
          })
          logger.info('[AutoLock] Preselect succeeded ✓')
          notifyAutoLockSuccess(championId, false)
        }

        return
      }

      await sleep(1000)
    } catch {
      // Someone dodged during polling (getChampSelectSession returns 404); stop immediately
      logger.error('[AutoLock] Polling interrupted (someone may have dodged the lobby)')
      return
    }
  }

  logger.warn('[AutoLock] Timed out after 5 minutes, did not instant lock')
}

let autoLockChampionUnsub: (() => void) | null = null

export function updateAutoLockChampion(enabled: boolean) {
  if (enabled && !autoLockChampionUnsub) {
    autoLockChampionUnsub = lcu.observe(LcuEventUri.GAMEFLOW_PHASE_CHANGE, (event: LCUEventMessage) => {
      const phase = event.data as GameflowPhase
      if (phase === 'ChampSelect') {
        tryAutoLockChampion()
      }
    })
    logger.info('Auto lock champion enabled ✓')
  } else if (!enabled && autoLockChampionUnsub) {
    autoLockChampionUnsub()
    autoLockChampionUnsub = null
    logger.info('Auto lock champion disabled')
  }
}
