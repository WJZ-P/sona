import { logger } from '@/index'
import { deobfuscateChampSelectPuuid } from '@/lib/champ-select-puuid'
import { injector } from '@/lib/InjectorManager'
import { lcu, LcuEventUri } from '@/lib/lcu'
import type { ChampSelectSession, ChatFriend, GameflowPhase, LCUEventMessage, Lobby } from '@/lib/lcu'
import { DEFAULT_NAME_EFFECT, nameEffectVariables, normalizeNameEffect, sameNameEffect, type NameEffectConfig } from './name-effect-config'
import nameEffectCss from '@/styles/SummonerNameEffect.css?inline'
import {
  clearNameGradientFromStatusMessage,
  decodeSonaStatusPayload,
  writeNameGradientToStatusMessage,
  type SummonerNameGradientEffect,
} from '@/lib/features/beautify-client/avatar-status-sync'

const PROFILE_NAME_SELECTOR = '.player-name__game-name'
const SELF_CARD = '.social-identity-block, lol-social-identity'
const LOBBY_CARD = 'lol-regalia-parties-v2-element'
const IDENTITY_CARD = `${SELF_CARD}, ${LOBBY_CARD}`
const NAME_LABEL = '.player-name__game-name, .identity-name, .summoner-name, .player-name, .game-name, .player-name-wrapper'
const NON_NAME = '[data-sona-lobby-stats], .status-message, .player-name__tag-line, .player-name__tagline, .identity-status, .tag-line, .tagline, .player-title'
const CHAMP_SELECT_NAME_SELECTOR = '.party.visible .summoner-wrapper.visible .player-name-wrapper'
const FRIEND_NAME_SELECTORS = [
  '.lol-social-lower-pane-container lol-social-roster-member .member-name',
  '.lol-social-lower-pane-container [class*="lol-social-roster-member"] .member-name',
]
const FRIEND_NAME_SELECTOR = FRIEND_NAME_SELECTORS.join(', ')
const PLAYER_NAME_SELECTORS = [PROFILE_NAME_SELECTOR, CHAMP_SELECT_NAME_SELECTOR, ...FRIEND_NAME_SELECTORS]
const PLAYER_NAME_SELECTOR = PLAYER_NAME_SELECTORS.join(', ')
const FRIENDS_URI = '/lol-chat/v1/friends'
const EFFECT_ATTR = 'data-sona-name-gradient'
const EFFECT_VARS = Object.keys(nameEffectVariables(DEFAULT_NAME_EFFECT))

interface ChampSelectPlayerIdentity {
  isSelf: boolean
  puuid: string
  summonerId: string
  names: string[]
}

let config: NameEffectConfig = { enabled: false, ...DEFAULT_NAME_EFFECT }
let registered = false
let ownPuuid = ''
let ownSummonerId = ''
let ownNames = new Set<string>()
let effectsByPuuid = new Map<string, SummonerNameGradientEffect>()
let effectsBySummonerId = new Map<string, SummonerNameGradientEffect>()
let effectsByFriendId = new Map<string, SummonerNameGradientEffect>()
let effectsByName = new Map<string, SummonerNameGradientEffect>()
let champSelectPlayersByCellId = new Map<string, ChampSelectPlayerIdentity>()
let champSelectMyTeamOrder: ChampSelectPlayerIdentity[] = []
let champSelectTheirTeamOrder: ChampSelectPlayerIdentity[] = []
let lobbyPlayersByName = new Map<string, ChampSelectPlayerIdentity>()
const lobbyPlayersById = new Map<string, ChampSelectPlayerIdentity>()
const shadowObservers = new Map<ShadowRoot, MutationObserver>()
let effectSheet: CSSStyleSheet | undefined
let friendsUnsub: (() => void) | null = null
let ownStatusUnsub: (() => void) | null = null
let champSelectUnsub: (() => void) | null = null
let lobbyUnsub: (() => void) | null = null
let gameflowUnsub: (() => void) | null = null
let friendRefreshTimer: number | null = null
let lobbyRefreshTimer: number | null = null
let statusSyncTimer: number | null = null
let ownIdentityRetryTimer: number | null = null
let startupProbeTimer: number | null = null
let friendRefreshPromise: Promise<void> | null = null
let lobbyRefreshPromise: Promise<void> | null = null
let statusSyncPromise: Promise<void> | null = null
let ownIdentityPromise: Promise<void> | null = null
let identityMutationObserver: MutationObserver | null = null
let identityMutationFrame: number | null = null
let ownIdentityAttempt = 0
let startupProbeAttempt = 0
let lastDomScanSignature = ''
let lastChampSelectSignature = ''
let lastLobbySignature = ''
const styledElements = new Set<HTMLElement>()

