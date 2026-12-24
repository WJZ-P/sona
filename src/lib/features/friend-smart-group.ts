import { logger } from '@/index'
import { lcu } from '@/lib/lcu'
import { injector } from '@/lib/InjectorManager'
import { sleep } from '@/lib/utils'

// ==================== Smart friend grouping ====================

const SONA_FRIEND_GROUP_ATTR = 'data-sona-friend-group'
const SONA_FRIEND_CHECKED_ATTR = 'data-sona-friend-checked'
const FRIENDS_URI = '/lol-chat/v1/friends'

/** Used to assign the same color to friends in the same match */
const GAME_COLORS = [
  '#e8a424', '#4a9eff', '#5bbd72', '#e74c3c', '#c084fc', '#f97316', '#14b8a6', '#ec4899',
  '#8b5cf6', '#06b6d4', '#eab308', '#ef4444', '#22d3ee', '#a3e635', '#fb923c', '#f472b6',
]


/** gameId → color mapping cache */
let gameColorMap = new Map<string, string>()
let colorIndex = 0

/** Friend name → { gameId, gameStatus } mapping cache (populated by on-demand queries) */
let friendInfoMap = new Map<string, { gameId: number; gameStatus: string }>()
let friendRefreshTimer: number | null = null
let friendRefreshInFlight: Promise<void> | null = null

function getGameColor(gameId: string): string {
  if (!gameColorMap.has(gameId)) {
    gameColorMap.set(gameId, GAME_COLORS[colorIndex % GAME_COLORS.length])
    colorIndex++
  }
  return gameColorMap.get(gameId)!
}

/** Asynchronously query all friends' game status and build a name → gameInfo mapping (with retries) */
async function refreshFriendInfoMap(retries = 5) {
  if (friendRefreshInFlight) return friendRefreshInFlight

  friendRefreshInFlight = doRefreshFriendInfoMap(retries)
    .finally(() => {
      friendRefreshInFlight = null
    })

  return friendRefreshInFlight
}

async function doRefreshFriendInfoMap(retries = 5) {
  for (let attempt = 0; attempt <= retries; attempt++) {
    try {
      const friends = await lcu.getFriends()
      if (!friendSmartGroupRegistered) return

      const newMap = new Map<string, { gameId: number; gameStatus: string }>()

      for (const f of friends) {
        const name = f.gameName || f.name
        if (!name) continue

        // lol.gameId / lol.gameStatus are strings and need converting to number
        // (XMPP presence fields conventionally make all values strings)
        const gameIdStr = f.lol?.gameId
        const gameId = gameIdStr ? Number(gameIdStr) : 0
        const gameStatus = f.lol?.gameStatus ?? ''

        if (gameId > 0 && gameStatus && gameStatus !== 'outOfGame') {
          newMap.set(name, { gameId, gameStatus })
        }
      }

      friendInfoMap = newMap
      logger.info('[FriendGroup] Refreshed friends\' game status → %d in game (attempt %d)', newMap.size, attempt)
      tryInjectFriendSmartGroup()
      return
    } catch (err) {
      if (attempt < retries) {
        logger.debug('[FriendGroup] Friends API not ready, retrying in %ds (%d/%d)', 2, attempt + 1, retries)
        await sleep(2000)
      } else {
        logger.error('[FriendGroup] Failed to query friend status:', err)
      }
    }
  }
}

function scheduleFriendInfoRefresh(delay = 250) {
  if (!friendSmartGroupRegistered) return

  if (friendRefreshTimer != null) {
    window.clearTimeout(friendRefreshTimer)
  }

  friendRefreshTimer = window.setTimeout(() => {
    friendRefreshTimer = null
    void refreshFriendInfoMap(0)
  }, delay)
}

/**
 * Injection task: scan the friends list and show friends who are in game with premade teammates using the same color border-right
 *
 * DOM structure:
 * - Friends list container: .lol-social-lower-pane-container
 * - Each friend: lol-social-roster-member (offline ones additionally have .offline)
 *   - .member-name → friend name (without tag)
 *   - span.status-message.game-status.dnd → in-game status
 *   - parentElement is the movable div in the list
 *
 * In the friends list, visual top-to-bottom = DOM bottom-to-top (reverse order)
 * So "move to the bottom" = visually first at the top
 */
