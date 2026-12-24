import { useCallback, useEffect, useMemo, useState } from 'react'
import { SonaButton } from '@/components/ui/SonaButton'
import { lcu, type RewardsGrant } from '@/lib/lcu'
import { useI18n } from '@/i18n'
import { logger } from '@/index'
import '@/styles/SettingsPage.css'
import '@/styles/RewardsPage.css'

const TARGET_STATUS = 'PENDING_SELECTION'

/** Maximum number of selectable rewards in a reward group; defaults to 1 */
function maxSelections(grant: RewardsGrant): number {
  return grant.rewardGroup.selectionStrategyConfig?.maxSelectionsAllowed ?? 1
}

/** Minimum number of rewards that must be selected in a reward group; defaults to 1 */
function minSelections(grant: RewardsGrant): number {
  return grant.rewardGroup.selectionStrategyConfig?.minSelectionsAllowed ?? 1
}

export function RewardsPage() {
  const { t } = useI18n()

  const [grants, setGrants] = useState<RewardsGrant[]>([])
  const [loading, setLoading] = useState(false)
  // Whether we're submitting "Claim Selected" or "Claim Everything"; null means idle
  const [claiming, setClaiming] = useState<'selected' | 'all' | null>(null)
  const busy = claiming !== null
  const [status, setStatus] = useState('')
  // grantId -> list of selected rewardIds
  const [selections, setSelections] = useState<Record<string, string[]>>({})

  const load = useCallback(async () => {
    setLoading(true)
    setStatus('')
    try {
      const data = await lcu.getRewardGrants(TARGET_STATUS)
      const pending = (data ?? []).filter((g) => g.info.status === TARGET_STATUS)
      setGrants(pending)
      // Clean up selections for grants that no longer exist
      setSelections((prev) => {
        const next: Record<string, string[]> = {}
        for (const g of pending) {
          if (prev[g.info.id]) next[g.info.id] = prev[g.info.id]
        }
        return next
      })
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error)
      logger.warn('[RewardsPage] Failed to load rewards: %s', reason)
      setStatus(t('rewards.loadFailed', { error: reason }))
    } finally {
      setLoading(false)
    }
  }, [t])

  useEffect(() => {
    load()
  }, [load])

  // Listen to WS events to refresh the claimable list in real time
  useEffect(() => {
    const unsub = lcu.observe('/lol-rewards/v1/grants', (event) => {
      const data = event.data as RewardsGrant[] | null
      if (!Array.isArray(data)) return
      const pending = data.filter((g) => g?.info?.status === TARGET_STATUS)
      setGrants(pending)
      // Same as load(): clean up selections for grants that no longer exist so the "Selected (N)" count doesn't get inflated
      setSelections((prev) => {
        const next: Record<string, string[]> = {}
        for (const g of pending) {
          if (prev[g.info.id]) next[g.info.id] = prev[g.info.id]
        }
        return next
      })
    })
    return unsub
  }, [])

  const toggle = useCallback((grant: RewardsGrant, rewardId: string) => {
    const max = maxSelections(grant)
    setSelections((prev) => {
      const cur = prev[grant.info.id] ?? []
      let next: string[]
      if (cur.includes(rewardId)) {
        next = cur.filter((id) => id !== rewardId)
      } else if (max <= 1) {
        next = [rewardId]
      } else if (cur.length < max) {
        next = [...cur, rewardId]
      } else {
        // At the limit: evict the earliest pick so selecting feels smoother
        next = [...cur.slice(1), rewardId]
      }
      return { ...prev, [grant.info.id]: next }
    })
  }, [])

  // Flatten: lay out all unclaimed rewards in sequence
  const items = useMemo(
    () => grants.flatMap((grant) => grant.rewardGroup.rewards.map((reward) => ({ grant, reward }))),
    [grants],
  )

  const totalSelected = useMemo(
    () => Object.values(selections).reduce((sum, ids) => sum + ids.length, 0),
    [selections],
  )

  // Grants that satisfy their own min/max constraints and can be submitted
  const claimableGrants = useMemo(
    () =>
      grants.filter((grant) => {
        const count = (selections[grant.info.id] ?? []).length
        return count > 0 && count >= minSelections(grant) && count <= maxSelections(grant)
      }),
    [grants, selections],
  )

  /**
   * Hint for grants that have selections but don't satisfy the min/max constraints
   *
   * The page flattens all grants' rewards together, so you can't tell which rewards belong to the same group or how many each group requires;
   * if we only disabled the button, users who selected just 1 while the group requires more would have no idea why.
   */
  const describeIncompleteGrants = useCallback((): string => {
    return grants
      .filter((grant) => {
        const count = (selections[grant.info.id] ?? []).length
        return count > 0 && !(count >= minSelections(grant) && count <= maxSelections(grant))
      })
      .map((grant) => {
        const ids = selections[grant.info.id] ?? []
        const min = minSelections(grant)
        const max = maxSelections(grant)
        const name = grant.rewardGroup.localizations?.title
          || grant.rewardGroup.rewards.find((reward) => ids.includes(reward.id))?.localizations?.title
          || t('rewards.untitled')
        const need = min >= max
          ? t('rewards.selectHintExact', { count: min })
          : t('rewards.selectHintRange', { min, max })
        return `"${name}" ${need} (${t('rewards.selectedCount', { count: ids.length, max })})`
      })
      .join('\n')
  }, [grants, selections, t])

  /** Submit a set of grant selections in order; abort on the first failure */
  const submitPicks = useCallback(async (picks: Array<{ grant: RewardsGrant; ids: string[] }>) => {
    const claimedNames: string[] = []
    const claimedIds: string[] = []
    let failure = ''

    for (const { grant, ids } of picks) {
      try {
        await lcu.selectGrantReward(grant.info.id, grant.rewardGroup.id, ids)
        claimedIds.push(grant.info.id)
        for (const reward of grant.rewardGroup.rewards) {
          if (ids.includes(reward.id)) {
            claimedNames.push(reward.localizations?.title || t('rewards.untitled'))
          }
        }
      } catch (error) {
        failure = error instanceof Error ? error.message : String(error)
        logger.warn('[RewardsPage] Claim failed: %s', failure)
        break
      }
    }

    if (claimedIds.length) {
      setGrants((prev) => prev.filter((g) => !claimedIds.includes(g.info.id)))
      setSelections((prev) => {
        const next = { ...prev }
        for (const id of claimedIds) delete next[id]
        return next
      })
    }

    if (failure) {
      setStatus(t('rewards.claimFailed', { error: failure }))
    } else {
      setStatus(t('rewards.claimSuccess', { items: claimedNames.join(', ') }))
    }
  }, [t])

  const claimAll = useCallback(async () => {
    if (totalSelected === 0 || busy) return

    // Don't submit groups that don't meet their count requirements, but clearly tell the user what's still missing
    const incompleteHint = describeIncompleteGrants()
    if (!claimableGrants.length) {
      setStatus(incompleteHint)
      return
    }

    setClaiming('selected')
    setStatus('')
    await submitPicks(claimableGrants.map((grant) => ({ grant, ids: selections[grant.info.id] ?? [] })))
    if (incompleteHint) {
      setStatus((prev) => (prev ? `${prev}\n${incompleteHint}` : incompleteHint))
    }
    setClaiming(null)
  }, [totalSelected, busy, describeIncompleteGrants, claimableGrants, selections, submitPicks])

  // Claim everything: for each grant, submit the first rewards up to the selection limit, with no picking involved
  const claimEverything = useCallback(async () => {
    if (!grants.length || busy) return

    setClaiming('all')
    setStatus('')
    await submitPicks(grants.map((grant) => ({
      grant,
      ids: grant.rewardGroup.rewards.slice(0, maxSelections(grant)).map((reward) => reward.id),
    })))
    setClaiming(null)
  }, [grants, busy, submitPicks])

  return (
    <div className="sona-settings sona-rewards">
      <h2 className="sona-settings-title">{t('rewards.title')}</h2>

      <div className="sona-rewards-bar">
        <p className="sona-rewards-hint">{t('rewards.hint')}</p>
        <div className="sona-rewards-actions">
          <SonaButton onClick={claimEverything} disabled={busy || loading || grants.length === 0}>
            {claiming === 'all' ? t('rewards.claiming') : t('rewards.claimEverything')}
          </SonaButton>
          <SonaButton onClick={load} disabled={loading || busy}>
            {loading ? t('common.loading') : t('rewards.refresh')}
          </SonaButton>
          <SonaButton variant="primary" onClick={claimAll} disabled={busy || totalSelected === 0}>
            {claiming === 'selected'
              ? t('rewards.claiming')
              : totalSelected > 0
                ? t('rewards.claimSelected', { count: totalSelected })
                : t('rewards.claim')}
          </SonaButton>
        </div>
      </div>

      {status && <p className="sona-rewards-status">{status}</p>}

      {!loading && items.length === 0 && (
        <div className="sona-rewards-empty">{t('rewards.empty')}</div>
      )}

      {items.length > 0 && (
        <div className="sona-reward-card">
          <div className="sona-reward-items">
            {items.map(({ grant, reward }) => {
              const isSelected = (selections[grant.info.id] ?? []).includes(reward.id)
              const name = reward.localizations?.title || t('rewards.untitled')
              return (
                <button
                  key={`${grant.info.id}:${reward.id}`}
                  type="button"
                  className={`sona-reward-item${isSelected ? ' sona-reward-item--selected' : ''}`}
                  onClick={() => toggle(grant, reward.id)}
                  disabled={busy}
                  title={name}
                >
                  {isSelected && <span className="sona-reward-item-check" aria-hidden>✓</span>}
                  <span className="sona-reward-item-thumb">
                    {reward.media?.iconUrl
                      ? <img src={reward.media.iconUrl} alt={name} draggable={false} />
                      : <span className="sona-reward-item-thumb-placeholder" />}
                    {reward.quantity > 1 && (
                      <span className="sona-reward-item-qty">{t('rewards.quantity', { count: reward.quantity })}</span>
                    )}
                  </span>
                  <span className="sona-reward-item-name">{name}</span>
                </button>
              )
            })}
          </div>
        </div>
      )}
    </div>
  )
}