function normalize(value: string | null | undefined): string {
  return (value ?? '').trim().toLowerCase()
}

function normalizeId(value: string | number | null | undefined): string {
  const normalized = String(value ?? '').trim()
  return normalized && normalized !== '0' ? normalized : ''
}

function normalizeCellId(value: string | number | null | undefined): string {
  const normalized = String(value ?? '').trim()
  return /^\d+$/.test(normalized) ? normalized : ''
}

function getOwnEffect(): SummonerNameGradientEffect | null {
  return config.enabled ? config : null
}

function getComposedAttribute(element: Element, attributeNames: string[]): string {
  let current: Element | null = element

  while (current) {
    for (const attributeName of attributeNames) {
      const value = current.getAttribute(attributeName)
      if (value) return value
    }

    if (current.parentElement) {
      current = current.parentElement
      continue
    }
    const root = current.getRootNode()
    current = root instanceof ShadowRoot ? root.host : null
  }

  return ''
}

function getElementPuuid(element: Element): string {
  return normalize(getComposedAttribute(element, ['puuid', 'data-puuid']))
}

function getElementSummonerId(element: Element): string {
  return normalizeId(getComposedAttribute(element, [
    'summoner-id',
    'data-summoner-id',
    'summonerid',
    'data-summonerid',
  ]))
}

function getElementCellId(element: Element): string {
  return normalizeCellId(getComposedAttribute(element, [
    'cell-id',
    'data-cell-id',
    'cellid',
    'data-cellid',
  ]))
}

function getElementSlotId(element: Element): string {
  return normalizeCellId(getComposedAttribute(element, [
    'slot-id',
    'data-slot-id',
  ]))
}

function getChampSelectIdentityByDomOrder(element: Element): ChampSelectPlayerIdentity | null {
  const wrapper = element.closest('.summoner-wrapper.visible')
  const isTheirTeam = Boolean(wrapper?.classList.contains('right'))
  const orderedPlayers = isTheirTeam ? champSelectTheirTeamOrder : champSelectMyTeamOrder

  if (wrapper) {
    const side = isTheirTeam ? 'right' : 'left'
    const wrappers = Array.from(document.querySelectorAll(`.party.visible .summoner-wrapper.visible.${side}`))
    const index = wrappers.indexOf(wrapper)
    if (index >= 0) return orderedPlayers[index] ?? null
  }

  const slotId = getElementSlotId(element)
  return slotId ? orderedPlayers[Number(slotId)] ?? null : null
}

function getChampSelectIdentityForElement(element: Element): ChampSelectPlayerIdentity | null {
  // Ember reuses nodes and leaves stale attributes behind; the current session and the DOM left/right bench order take top priority.
  const orderedIdentity = getChampSelectIdentityByDomOrder(element)
  if (orderedIdentity) return orderedIdentity

  const cellId = getElementCellId(element)
  return cellId ? champSelectPlayersByCellId.get(cellId) ?? null : null
}

function getEffectForIdentity(identity: ChampSelectPlayerIdentity): SummonerNameGradientEffect | null {
  if (identity.isSelf || (identity.puuid && identity.puuid === ownPuuid)
    || (identity.summonerId && identity.summonerId === ownSummonerId)) {
    return getOwnEffect()
  }

  if (identity.puuid) {
    const effect = effectsByPuuid.get(identity.puuid)
    if (effect) return effect
  }
  if (identity.summonerId) {
    const effect = effectsBySummonerId.get(identity.summonerId)
    if (effect) return effect
  }
  for (const name of identity.names) {
    const effect = effectsByName.get(name)
    if (effect) return effect
  }
  return null
}