function tryInjectFriendSmartGroup(): boolean {
  const container = document.querySelector('.lol-social-lower-pane-container')
  if (!container) return true

  const allMembers = container.querySelectorAll('[class*="lol-social-roster-member"]')
  if (allMembers.length === 0) return true

  // First pass: collect gameId → list of friend elements
  const gameIdToElements = new Map<string, HTMLElement[]>()

  allMembers.forEach((member) => {
    const el = member as HTMLElement

    const isOffline = el.className.includes('offline')
    const isInGame = !isOffline && !!el.querySelector('span.status-message.game-status.dnd')

    if (!isInGame) {
      // Not in game or offline; clear any old markers
      if (el.hasAttribute(SONA_FRIEND_GROUP_ATTR)) {
        el.removeAttribute(SONA_FRIEND_GROUP_ATTR)
        el.style.borderRight = ''
      }
      el.removeAttribute(SONA_FRIEND_CHECKED_ATTR)
      return
    }

    // Get friend name from the DOM
    const nameEl = el.querySelector('.member-name')
    const memberName = nameEl?.textContent?.trim() ?? ''
    if (!memberName) return

    // Match gameId from the cache
    const info = friendInfoMap.get(memberName)
    const gameId = info ? String(info.gameId) : undefined

    if (gameId) {
      if (!gameIdToElements.has(gameId)) gameIdToElements.set(gameId, [])
      gameIdToElements.get(gameId)!.push(el)
    } else {
      // No gameId (e.g. in champion select); clear any old markers
      if (el.hasAttribute(SONA_FRIEND_GROUP_ATTR)) {
        el.removeAttribute(SONA_FRIEND_GROUP_ATTR)
        el.style.borderRight = ''
      }
    }
  })

  // Second pass: only mark groups with 2+ friends sharing the same gameId (actual premade groups) with a color
  gameIdToElements.forEach((elements, gameId) => {
    if (elements.length < 2) {
      // Playing solo; clear any old markers
      elements.forEach((el) => {
        if (el.hasAttribute(SONA_FRIEND_GROUP_ATTR)) {
          el.removeAttribute(SONA_FRIEND_GROUP_ATTR)
          el.style.borderRight = ''
        }
      })
      return
    }

    const color = getGameColor(gameId)
    elements.forEach((el) => {
      el.setAttribute(SONA_FRIEND_GROUP_ATTR, gameId)
      el.style.borderRight = `4px solid ${color}`
    })
  })


  return true
}


let friendSmartGroupRegistered = false
let friendSmartGroupInjected = false
let friendSmartGroupUnsub: (() => void) | null = null

export function updateFriendSmartGroup(enabled: boolean) {
  if (enabled && !friendSmartGroupRegistered) {
    friendSmartGroupRegistered = true

    injector.register(tryInjectFriendSmartGroup)
    friendSmartGroupInjected = true

    friendSmartGroupUnsub = lcu.observe(FRIENDS_URI, () => {
      scheduleFriendInfoRefresh()
    })

    void refreshFriendInfoMap().then(() => {
      if (friendSmartGroupRegistered) {
        logger.info('Friend smart group enabled ✓')
      }
    })
  } else if (!enabled && friendSmartGroupRegistered) {
    if (friendSmartGroupInjected) {
      injector.unregister(tryInjectFriendSmartGroup)
      friendSmartGroupInjected = false
    }
    if (friendSmartGroupUnsub) {
      friendSmartGroupUnsub()
      friendSmartGroupUnsub = null
    }
    if (friendRefreshTimer != null) {
      window.clearTimeout(friendRefreshTimer)
      friendRefreshTimer = null
    }
    friendSmartGroupRegistered = false
    friendInfoMap.clear()

    gameColorMap.clear()

    colorIndex = 0
    document.querySelectorAll(`[${SONA_FRIEND_GROUP_ATTR}]`).forEach((el) => {
      const htmlEl = el as HTMLElement
      htmlEl.removeAttribute(SONA_FRIEND_GROUP_ATTR)
      htmlEl.removeAttribute(SONA_FRIEND_CHECKED_ATTR)
      htmlEl.style.borderRight = ''
    })
    logger.info('Friend smart group disabled')
  }
}
