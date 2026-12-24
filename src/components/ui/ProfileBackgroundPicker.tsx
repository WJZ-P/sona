import { useState, useEffect, useMemo, useRef, useCallback } from 'react'
import { Modal } from '@/components/ui/Modal'
import { lcu } from '@/lib/lcu'
import { logger } from '@/index'
import '@/styles/ProfileBackgroundPicker.css'

// ==================== Types ====================

/** Skin data from LCU champion inventory / game-data */
interface LcuChampionSkin {
  id: number
  name: string
  isBase: boolean
  disabled: boolean
  splashPath?: string
  uncenteredSplashPath?: string
  tilePath: string
  ownership?: {
    owned: boolean
    loyaltyReward: boolean
    xboxGPReward: boolean
    rental: Record<string, unknown>
  }
  skinAugments?: {
    augments: unknown[]
  }
  questSkinInfo?: {
    tiers?: LcuChampionSkinTier[]
  }
}

interface LcuChampionSkinTier {
  id: number
  name: string
  stage?: number
  splashPath?: string
  uncenteredSplashPath?: string
  tilePath: string
  ownership?: {
    owned: boolean
  }
  skinAugments?: {
    augments: unknown[]
  }
}

interface LcuChampionInventoryItem {
  id: number
  name?: string
  skins?: LcuChampionSkin[]
}

/** Skin item used internally by the component */
interface SkinItem {
  id: number
  name: string
  championId: number
  champName: string
  tilePath: string
}

function pickSkinImagePath(skin: Pick<LcuChampionSkin, 'tilePath' | 'uncenteredSplashPath' | 'splashPath'>): string {
  return skin.tilePath || skin.uncenteredSplashPath || skin.splashPath || ''
}

function getTierSkinName(parent: LcuChampionSkin, tier: LcuChampionSkinTier): string {
  if (tier.name) return tier.name
  if (tier.stage != null) return `${parent.name} Stage ${tier.stage}`
  return parent.name
}

function appendSkinItem(itemsById: Map<number, SkinItem>, skin: Pick<LcuChampionSkin, 'id' | 'name' | 'tilePath' | 'uncenteredSplashPath' | 'splashPath'>, championId: number, champName: string) {
  if (!skin.id || itemsById.has(skin.id)) return
  const tilePath = pickSkinImagePath(skin)
  if (!tilePath) return

  itemsById.set(skin.id, {
    id: skin.id,
    name: skin.name,
    championId,
    champName,
    tilePath,
  })
}

function appendChampionSkins(itemsById: Map<number, SkinItem>, champion: Pick<LcuChampionInventoryItem, 'id' | 'name' | 'skins'>, champNameFallback = '') {
  const championId = Number(champion.id)
  if (!Number.isFinite(championId) || championId <= 0) return

  const champName = champNameFallback || champion.name || `Champion ${championId}`
  for (const skin of champion.skins ?? []) {
    appendSkinItem(itemsById, skin, championId, champName)

    for (const tier of skin.questSkinInfo?.tiers ?? []) {
      appendSkinItem(itemsById, {
        ...tier,
        name: getTierSkinName(skin, tier),
      }, championId, champName)
    }
  }
}

// ==================== Component ====================

export interface ProfileBackgroundPickerProps {
  open: boolean
  onClose: () => void
}