function getFriendEffectForElement(element: HTMLElement): SummonerNameGradientEffect | null {
  const member = element.closest('lol-social-roster-member, [class*="lol-social-roster-member"]')
  if (!member) return null

  const friendIdAttributes = ['data-friend-id', 'friend-id', 'data-id', 'id']
  for (const attributeName of friendIdAttributes) {
    const friendId = normalize(member.getAttribute(attributeName))
    if (!friendId) continue

    const directEffect = effectsByFriendId.get(friendId)
    if (directEffect) return directEffect

    const puuidFromChatId = friendId.endsWith('@pvp.net') ? friendId.slice(0, -'@pvp.net'.length) : ''
    if (puuidFromChatId) {
      const puuidEffect = effectsByPuuid.get(puuidFromChatId)
      if (puuidEffect) return puuidEffect
    }
  }

  const puuid = getElementPuuid(member)
  if (puuid) {
    const effect = effectsByPuuid.get(puuid)
    if (effect) return effect
  }

  const summonerId = getElementSummonerId(member)
  if (summonerId) {
    const effect = effectsBySummonerId.get(summonerId)
    if (effect) return effect
  }

  // The friends list reliably shows gameName; fall back to the same DOM name matching used for party friend groups.
  const memberName = normalize(element.textContent)
  return memberName ? effectsByName.get(memberName) ?? null : null
}

function getEffectForElement(element: HTMLElement): SummonerNameGradientEffect | null {
  if (element.matches(CHAMP_SELECT_NAME_SELECTOR)) {
    const identity = getChampSelectIdentityForElement(element)
    // During champion select, do not guess identity from stale node attributes/text, to avoid giving a friend's effect to a stranger after Ember reuses nodes.
    return identity ? getEffectForIdentity(identity) : null
  }

  if (element.matches(FRIEND_NAME_SELECTOR)) {
    return getFriendEffectForElement(element)
  }

  const puuid = getElementPuuid(element)
  if (puuid) {
    if (puuid === ownPuuid) return getOwnEffect()
    const effect = effectsByPuuid.get(puuid)
    if (effect) return effect
  }

  const summonerId = getElementSummonerId(element)
  if (summonerId) {
    if (summonerId === ownSummonerId) return getOwnEffect()
    const effect = effectsBySummonerId.get(summonerId)
    if (effect) return effect
  }

  const name = normalize(element.textContent)
  if (!name) return null
  if (ownNames.has(name)) return getOwnEffect()
  const lobbyIdentity = lobbyPlayersByName.get(name)
  if (lobbyIdentity) {
    const effect = getEffectForIdentity(lobbyIdentity)
    if (effect) return effect
  }
  return effectsByName.get(name) ?? null
}

function clearElementEffect(element: HTMLElement) {
  element.removeAttribute(EFFECT_ATTR)
  for (const key of EFFECT_VARS) element.style.removeProperty(key)
  styledElements.delete(element)
}

function applyElementEffect(element: HTMLElement, effect: SummonerNameGradientEffect) {
  if (element.getAttribute(EFFECT_ATTR) !== effect.mode) element.setAttribute(EFFECT_ATTR, effect.mode)
  for (const [key, value] of Object.entries(nameEffectVariables(effect))) {
    if (element.style.getPropertyValue(key) !== value) element.style.setProperty(key, value)
  }
  styledElements.add(element)
}

// Document CSS and MutationObserver do not pierce the nameplate component's Shadow DOM.
// Only access the profile identity area and lobby nameplates; all roots share the same stylesheet.
function observeNameRoot(root: ShadowRoot) {
  if (shadowObservers.has(root)) return
  const observer = new MutationObserver(scheduleIdentityMutationScan)
  observer.observe(root, {
    childList: true, characterData: true, subtree: true, attributes: true,
    attributeFilter: ['class', 'puuid', 'summoner-id', 'data-puuid', 'data-summoner-id'],
  })
  shadowObservers.set(root, observer)
}

function ensureNameStyle(root: Document | ShadowRoot) {
  if ('adoptedStyleSheets' in root && typeof CSSStyleSheet.prototype.replaceSync === 'function') {
    if (!effectSheet) {
      effectSheet = new CSSStyleSheet()
      effectSheet.replaceSync(nameEffectCss)
    }
    if (!root.adoptedStyleSheets.includes(effectSheet)) {
      root.adoptedStyleSheets = [...root.adoptedStyleSheets, effectSheet]
    }
    return
  }
  if (root.getElementById('sona-name-effect-style')) return
  const style = document.createElement('style')
  style.id = 'sona-name-effect-style'
  style.textContent = nameEffectCss
  ;(root instanceof Document ? root.head : root).appendChild(style)
}

function cardEffect(card: Element, name: string): SummonerNameGradientEffect | null {
  if (card.matches(SELF_CARD)) return getOwnEffect()
  const puuid = normalize(card.getAttribute('puuid') || card.getAttribute('data-puuid'))
  const id = normalizeId(card.getAttribute('summoner-id') || card.getAttribute('data-summoner-id'))
  // When swapping positions in the lobby, the old name may not have refreshed yet. As long as there is a definite ID, stop guessing by old name.
  if (puuid || id) {
    const member = lobbyPlayersById.get(puuid ? `p:${puuid}` : `s:${id}`)
    if (member?.isSelf || (puuid ? puuid === ownPuuid : id === ownSummonerId)) return getOwnEffect()
    const friend = puuid ? effectsByPuuid.get(puuid) : effectsBySummonerId.get(id)
    if (friend || !member) return friend ?? null
    return effectsBySummonerId.get(member.summonerId) ?? effectsByPuuid.get(member.puuid) ?? null
  }
  if (card.closest('.lobby-banner.local')) return getOwnEffect()
  const member = lobbyPlayersByName.get(name)
  if (member) return getEffectForIdentity(member)
  return ownNames.has(name) ? getOwnEffect() : effectsByName.get(name) ?? null
}

function collectCardNames(targets: Map<HTMLElement, SummonerNameGradientEffect | null>) {
  const activeRoots = new Set<ShadowRoot>()
  const scan = (root: Element | ShadowRoot, card: Element) => {
    if (root instanceof ShadowRoot) {
      activeRoots.add(root)
      observeNameRoot(root)
    }
    for (const node of root.querySelectorAll<HTMLElement>('*')) {
      if (node.shadowRoot) scan(node.shadowRoot, card)
      if (node.childElementCount || node.matches('style, script, slot')) continue
      const name = normalize(node.textContent)
      if (!name || name.startsWith('#') || node.closest(NON_NAME)) continue
      // Do not color the entire identity container, to avoid tinting the status message, level, title, and tag along with it.
      const label = node.closest(NAME_LABEL)
      const knownName = ownNames.has(name) || (!card.matches(SELF_CARD) && (lobbyPlayersByName.has(name) || effectsByName.has(name)))
      if (!knownName && (!label || normalize(label.textContent) !== name)) continue
      const effect = cardEffect(card, name)
      if (effect && root instanceof ShadowRoot) ensureNameStyle(root)
      targets.set(node, effect)
    }
  }
  document.querySelectorAll(IDENTITY_CARD).forEach((card) => {
    scan(card, card)
    if (card.shadowRoot) scan(card.shadowRoot, card)
  })
  for (const [root, observer] of shadowObservers) {
    if (activeRoots.has(root)) continue
    observer.disconnect()
    shadowObservers.delete(root)
  }
}

function tryApplySummonerNameEffects(): boolean {
  ensureNameStyle(document)
  const elements = document.querySelectorAll<HTMLElement>(PLAYER_NAME_SELECTOR)
  const targets = new Map<HTMLElement, SummonerNameGradientEffect | null>()
  let appliedCount = 0
  elements.forEach((element) => {
    if (!element.closest(IDENTITY_CARD)) targets.set(element, getEffectForElement(element))
  })
  const otherCount = targets.size
  collectCardNames(targets)
  const cardNameCount = targets.size - otherCount
  targets.forEach((effect, element) => {
    if (effect) {
      applyElementEffect(element, effect)
      appliedCount++
    }
    else if (styledElements.has(element) || element.hasAttribute(EFFECT_ATTR)) clearElementEffect(element)
  })

  Array.from(styledElements).forEach((element) => {
    if (!element.isConnected || !targets.has(element)) clearElementEffect(element)
  })

  const profileNameCount = document.querySelectorAll(PROFILE_NAME_SELECTOR).length
  const champSelectNameCount = document.querySelectorAll(CHAMP_SELECT_NAME_SELECTOR).length
  const friendNameCount = document.querySelectorAll(FRIEND_NAME_SELECTOR).length
  const scanSignature = [
    config.enabled,
    profileNameCount,
    cardNameCount,
    champSelectNameCount,
    appliedCount,
    Boolean(ownPuuid),
    Boolean(ownSummonerId),
    effectsByPuuid.size,
    effectsBySummonerId.size,
    effectsByFriendId.size,
    champSelectPlayersByCellId.size,
    lobbyPlayersByName.size,
    friendNameCount,
  ].join(':')
  if (scanSignature !== lastDomScanSignature) {
    lastDomScanSignature = scanSignature
    logger.debug(
      '[NameEffect] DOM scan: enabled=%s profileTargets=%d cardNames=%d champSelectTargets=%d friendTargets=%d applied=%d ownIdentity=%s remotePuuids=%d remoteSummonerIds=%d remoteFriendIds=%d champSelectPlayers=%d lobbyNames=%d',
      config.enabled,
      profileNameCount,
      cardNameCount,
      champSelectNameCount,
      friendNameCount,
      appliedCount,
      ownPuuid && ownSummonerId ? 'ready' : 'waiting',
      effectsByPuuid.size,
      effectsBySummonerId.size,
      effectsByFriendId.size,
      champSelectPlayersByCellId.size,
      lobbyPlayersByName.size,
    )
  }
  return targets.size > 0
}