export function ProfileBackgroundPicker({ open, onClose }: ProfileBackgroundPickerProps) {
  const [skins, setSkins] = useState<SkinItem[]>([])
  const [loading, setLoading] = useState(false)
  const [search, setSearch] = useState('')
  const [appliedId, setAppliedId] = useState<number | null>(null)
  const [statusMsg, setStatusMsg] = useState('')
  const lastAutoScrolledIdRef = useRef<number | null>(null)

  // Load skin data
  useEffect(() => {
    if (!open) return
    setLoading(true)
    setSkins([])
    setStatusMsg('')
    setSearch('')
    lastAutoScrolledIdRef.current = null

    ;(async () => {
      try {
        const me = await lcu.getSummonerInfo()
        const summonerId = (me as { summonerId: number }).summonerId

        // Get the current background
        try {
          const res = await fetch('/lol-summoner/v1/current-summoner/summoner-profile')
          if (res.ok) {
            const profile = await res.json()
            if (profile.backgroundSkinId) setAppliedId(profile.backgroundSkinId)
          }
        } catch { /* ignore */ }

        // Champion summary
        const champions = await lcu.getChampionSummary()
        const champMap = new Map<number, { name: string }>()
        for (const c of champions) {
          if (c.id > 0) champMap.set(c.id, { name: c.name })
        }

        // The full champion inventory is more complete than skins-minimal and includes some special/tiered skins.
        const championsRes = await fetch(`/lol-champions/v1/inventories/${summonerId}/champions`)
        if (!championsRes.ok) throw new Error(`Failed to load skins ${championsRes.status}`)
        const championInventory = await championsRes.json() as LcuChampionInventoryItem[]

        const itemsById = new Map<number, SkinItem>()
        for (const champion of championInventory) {
          appendChampionSkins(itemsById, champion, champMap.get(champion.id)?.name)
        }

        const items = Array.from(itemsById.values())
          .sort((a, b) => a.champName.localeCompare(b.champName, undefined) || a.id - b.id)
        setSkins(items)
        logger.info('[ProfileBg] Loaded %d skins', items.length)
      } catch (err) {
        logger.error('[ProfileBg] Failed to load skins:', err)
        setStatusMsg('❌ Failed to load skin data')
      } finally {
        setLoading(false)
      }
    })()
  }, [open])

  // Search filter
  const filtered = useMemo(() => {
    if (!search.trim()) return skins
    const q = search.toLowerCase()
    return skins.filter(s =>
      s.name.toLowerCase().includes(q) ||
      s.champName.toLowerCase().includes(q)
    )
  }, [skins, search])

  // Lazy-loaded pagination
  const PAGE_SIZE = 25
  const [visibleCount, setVisibleCount] = useState(PAGE_SIZE)
  const gridWrapRef = useRef<HTMLDivElement>(null)

  // Reset pagination when search changes
  useEffect(() => {
    setVisibleCount(PAGE_SIZE)
  }, [search])

  const visibleSkins = useMemo(() => filtered.slice(0, visibleCount), [filtered, visibleCount])
  const hasMore = visibleCount < filtered.length

  useEffect(() => {
    if (!open || loading || search.trim() || !appliedId || filtered.length === 0) return
    if (lastAutoScrolledIdRef.current === appliedId) return

    const appliedIndex = filtered.findIndex((skin) => skin.id === appliedId)
    if (appliedIndex < 0) return

    if (appliedIndex >= visibleCount) {
      setVisibleCount(Math.min(filtered.length, appliedIndex + PAGE_SIZE))
      return
    }

    window.requestAnimationFrame(() => {
      const container = gridWrapRef.current
      const target = container?.querySelector(`[data-skin-id="${appliedId}"]`) as HTMLElement | null
      if (!container || !target) return

      const containerRect = container.getBoundingClientRect()
      const targetRect = target.getBoundingClientRect()
      const offset = targetRect.top - containerRect.top + container.scrollTop - 16
      container.scrollTo({ top: Math.max(0, offset), behavior: 'auto' })
      lastAutoScrolledIdRef.current = appliedId
    })
  }, [open, loading, search, appliedId, filtered, visibleCount])

  const handleScroll = useCallback(() => {
    const el = gridWrapRef.current
    if (!el || !hasMore) return
    if (el.scrollTop + el.clientHeight >= el.scrollHeight - 100) {
      setVisibleCount((prev) => Math.min(prev + PAGE_SIZE, filtered.length))
    }
  }, [hasMore, filtered.length])

  // Click a skin → apply immediately
  const handleApply = async (skin: SkinItem) => {
    setStatusMsg(`Applying ${skin.name}...`)
    try {
      const res = await fetch('/lol-summoner/v1/current-summoner/summoner-profile', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ key: 'backgroundSkinId', value: skin.id }),
      })
      if (res.ok) {
        setAppliedId(skin.id)
        setStatusMsg(`✅ Applied [${skin.name}]`)
        logger.info('[ProfileBg] Background set to %s (id=%d)', skin.name, skin.id)
      } else {
        setStatusMsg(`❌ Failed to set background ${res.status}`)
      }
    } catch (err) {
      setStatusMsg('❌ Request failed')
      logger.error('[ProfileBg] Failed to set background:', err)
    }
    setTimeout(() => setStatusMsg(''), 3000)
  }

  return (
    <Modal open={open} onClose={onClose} width={1110} height={620}>
      <div className="spbg-container">
        {/* Header */}
        <div className="spbg-header">
          <span className="spbg-title">Customize Profile Background</span>
          <div className="spbg-toolbar">
            <input
              className="spbg-search"
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search champions or skins..."
            />
            <span className="spbg-count">{filtered.length} skins</span>
            {statusMsg && <span className="spbg-status">{statusMsg}</span>}
          </div>
        </div>

        {/* Skin grid */}
        <div className="spbg-grid-wrap" ref={gridWrapRef} onScroll={handleScroll}>
          {loading && <div className="spbg-empty">Loading...</div>}
          {!loading && filtered.length === 0 && (
            <div className="spbg-empty">No matching skins found</div>
          )}
          <div className="spbg-grid">
            {visibleSkins.map((skin) => {
              const isApplied = appliedId === skin.id
              return (
                <div
                  key={skin.id}
                  data-skin-id={skin.id}
                  className={`spbg-card ${isApplied ? 'spbg-applied' : ''}`}
                  onClick={() => handleApply(skin)}
                >
                  <div className="spbg-card-img-wrap">
                    <img
                      className="spbg-card-img"
                      src={skin.tilePath}
                      alt={skin.name}
                      loading="lazy"
                    />
                    <div className="spbg-card-hover">Click to apply</div>
                    {isApplied && <div className="spbg-card-badge">In use</div>}
                  </div>
                  <p className="spbg-card-name">{skin.name}</p>
                </div>
              )
            })}
          </div>
        </div>
      </div>
    </Modal>
  )
}