function indexFriendEffect(friend: ChatFriend, effect: SummonerNameGradientEffect) {
  const friendId = normalize(friend.id)
  if (friendId) effectsByFriendId.set(friendId, effect)

  const puuid = normalize(friend.puuid)
  if (puuid) effectsByPuuid.set(puuid, effect)

  const summonerId = normalizeId(friend.summonerId)
  if (summonerId) effectsBySummonerId.set(summonerId, effect)

  ;[
    friend.gameName,
    friend.name,
    friend.gameName && friend.gameTag ? `${friend.gameName}#${friend.gameTag}` : '',
  ].forEach((name) => {
    const key = normalize(name)
    if (key) effectsByName.set(key, effect)
  })
}

async function refreshFriendEffects() {
  if (friendRefreshPromise) return friendRefreshPromise

  friendRefreshPromise = lcu.getFriends()
    .then((friends) => {
      const nextByPuuid = new Map<string, SummonerNameGradientEffect>()
      const nextBySummonerId = new Map<string, SummonerNameGradientEffect>()
      const nextByFriendId = new Map<string, SummonerNameGradientEffect>()
      const nextByName = new Map<string, SummonerNameGradientEffect>()
      effectsByPuuid = nextByPuuid
      effectsBySummonerId = nextBySummonerId
      effectsByFriendId = nextByFriendId
      effectsByName = nextByName

      let sharedEffectCount = 0
      friends.forEach((friend) => {
        const effect = decodeSonaStatusPayload(friend.statusMessage)?.nameGradient
        if (effect) {
          indexFriendEffect(friend, effect)
          sharedEffectCount++
        }
      })
      logger.debug(
        '[NameEffect] Friend payload refresh: friends=%d effects=%d puuids=%d summonerIds=%d friendIds=%d names=%d',
        friends.length,
        sharedEffectCount,
        effectsByPuuid.size,
        effectsBySummonerId.size,
        effectsByFriendId.size,
        effectsByName.size,
      )
      tryApplySummonerNameEffects()
    })
    .catch((error) => {
      logger.debug('[NameEffect] Friend payload refresh not ready; retrying:', error)
      scheduleFriendRefresh(1500)
    })
    .finally(() => {
      friendRefreshPromise = null
    })

  return friendRefreshPromise
}

function updateLobbyPlayers(lobby: Lobby | null) {
  const nextByName = new Map<string, ChampSelectPlayerIdentity>()
  lobbyPlayersById.clear()
  const localPuuid = normalize(lobby?.localMember?.puuid) || ownPuuid
  const localId = normalizeId(lobby?.localMember?.summonerId) || ownSummonerId

  for (const member of lobby?.members ?? []) {
    const identity: ChampSelectPlayerIdentity = {
      isSelf: Boolean(localPuuid && normalize(member.puuid) === localPuuid)
        || Boolean(localId && normalizeId(member.summonerId) === localId),
      puuid: normalize(member.puuid),
      summonerId: normalizeId(member.summonerId),
      names: [member.summonerName, member.summonerInternalName]
        .map(normalize)
        .filter(Boolean),
    }
    identity.names.forEach((name) => nextByName.set(name, identity))
    if (identity.puuid) lobbyPlayersById.set(`p:${identity.puuid}`, identity)
    if (identity.summonerId) lobbyPlayersById.set(`s:${identity.summonerId}`, identity)
  }

  lobbyPlayersByName = nextByName
  const signature = lobby
    ? `${lobby.partyId}:${lobby.members.map((member) => member.puuid || member.summonerId).join('|')}`
    : 'none'
  if (signature !== lastLobbySignature) {
    lastLobbySignature = signature
    logger.debug(
      '[NameEffect] Lobby identities: lobby=%s members=%d namedIndexes=%d',
      lobby ? 'ready' : 'none',
      lobby?.members.length ?? 0,
      nextByName.size,
    )
  }
  tryApplySummonerNameEffects()
}

function refreshLobbyPlayers(): Promise<void> {
  if (lobbyRefreshPromise) return lobbyRefreshPromise

  lobbyRefreshPromise = lcu.getLobby()
    .then(updateLobbyPlayers)
    .catch(() => updateLobbyPlayers(null))
    .finally(() => {
      lobbyRefreshPromise = null
    })
  return lobbyRefreshPromise
}

function scheduleLobbyRefresh(delay = 100) {
  if (lobbyRefreshTimer != null) window.clearTimeout(lobbyRefreshTimer)
  lobbyRefreshTimer = window.setTimeout(() => {
    lobbyRefreshTimer = null
    void refreshLobbyPlayers()
  }, delay)
}

function handleLobbyUpdate(event: LCUEventMessage) {
  if (event.eventType === 'Delete') {
    updateLobbyPlayers(null)
    return
  }

  const lobby = event.data as Lobby | null
  if (lobby?.members) updateLobbyPlayers(lobby)
  else scheduleLobbyRefresh()
}

function handleGameflowPhaseUpdate(event: LCUEventMessage) {
  const phase = event.data as GameflowPhase
  logger.debug('[NameEffect] Gameflow phase changed: %s', phase)
  if (phase === 'Lobby' || phase === 'Matchmaking' || phase === 'ReadyCheck') {
    scheduleLobbyRefresh(0)
  }
  if (phase === 'ChampSelect') {
    void lcu.getChampSelectSession()
      .then(updateChampSelectSession)
      .catch(() => updateChampSelectSession(null))
  } else if (phase === 'None' || phase === 'EndOfGame' || phase === 'PreEndOfGame') {
    updateChampSelectSession(null)
  }
}

function updateChampSelectSession(session: ChampSelectSession | null) {
  const nextByCellId = new Map<string, ChampSelectPlayerIdentity>()
  let nextMyTeamOrder: ChampSelectPlayerIdentity[] = []
  let nextTheirTeamOrder: ChampSelectPlayerIdentity[] = []

  if (session) {
    const toIdentity = (player: ChampSelectSession['myTeam'][number]): ChampSelectPlayerIdentity => {
      const gameName = normalize(player.gameName)
      const riotId = normalize(player.gameName && player.tagLine
        ? `${player.gameName}#${player.tagLine}`
        : '')
      const resolvedPuuid = player.puuid
        || (player.nameVisibilityType === 'HIDDEN'
          ? deobfuscateChampSelectPuuid(player.obfuscatedPuuid)
          : '')
      return {
        isSelf: player.cellId === session.localPlayerCellId,
        puuid: normalize(resolvedPuuid),
        summonerId: normalizeId(player.summonerId),
        names: [gameName, riotId].filter(Boolean),
      }
    }

    nextMyTeamOrder = session.myTeam.map(toIdentity)
    nextTheirTeamOrder = session.theirTeam.map(toIdentity)
    ;[...session.myTeam, ...session.theirTeam].forEach((player) => {
      const cellId = normalizeCellId(player.cellId)
      if (!cellId) return
      nextByCellId.set(cellId, toIdentity(player))
    })
  }

  champSelectPlayersByCellId = nextByCellId
  champSelectMyTeamOrder = nextMyTeamOrder
  champSelectTheirTeamOrder = nextTheirTeamOrder
  const orderSignature = [...nextMyTeamOrder, ...nextTheirTeamOrder]
    .map((player) => player.puuid || player.summonerId || player.names[0] || '-')
    .join('|')
  const signature = session
    ? `${session.gameId}:${session.localPlayerCellId}:${orderSignature}`
    : 'none'
  if (signature !== lastChampSelectSignature) {
    lastChampSelectSignature = signature
    logger.debug(
      '[NameEffect] Champ-select identities: session=%s localCellId=%s players=%d',
      session ? 'ready' : 'none',
      session?.localPlayerCellId ?? '-',
      nextByCellId.size,
    )
  }
  tryApplySummonerNameEffects()
}

function handleChampSelectUpdate(event: LCUEventMessage) {
  if (event.eventType === 'Create' || event.eventType === 'Update') {
    updateChampSelectSession(event.data as ChampSelectSession)
  } else if (event.eventType === 'Delete') {
    updateChampSelectSession(null)
  }
}

function scheduleFriendRefresh(delay = 200) {
  if (friendRefreshTimer != null) window.clearTimeout(friendRefreshTimer)
  friendRefreshTimer = window.setTimeout(() => {
    friendRefreshTimer = null
    void refreshFriendEffects()
  }, delay)
}

function scheduleOwnIdentityRetry() {
  if (ownIdentityRetryTimer != null) return
  const delay = Math.min(500 * (2 ** Math.max(ownIdentityAttempt - 1, 0)), 5000)
  logger.debug('[NameEffect] Own identity not ready; retry scheduled in %dms', delay)
  ownIdentityRetryTimer = window.setTimeout(() => {
    ownIdentityRetryTimer = null
    void loadOwnIdentity()
  }, delay)
}

function loadOwnIdentity(): Promise<void> {
  if (ownIdentityPromise) return ownIdentityPromise

  const attempt = ++ownIdentityAttempt
  logger.debug('[NameEffect] Loading own identity (attempt %d)', attempt)
  ownIdentityPromise = lcu.getSummonerInfo()
    .then((summoner) => {
      const nextPuuid = normalize(summoner.puuid)
      const nextSummonerId = normalizeId(summoner.summonerId)
      const nextNames = new Set([
        summoner.gameName,
        summoner.displayName,
        summoner.internalName,
        summoner.gameName && summoner.tagLine ? `${summoner.gameName}#${summoner.tagLine}` : '',
      ]
        .map(normalize)
        .filter(Boolean))
      if (!nextPuuid || nextNames.size === 0) {
        throw new Error('LCU returned an incomplete current-summoner response')
      }

      ownPuuid = nextPuuid
      ownSummonerId = nextSummonerId
      ownNames = nextNames
      ownIdentityAttempt = 0
      logger.info(
        '[NameEffect] Own identity ready: summonerId=%s names=%d',
        ownSummonerId || 'missing',
        ownNames.size,
      )
      tryApplySummonerNameEffects()
    })
    .catch((error) => {
      logger.debug('[NameEffect] Own identity request failed during client startup:', error)
      scheduleOwnIdentityRetry()
    })
    .finally(() => {
      ownIdentityPromise = null
    })

  return ownIdentityPromise
}

async function syncOwnStatusPayload() {
  if (statusSyncPromise) return statusSyncPromise
  const effect = getOwnEffect()

  statusSyncPromise = (async () => {
    const chatMe = await lcu.getChatMe()
    if (!sameNameEffect(effect, getOwnEffect())) return
    const currentEffect = decodeSonaStatusPayload(chatMe.statusMessage)?.nameGradient
    if (sameNameEffect(effect, currentEffect)) {
      logger.debug('[NameEffect] Status payload already synchronized: %s', effect ? 'enabled' : 'disabled')
      return
    }

    if (effect) await writeNameGradientToStatusMessage(effect)
    else await clearNameGradientFromStatusMessage()
    logger.info('[NameEffect] Status payload updated: %s', effect ? 'enabled' : 'disabled')
  })()
    .catch((error) => {
      logger.debug('[NameEffect] Status payload sync not ready; retrying:', error)
      scheduleStatusSync(1500)
    })
    .finally(() => {
      statusSyncPromise = null
      // A slider edit during a pending write may have lost its debounce timer.
      if (!sameNameEffect(effect, getOwnEffect()) && statusSyncTimer == null) scheduleStatusSync()
    })

  return statusSyncPromise
}

function scheduleStatusSync(delay = 250) {
  if (statusSyncTimer != null) window.clearTimeout(statusSyncTimer)
  statusSyncTimer = window.setTimeout(() => {
    statusSyncTimer = null
    void syncOwnStatusPayload()
  }, delay)
}

function scheduleIdentityMutationScan() {
  if (identityMutationFrame != null) return
  identityMutationFrame = window.requestAnimationFrame(() => {
    identityMutationFrame = null
    tryApplySummonerNameEffects()
  })
}

function startIdentityMutationObserver() {
  if (identityMutationObserver) return

  identityMutationObserver = new MutationObserver((mutations) => {
    const shouldScan = mutations.some((mutation) => {
      if (mutation.type === 'attributes') {
        if (mutation.attributeName !== 'class') return true

        const target = mutation.target
        return target instanceof Element && (
          styledElements.has(target as HTMLElement) || target.closest(IDENTITY_CARD) ||
          target.matches('.party, .summoner-wrapper, .player-name-wrapper, lol-social-roster-member')
          || Boolean(target.closest('.summoner-wrapper, lol-social-roster-member, [class*="lol-social-roster-member"]'))
        )
      }

      const parent = mutation.target.parentElement
      return Boolean(parent?.closest(PLAYER_NAME_SELECTOR) || parent?.closest(IDENTITY_CARD))
    })
    if (shouldScan) scheduleIdentityMutationScan()
  })
  identityMutationObserver.observe(document.body, {
    subtree: true,
    characterData: true,
    attributes: true,
    attributeFilter: [
      'puuid',
      'data-puuid',
      'summoner-id',
      'data-summoner-id',
      'summonerid',
      'data-summonerid',
      'cell-id',
      'data-cell-id',
      'cellid',
      'data-cellid',
      'slot-id',
      'data-slot-id',
      'friend-id',
      'data-friend-id',
      'data-id',
      'class',
    ],
  })
  logger.debug('[NameEffect] Identity mutation observer attached')
}

function scheduleStartupProbe() {
  if (startupProbeTimer != null || startupProbeAttempt >= 15) return
  const delay = startupProbeAttempt < 2 ? 500 : 2000
  startupProbeTimer = window.setTimeout(() => {
    startupProbeTimer = null
    startupProbeAttempt++
    const foundTargets = tryApplySummonerNameEffects()
    logger.debug(
      '[NameEffect] Startup probe %d/15: targets=%s styled=%d identity=%s',
      startupProbeAttempt,
      foundTargets ? 'found' : 'missing',
      styledElements.size,
      ownPuuid ? 'ready' : 'waiting',
    )
    scheduleStartupProbe()
  }, delay)
}

export function initSummonerNameEffect() {
  if (registered) return
  registered = true
  logger.info('[NameEffect] Initializing name effects')
  injector.register(tryApplySummonerNameEffects)
  startIdentityMutationObserver()
  friendsUnsub = lcu.observe(FRIENDS_URI, () => scheduleFriendRefresh())
  ownStatusUnsub = lcu.observe(LcuEventUri.CHAT_ME, () => {
    if (!ownPuuid || !ownSummonerId) void loadOwnIdentity()
    scheduleStatusSync(100)
  })
  champSelectUnsub = lcu.observe(LcuEventUri.CHAMP_SELECT, handleChampSelectUpdate)
  lobbyUnsub = lcu.observe(LcuEventUri.LOBBY, handleLobbyUpdate)
  gameflowUnsub = lcu.observe(LcuEventUri.GAMEFLOW_PHASE_CHANGE, handleGameflowPhaseUpdate)
  void loadOwnIdentity()
  void refreshFriendEffects()
  void refreshLobbyPlayers()
  void lcu.getChampSelectSession()
    .then(updateChampSelectSession)
    .catch(() => updateChampSelectSession(null))
  scheduleStatusSync(0)
  scheduleStartupProbe()
}

export function updateSummonerNameEffect(nextConfig: NameEffectConfig) {
  config = { ...normalizeNameEffect(nextConfig), enabled: Boolean(nextConfig.enabled) }
  logger.debug(
    '[NameEffect] Config updated: enabled=%s colors=%s,%s angle=%d',
    config.enabled,
    config.startColor,
    config.endColor,
    config.angle,
  )
  if (!ownPuuid || !ownSummonerId) void loadOwnIdentity()
  tryApplySummonerNameEffects()
  scheduleStatusSync()
}
