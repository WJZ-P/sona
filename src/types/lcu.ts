/**
 * LCU (League Client Update) API type definitions
 *
 * Based on the LCU Swagger definition (client version 26.05), cross-checked against LeagueAkari type definitions
 * @see https://lcu.kebs.dev/swagger.html
 */

// ==================== Summoner-related ====================

/** ARAM reroll points */
export interface RerollPoints {
  currentPoints: number
  maxRolls: number
  numberOfRolls: number
  pointsCostToRoll: number
  pointsToReroll: number
}

/** Current summoner info - GET /lol-summoner/v1/current-summoner */
export interface SummonerInfo {
  accountId: number
  displayName: string
  gameName: string
  tagLine: string
  internalName: string
  nameChangeFlag: boolean
  percentCompleteForNextLevel: number
  privacy: 'PUBLIC' | 'PRIVATE' | (string & {})
  profileIconId: number
  puuid: string
  rerollPoints: RerollPoints
  summonerId: number
  summonerLevel: number
  unnamed: boolean
  xpSinceLastLevel: number
  xpUntilNextLevel: number
}

// ==================== Lobby-related ====================

/** Lobby config (used to create a lobby via POST /lol-lobby/v2/lobby) */
export interface LobbyConfig {
  queueId?: number
  gameConfig?: {
    gameMode: string
    mapId: number
    gameType?: string
  }
  customGameLobby?: {
    configuration: {
      gameMode: string
      gameMutator: string
      gameServerRegion: string
      mapId: number
      mutators: { id: number }
      spectatorPolicy: string
      teamSize: number
    }
    lobbyName: string
    lobbyPassword: string
  }
  isCustom?: boolean
}

/** Lobby game config - the gameConfig field in GET /lol-lobby/v2/lobby */
export interface LobbyGameConfig {
  allowablePremadeSizes: number[]
  customLobbyName: string
  customMutatorName: string
  customSpectatorPolicy: string
  customSpectators: unknown[]
  customTeam100: unknown[]
  customTeam200: unknown[]
  gameMode: string
  isCustom: boolean
  isLobbyFull: boolean
  isTeamBuilderManaged: boolean
  mapId: number
  maxHumanPlayers: number
  maxLobbySize: number
  maxTeamSize: number
  pickType: string
  premadeSizeAllowed: boolean
  queueId: number
  shouldForceScarcePositionSelection: boolean
  showPositionSelector: boolean
  showQuickPlaySlotSelection: boolean
}

/** Lobby info - GET /lol-lobby/v2/lobby */
export interface Lobby {
  canStartActivity: boolean
  gameConfig: LobbyGameConfig
  invitations: LobbyInvitation[]
  localMember: LobbyMember
  members: LobbyMember[]
  mucJwtDto: {
    channelClaim: string
    domain: string
    jwt: string
    targetRegion: string
  }
  multiUserChatId: string
  multiUserChatPassword: string
  partyId: string
  partyType: string
  restrictions: unknown[]
  scarcePositions: string[]
  warnings: unknown[]
}

/** Lobby invitation */
export interface LobbyInvitation {
  invitationId: string
  invitationType: string
  state: string
  timestamp: string
  toSummonerId: number
  toSummonerName: string
}

/** Lobby member - GET /lol-lobby/v2/lobby/members */
export interface LobbyMember {
  allowedChangeActivity: boolean
  allowedInviteOthers: boolean
  allowedKickOthers: boolean
  allowedStartActivity: boolean
  allowedToggleInvite: boolean
  autoFillEligible: boolean
  autoFillProtectedForPromos: boolean
  autoFillProtectedForSoloing: boolean
  autoFillProtectedForStreaking: boolean
  botChampionId: number
  botDifficulty: string
  botId: string
  firstPositionPreference: string
  intraSubteamPosition: number
  isBot: boolean
  isLeader: boolean
  isSpectator: boolean
  puuid: string
  ready: boolean
  secondPositionPreference: string
  showGhostedBanner: boolean
  subteamIndex: number
  summonerIconId: number
  summonerId: number
  summonerInternalName: string
  summonerLevel: number
  summonerName: string
  teamId: number
}

// ==================== Friends-related ====================

export type LolGameMode =
  | 'CLASSIC'
  | 'ARAM'
  | 'CHERRY'
  | 'STRAWBERRY'
  | 'TFT'
  | 'KIWI'
  | 'URF'
  | 'ARURF'
  | (string & {})

export type LolGameStatus =
  | 'outOfGame'
  | 'inQueue'
  | 'championSelect'
  | 'inGame'
  | 'spectating'
  | (string & {})

export type LolIconOverride = '' | 'summonerIcon' | 'companion' | (string & {})

export type LolRankedDivision = 'I' | 'II' | 'III' | 'IV' | 'NA' | (string & {})

export type LolRankedTier =
  | 'IRON'
  | 'BRONZE'
  | 'SILVER'
  | 'GOLD'
  | 'PLATINUM'
  | 'EMERALD'
  | 'DIAMOND'
  | 'MASTER'
  | 'GRANDMASTER'
  | 'CHALLENGER'
  | 'NONE'
  | 'NA'
  | (string & {})

/**
 * LOL sub-status fields shared by friends / ChatMe
 *
 * Notes:
 *   1. All fields are **strings** (even ones that look like numbers/IDs/booleans are "123" / "true" strings);
 *      this is a legacy of the XMPP presence payload
 *   2. Fields are very **sparse** -- when the player isn't in a game, many are missing or empty strings
 *   3. This interface covers the fields observed so far; Riot adds new fields with patches, and unrecognized
 *      fields must not cause errors (hence all fields above are optional)
 */
export interface LolSubStatus {
  /** Selected banner ID */
  bannerIdSelected?: string
  /** Challenge crystal level: IRON/BRONZE/SILVER/GOLD/PLATINUM/DIAMOND/MASTER/GRANDMASTER/CHALLENGER */
  challengeCrystalLevel?: string
  /** Challenge points (as a string) */
  challengePoints?: string
  /** The 3 selected challenge tokens to display (comma-separated) */
  challengeTokensSelected?: string
  /** Currently used champion ID; usually "" in TFT */
  championId?: string
  /** Little Legend ID; in TFT this is the current Little Legend, and may also exist in regular LoL */
  companionId?: string
  /** Kill effect skin ID; in TFT usually corresponds to board/effect decoration */
  damageSkinId?: string
  /** Current match ID ("" or undefined means not in a match) */
  gameId?: string
  /** Game mode: CLASSIC/ARAM/CHERRY/TFT/KIWI/URF/ARURF, etc. */
  gameMode?: LolGameMode
  /** Queue type (e.g. CHERRY/RANKED_TFT/RANKED_SOLO_5x5; present as an alternative to queueId) */
  gameQueueType?: string
  /** Game status: outOfGame / inQueue / championSelect / inGame / spectating, etc. */
  gameStatus?: LolGameStatus
  /** Icon override: usually "summonerIcon" in regular LoL, "companion" in TFT, "" when not overridden */
  iconOverride?: LolIconOverride
  /** Spectatable: ALL / FRIENDS / NONE */
  isObservable?: string
  /** Legendary mastery score */
  legendaryMasteryScore?: string
  /** Summoner level */
  level?: string
  /** Map ID ("11" Summoner's Rift / "12" Howling Abyss, etc.) */
  mapId?: string
  /** Map skin ID */
  mapSkinId?: string
  /** Selected player title UUID */
  playerTitleSelected?: string
  /** Profile icon ID (string) */
  profileIcon?: string
  /** Party info (usually "") */
  pty?: string
  /** Party openness: open / closed */
  ptyType?: string
  /** Player PUUID */
  puuid?: string
  /** Queue ID (number as string, e.g. "2400" is ARAM) */
  queueId?: string
  /** Current season ranked division: I/II/III/IV; NA is common for Master+ or TFT */
  rankedLeagueDivision?: LolRankedDivision
  /** Current season ranked queue: RANKED_SOLO_5x5 / RANKED_FLEX_SR / RANKED_TFT / RANKED_TFT_TURBO, etc. */
  rankedLeagueQueue?: string
  /** Current season ranked tier */
  rankedLeagueTier?: LolRankedTier
  /** Current season loss count (string) */
  rankedLosses?: string
  /** Previous season division; NA is common for Master+ or TFT */
  rankedPrevSeasonDivision?: LolRankedDivision
  /** Previous season tier */
  rankedPrevSeasonTier?: LolRankedTier
  /** Split reward level */
  rankedSplitRewardLevel?: string
  /** Current season win count (string) */
  rankedWins?: string
  /** Regalia JSON string */
  regalia?: string
  /** Skin variant ID; usually "" in TFT */
  skinVariant?: string
  /** Skin name (short English name); usually "" in TFT */
  skinname?: string
  /** Spectator key (base64, used to join spectating) */
  spectatorKey?: string
  /** Timestamp when the current match started (ms, string) */
  timeStamp?: string
}

/** Friend object returned by /lol-chat/v1/friends */
export interface ChatFriend {
  /** Friend ID (internal chat system identifier, format `{puuid}@pvp.net`) */
  id: string
  /** Summoner ID */
  summonerId: number
  /** Universally unique player identifier */
  puuid: string
  /** Riot ID name */
  gameName: string
  /** Riot ID Tag */
  gameTag: string
  /** Legacy summoner name (now usually "") */
  name: string
  /** Icon ID */
  icon: number
  /** Online status */
  availability: Availability
  /** Current product: 'league_of_legends' / 'valorant', etc. */
  product: string
  /** Product display name (usually "") */
  productName: string
  /** Client patchline (usually "") */
  patchline: string
  /** Process/session ID (used internally by XMPP) */
  pid: string
  /** Platform ID: HN1 (CN server) / EUW1 / NA1, etc. */
  platformId: string
  /** Display group ID */
  displayGroupId: number
  /** Display group name (default group is "**Default") */
  displayGroupName: string
  /** Actual group ID */
  groupId: number
  /** Actual group name */
  groupName: string
  /** Note */
  note: string
  /** Status message */
  statusMessage: string
  /** Summary (usually "") */
  summary: string
  /** Last seen online (null when unknown; 0 or ms timestamp when online) */
  lastSeenOnlineTimestamp: string | number | null
  /** XMPP timestamp (ms) */
  time: number
  /** Whether this friend's P2P voice is muted */
  isP2PConversationMuted: boolean
  /** Relationship with this player at the Riot level (friend / pending / blocked, etc.) */
  relationshipOnRiot: string
  /** Discord account ID (null if not linked) */
  discordId: string | null
  /** Discord account details (null if not linked) */
  discordInfo: unknown | null
  /** Discord online status (null if not linked) */
  discordOnlineStatus: string | null
  /** LOL sub-status (sparse; all fields are strings) */
  lol: LolSubStatus
}

/** Request body for POST /lol-spectator/v1/spectate/launch */
export interface SpectatorLaunchPayload {
  allowObserveMode: 'ALL' | 'FRIENDS' | 'NONE' | (string & {})
  dropInSpectateGameId: string
  gameQueueType: string
  puuid: string
  spectatorKey?: string
}

// ==================== Matchmaking-related ====================


/** Matchmaking search state */
export type MatchSearchState = 'Invalid' | 'AbandonedLowPriorityQueue' | 'Canceled' | 'Searching' | 'Found' | 'Error'

/** Dodge data */
export interface DodgeData {
  dodgerId: number
  state: string
}

/** Low priority penalty data */
export interface LowPriorityData {
  bustedLeaverAccessToken: string
  penalizedSummonerIds: number[]
  penaltyTime: number
  penaltyTimeRemaining: number
  reason: string
}

/** Matchmaking search state details - GET /lol-matchmaking/v1/search */
export interface MatchSearchResult {
  dodgeData: DodgeData
  errors: unknown[]
  estimatedQueueTime: number
  isCurrentlyInQueue: boolean
  lobbyId: string
  lowPriorityData: LowPriorityData
  queueId: number
  readyCheck: ReadyCheck
  searchState: MatchSearchState
  timeInQueue: number
}

/** Ready Check (match acceptance) state - GET /lol-matchmaking/v1/ready-check */
export interface ReadyCheck {
  declinerIds: number[]
  dodgeWarning: string
  playerResponse: 'None' | 'Accepted' | 'Declined'
  state: 'Invalid' | 'InProgress' | 'EveryoneReady' | 'StrangerNotReady' | 'PartyNotReady'
  suppressUx: boolean
  timer: number
}

// ==================== Gameflow-related ====================

/** Gameflow phase - GET /lol-gameflow/v1/gameflow-phase */
export type GameflowPhase =
  | 'None'
  | 'Lobby'
  | 'Matchmaking'
  | 'ReadyCheck'
  | 'ChampSelect'
  | 'GameStart'
  | 'InProgress'
  | 'Reconnect'
  | 'WaitingForStats'
  | 'PreEndOfGame'
  | 'EndOfGame'
  | 'WatchInProgress'
  | 'TerminatedInError'

/** Game client connection info */
export interface GameClient {
  running: boolean
  visible: boolean
  serverIp: string
  serverPort: number
  observerServerIp: string
  observerServerPort: number
}

/** Gameflow session - GET /lol-gameflow/v1/session */
export interface GameflowSession {
  phase: GameflowPhase
  gameClient: GameClient
  gameData: {
    gameId: number
    gameName: string
    isCustomGame: boolean
    password: string
    playerChampionSelections: PlayerChampionSelection[]
    queue: GameQueue
    spectatorKey: string
    spectatorsAllowed: boolean
    teamOne: GameflowTeamPlayer[]
    teamTwo: GameflowTeamPlayer[]
  }
  gameDodge: {
    dodgeIds: number[]
    phase: string
    state: string
  }
  map: {
    id: number
    name: string
    description: string
    gameMode: string
    gameModeName: string
    gameModeShortName: string
    gameMutator: string
    isRGM: boolean
    mapStringId: string
    platformId: string
    platformName: string
    assets: Record<string, string>
    categorizedContentBundles: Record<string, unknown>
    perPositionDisallowedSummonerSpells: Record<string, unknown>
    perPositionRequiredSummonerSpells: Record<string, unknown>
    properties: Record<string, unknown>
  }
}

/** Team player in the gameflow */
export interface GameflowTeamPlayer {
  championId: number
  puuid: string
  profileIconId: number
  lastSelectedSkinIndex: number
  selectedPosition: string
  selectedRole: string
  summonerId: number
  /** Note: during InProgress this field is always an empty string; get displayName via getSummonerByPuuid */
  summonerInternalName: string
  /** Note: during InProgress this field is always an empty string; get displayName via getSummonerByPuuid */
  summonerName: string
  teamOwner: boolean
  teamParticipantId: number
  /**
   * Name visibility type:
   * - "HIDDEN" - anonymous mode, identity is obfuscated
   * - "PUBLIC" - normally visible
   */
  nameVisibilityType?: 'HIDDEN' | 'PUBLIC' | (string & {})
  /** Obfuscated PUUID, used instead of puuid in anonymous mode */
  obfuscatedPuuid?: string
}

/** Player champion selection info */
export interface PlayerChampionSelection {
  championId: number
  puuid: string
  selectedSkinIndex: number
  spell1Id: number
  spell2Id: number
}

// ==================== Champion select-related ====================

/** Champion select session - GET /lol-champ-select/v1/session */
export interface ChampSelectSession {
  actions: ChampSelectAction[][][]
  allowBattleBoost: boolean
  allowDuplicatePicks: boolean
  allowLockedEvents: boolean
  allowPlayerPickSameChampion: boolean
  allowRerolling: boolean
  allowSkinSelection: boolean
  allowSubsetChampionPicks: boolean
  benchChampions: BenchChampion[] // ARAM: champions in the shared pool
  benchEnabled: boolean
  boostableSkinCount: number
  chatDetails: {
    mucJwtDto: {
      channelClaim: string
      domain: string
      jwt: string
      targetRegion: string
    }
    multiUserChatId: string
    multiUserChatPassword: string
  }
  counter: number
  disallowBanningTeammateHoveredChampions: boolean
  gameId: number
  hasSimultaneousBans: boolean
  hasSimultaneousPicks: boolean
  id: string
  isCustomGame: boolean
  isLegacyChampSelect: boolean
  isSpectating: boolean
  localPlayerCellId: number
  lockedEventIndex: number
  myTeam: ChampSelectPlayer[]
  pickOrderSwaps: unknown[]
  positionSwaps: unknown[]
  queueId: number
  rerollsRemaining: number
  showQuitButton: boolean
  skipChampionSelect: boolean
  theirTeam: ChampSelectPlayer[]
  timer: {
    adjustedTimeLeftInPhase: number
    internalNowInEpochMs: number
    isInfinite: boolean
    phase: 'PLANNING' | 'BAN_PICK' | 'FINALIZATION' | 'GAME_STARTING' | (string & {})
    totalTimeInPhase: number
  }
  trades: ChampSelectTrade[]
  bans: {
    myTeamBans: number[]
    theirTeamBans: number[]
    numBans: number
  }
}

/** Bench champion (ARAM) */
export interface BenchChampion {
  championId: number
  isPriority: boolean
}

/** Champion trade state */
export interface ChampSelectTrade {
  cellId: number
  id: number
  state: 'INVALID' | 'AVAILABLE' | 'BUSY' | 'RECEIVED' | 'SENT' | (string & {})
}

/** Single summoner state during champ select - GET /lol-champ-select/v1/summoners/{cellId} */
export interface ChampSelectSummoner {
  actingBackgroundAnimationState: string
  activeActionType: string
  areSummonerActionsComplete: boolean
  assignedPosition: string
  banIntentSquarePortratPath: string
  cellId: number
  championIconStyle: string
  championId: number
  championName: string
  currentChampionVotePercentInteger: number
  isActingNow: boolean
  isDonePicking: boolean
  isOnPlayersTeam: boolean
  isPickIntenting: boolean
  isPlaceholder: boolean
  isSelf: boolean
  nameVisibilityType: 'HIDDEN' | 'PUBLIC' | (string & {})
  obfuscatedPuuid: string
  obfuscatedSummonerId: number
  pickSnipedClass: string
  puuid: string
  shouldShowActingBar: boolean
  shouldShowBanIntentIcon: boolean
  shouldShowExpanded: boolean
  shouldShowRingAnimations: boolean
  shouldShowSelectedSkin: boolean
  shouldShowSpells: boolean
  showMuted: boolean
  showSwaps: boolean
  showTrades: boolean
  skinId: number
  skinSplashPath: string
  slotId: number
  spell1IconPath: string
  spell2IconPath: string
  statusMessageKey: string
  summonerId: number
  swapId: number
  tradeId: number
}

/** Champion select action */
export interface ChampSelectAction {
  actorCellId: number
  championId: number
  completed: boolean
  id: number
  isInProgress: boolean
  type: 'pick' | 'ban' | 'ten_bans_reveal' | (string & {})
}

/**
 * Player in champion select
 *
 * In anonymous mode (nameVisibilityType === 'HIDDEN'):
 *   - puuid is the empty string "", use obfuscatedPuuid instead
 *   - summonerId is 0, use obfuscatedSummonerId instead
 *   - gameName / tagLine / internalName / playerAlias are all empty strings
 */
export interface ChampSelectPlayer {
  /** Assigned position, e.g. "top"/"jungle"/"mid"/"bot"/"utility"; "" if unassigned */
  assignedPosition: string
  /** Cell ID (0-4 own team, 5-9 enemy team) */
  cellId: number
  /** Locked-in champion ID, 0 if none */
  championId: number
  /** Intended pick champion ID, 0 if none */
  championPickIntent: number
  /** Riot ID name, "" in anonymous mode */
  gameName: string
  /** Internal name, "" in anonymous mode */
  internalName: string
  /** Whether autofilled */
  isAutofilled: boolean
  /** Whether human player (false for bots) */
  isHumanoid: boolean
  /**
   * Name visibility type:
   * - "HIDDEN" - anonymous mode, identity is obfuscated
   * - "PUBLIC" - normally visible
   */
  nameVisibilityType: 'HIDDEN' | 'PUBLIC' | (string & {})
  /**
   * Obfuscated PUUID, used instead of puuid in anonymous mode
   * Format like "d6b1c306-6893-02eb-22a2-199bfd58f170"
   */
  obfuscatedPuuid: string
  /** Obfuscated summoner ID, used instead of summonerId in anonymous mode */
  obfuscatedSummonerId: number
  /** Pick mode */
  pickMode: number
  /** Pick turn */
  pickTurn: number
  /** Player alias, "" in anonymous mode */
  playerAlias: string
  /** Player type */
  playerType: string
  /**
   * Player PUUID, empty string "" in anonymous mode
   * Use obfuscatedPuuid in anonymous mode
   */
  puuid: string
  /** Selected skin ID, 0 if none */
  selectedSkinId: number
  /** Summoner spell 1 ID */
  spell1Id: number
  /** Summoner spell 2 ID */
  spell2Id: number
  /**
   * Summoner ID, 0 in anonymous mode
   * Use obfuscatedSummonerId in anonymous mode
   */
  summonerId: number
  /** Riot ID Tag, "" in anonymous mode */
  tagLine: string
  /** Team: 1 = own team (blue side), 2 = enemy team (red side) */
  team: 1 | 2 | number
  /** Ward skin ID, -1 if none selected */
  wardSkinId: number
}

/** Detailed player info during champ select (combined query result) */
export interface ChampSelectPlayerDetail {
  summonerId: number
  championId: number
  assignedPosition: string
  gameName: string
  tagLine: string
  summonerLevel: number
  puuid: string
  profileIconId: number
  ranked: unknown
  recentMatches: unknown
}

// ==================== Queue-related ====================

/** Common queue IDs */
export enum QueueId {
  /** Teamfight Tactics (Normal) */
  TFT_NORMAL = 1090,
  /** Teamfight Tactics (Ranked) */
  TFT_RANKED = 1100,
  /** Teamfight Tactics (Hyper Roll) */
  TFT_HYPER_ROLL = 1130,
  /** Teamfight Tactics (Double Up) */
  TFT_DOUBLE_UP = 1160,
  /** Solo/Duo */
  RANKED_SOLO = 420,
  /** Flex */
  RANKED_FLEX = 440,
  /** Normal (Blind Pick) */
  NORMAL_BLIND = 430,
  /** Normal (Draft Pick) */
  NORMAL_DRAFT = 400,
  /** ARAM */
  ARAM = 450,
}

// ==================== Match history-related ====================

/** Match history list response - GET /lol-match-history/v1/products/lol/{puuid}/matches */
export interface MatchHistoryResponse {
  accountId: number
  games: {
    gameBeginDate: string
    gameCount: number
    gameEndDate: string
    gameIndexBegin: number
    gameIndexEnd: number
    games: MatchGame[]
  }
  platformId: string
}

/** Single match */
export interface MatchGame {
  endOfGameResult: string
  gameCreation: number
  gameCreationDate: string
  gameDuration: number
  gameId: number
  gameMode: string
  gameModeMutators: string[]
  gameType: string
  gameVersion: string
  mapId: number
  participantIdentities: ParticipantIdentity[]
  participants: Participant[]
  platformId: string
  queueId: number
  seasonId: number
  teams: MatchTeam[]
}

/** Single match details - GET /lol-match-history/v1/games/{gameId} */
export type MatchDetail = MatchGame

/** Participant timeline data */
export interface ParticipantTimeline {
  creepsPerMinDeltas: Record<string, number>
  csDiffPerMinDeltas: Record<string, number>
  damageTakenDiffPerMinDeltas: Record<string, number>
  damageTakenPerMinDeltas: Record<string, number>
  goldPerMinDeltas: Record<string, number>
  lane: string
  participantId: number
  role: string
  xpDiffPerMinDeltas: Record<string, number>
  xpPerMinDeltas: Record<string, number>
}

/** Match team data */
export interface MatchTeam {
  bans: unknown[]
  baronKills: number
  dominionVictoryScore: number
  dragonKills: number
  firstBaron: boolean
  firstBlood: boolean
  firstDargon: boolean
  firstInhibitor: boolean
  firstTower: boolean
  hordeKills: number
  inhibitorKills: number
  riftHeraldKills: number
  teamId: number
  towerKills: number
  vilemawKills: number
  win: string
}

/** Participant identity */
export interface ParticipantIdentity {
  participantId: number
  player: {
    accountId: number
    currentAccountId: number
    currentPlatformId: string
    gameName: string
    matchHistoryUri: string
    platformId: string
    profileIcon: number
    puuid: string
    summonerId: number
    summonerName: string
    tagLine: string
  }
}

/** Participant data */
export interface Participant {
  championId: number
  highestAchievedSeasonTier: string
  participantId: number
  spell1Id: number
  spell2Id: number
  stats: ParticipantStats
  teamId: number
  timeline: ParticipantTimeline
}

/** Participant stats */
export interface ParticipantStats {
  assists: number
  causedEarlySurrender: boolean
  champLevel: number
  combatPlayerScore: number
  damageDealtToObjectives: number
  damageDealtToTurrets: number
  damageSelfMitigated: number
  deaths: number
  doubleKills: number
  earlySurrenderAccomplice: boolean
  firstBloodAssist: boolean
  firstBloodKill: boolean
  firstInhibitorAssist: boolean
  firstInhibitorKill: boolean
  firstTowerAssist: boolean
  firstTowerKill: boolean
  gameEndedInEarlySurrender: boolean
  gameEndedInSurrender: boolean
  goldEarned: number
  goldSpent: number
  inhibitorKills: number
  item0: number
  item1: number
  item2: number
  item3: number
  item4: number
  item5: number
  item6: number
  killingSprees: number
  kills: number
  largestCriticalStrike: number
  largestKillingSpree: number
  largestMultiKill: number
  longestTimeSpentLiving: number
  magicDamageDealt: number
  magicDamageDealtToChampions: number
  magicalDamageTaken: number
  neutralMinionsKilled: number
  neutralMinionsKilledEnemyJungle: number
  neutralMinionsKilledTeamJungle: number
  objectivePlayerScore: number
  participantId: number
  pentaKills: number
  perk0: number
  perk0Var1: number
  perk0Var2: number
  perk0Var3: number
  perk1: number
  perk1Var1: number
  perk1Var2: number
  perk1Var3: number
  perk2: number
  perk2Var1: number
  perk2Var2: number
  perk2Var3: number
  perk3: number
  perk3Var1: number
  perk3Var2: number
  perk3Var3: number
  perk4: number
  perk4Var1: number
  perk4Var2: number
  perk4Var3: number
  perk5: number
  perk5Var1: number
  perk5Var2: number
  perk5Var3: number
  perkPrimaryStyle: number
  perkSubStyle: number
  physicalDamageDealt: number
  physicalDamageDealtToChampions: number
  physicalDamageTaken: number
  playerAugment1: number
  playerAugment2: number
  playerAugment3: number
  playerAugment4: number
  playerAugment5: number
  playerAugment6: number
  playerScore0: number
  playerScore1: number
  playerScore2: number
  playerScore3: number
  playerScore4: number
  playerScore5: number
  playerScore6: number
  playerScore7: number
  playerScore8: number
  playerScore9: number
  playerSubteamId: number
  quadraKills: number
  roleBoundItem: number
  sightWardsBoughtInGame: number
  subteamPlacement: number
  teamEarlySurrendered: boolean
  timeCCingOthers: number
  totalDamageDealt: number
  totalDamageDealtToChampions: number
  totalDamageTaken: number
  totalHeal: number
  totalMinionsKilled: number
  totalPlayerScore: number
  totalScoreRank: number
  totalTimeCrowdControlDealt: number
  totalUnitsHealed: number
  tripleKills: number
  trueDamageDealt: number
  trueDamageDealtToChampions: number
  trueDamageTaken: number
  turretKills: number
  unrealKills: number
  visionScore: number
  visionWardsBoughtInGame: number
  wardsKilled: number
  wardsPlaced: number
  win: boolean
}

// ==================== Queue-related (detailed) ====================

/** Queue game type config */
export interface GameTypeConfig {
  advancedLearningQuests: boolean
  allowTrades: boolean
  banMode: string
  banTimerDuration: number
  battleBoost: boolean
  crossTeamChampionPool: boolean
  deathMatch: boolean
  doNotRemove: boolean
  duplicatePick: boolean
  exclusivePick: boolean
  gameModeOverride: string | null
  id: number
  learningQuests: boolean
  mainPickTimerDuration: number
  maxAllowableBans: number
  name: string
  numPlayersPerTeamOverride: number | null
  onboardCoopBeginner: boolean
  pickMode: string
  postPickTimerDuration: number
  reroll: boolean
  teamChampionPool: boolean
}

/** Queue rewards config */
export interface QueueRewards {
  isChampionPointsEnabled: boolean
  isIpEnabled: boolean
  isXpEnabled: boolean
  partySizeIpRewards: unknown[]
}

/** Queue data - GET /lol-game-queues/v1/queues */
export interface GameQueue {
  allowablePremadeSizes: number[]
  areFreeChampionsAllowed: boolean
  assetMutator: string
  category: string
  championsRequiredToPlay: number
  description: string
  detailedDescription: string
  gameMode: string
  gameSelectCategory: string
  gameSelectModeGroup: string
  gameSelectPriority: number
  gameTypeConfig: GameTypeConfig
  hidePlayerPosition: boolean
  id: number
  isBotHonoringAllowed: boolean
  isCustom: boolean
  isEnabled: boolean
  isLimitedTimeQueue: boolean
  isRanked: boolean
  isSkillTreeQueue: boolean
  isTeamBuilderManaged: boolean
  isVisible: boolean
  lastToggledOffTime: number
  lastToggledOnTime: number
  mapId: number
  maxDivisionForPremadeSize2: string
  maxLobbySpectatorCount: number
  maxTierForPremadeSize2: string
  maximumParticipantListSize: number
  minLevel: number
  minimumParticipantListSize: number
  name: string
  numPlayersPerTeam: number
  numberOfTeamsInLobby: number
  queueAvailability: string
  queueRewards: QueueRewards
  removalFromGameAllowed: boolean
  removalFromGameDelayMinutes: number
  shortName: string
  showPositionSelector: boolean
  showQuickPlaySlotSelection: boolean
  spectatorEnabled: boolean
  type: string
}

// ==================== Game assets-related ====================

/** Summoner spell data - GET /lol-game-data/assets/v1/summoner-spells.json */
export interface SummonerSpellData {
  id: number
  name: string
  description: string
  summonerLevel: number
  cooldown: number
  gameModes: string[]
  iconPath: string
}

/** Champion summary data - GET /lol-game-data/assets/v1/champion-summary.json */
export interface ChampionSummaryData {
  id: number
  /** Champion title, e.g. "the Dark Child" */
  name: string
  /** English name, e.g. "Annie" */
  alias: string
  /** Champion name, e.g. "Annie" */
  description: string
  contentId: string
  roles: string[]
  squarePortraitPath: string
}

// ==================== WebSocket events-related ====================

/** LCU WebSocket event message */
export interface LCUEventMessage {
  uri: string
  eventType: 'Create' | 'Update' | 'Delete'
  data: unknown
}

/** Common LCU event URIs */
export enum LcuEventUri {
  /** Ready check (accept/decline) */
  READY_CHECK = '/lol-matchmaking/v1/ready-check',
  /** Gameflow phase */
  GAMEFLOW_PHASE = '/lol-gameflow/v1/session',
  /** Champion select phase */
  CHAMP_SELECT = '/lol-champ-select/v1/session',
  /** TFT battle pass update (can be used to detect match end) */
  TFT_BATTLE_PASS = '/lol-tft-pass/v1/battle-pass',
  /** Gameflow phase change (phase string only) */
  GAMEFLOW_PHASE_CHANGE = '/lol-gameflow/v1/gameflow-phase',
  /** Lobby state */
  LOBBY = '/lol-lobby/v2/lobby',
  /** Current player's chat state (availability / statusMessage, etc.) */
  CHAT_ME = '/lol-chat/v1/me',
}

// ==================== Chat-related ====================

/** Chat conversation - GET /lol-chat/v1/conversations */
export interface ChatConversation {
  gameName: string
  gameTag: string
  id: string
  inviterId: string
  isMuted: boolean
  lastMessage: unknown
  multiUserChatJWT: string
  name: string
  password: string
  pid: string
  targetRegion: string
  type: 'chat' | 'customGame' | 'championSelect' | 'postGame' | (string & {})
  unreadMessageCount: number
}

/** Chat message - GET/POST /lol-chat/v1/conversations/{id}/messages */
export interface ChatMessage {
  body: string
  fromId: string
  fromObfuscatedSummonerId: number
  fromPid: string
  fromSummonerId: number
  id: string
  isHistorical: boolean
  timestamp: string
  type: 'chat' | 'celebration' | 'system' | (string & {})
}

/** Request body for sending a chat message */
export interface SendChatMessageBody {
  body: string
  type?: 'chat' | 'celebration' | (string & {})
}

/** Player availability */
export type Availability = 'chat' | 'away' | 'dnd' | 'offline' | 'mobile' | (string & {})

/** Current user chat state - GET /lol-chat/v1/me */
export interface ChatMe {
  /** Availability: chat / away / dnd / offline / mobile */
  availability: Availability
  /** Riot ID name */
  gameName: string
  /** Riot ID Tag (e.g. "77772") */
  gameTag: string
  /** Icon ID */
  icon: number
  /** Internal chat system identifier, format `{puuid}@pvp.net` */
  id: string
  /** LOL sub-status (sparse; all fields are strings) */
  lol: LolSubStatus
  /** Legacy summoner name (now usually "") */
  name: string
  /** Obfuscated summoner ID (0 means not provided) */
  obfuscatedSummonerId: number
  /** Client patchline (usually "") */
  patchline: string
  /** Process/session ID (same format as id) */
  pid: string
  /** Platform ID: HN1 (CN server) / EUW1 / NA1, etc. */
  platformId: string
  /** Product: league_of_legends / valorant, etc. */
  product: string
  /** Product display name (usually "") */
  productName: string
  /** Player PUUID */
  puuid: string
  /** Status message. **Note: may be null** (never set a status message / XMPP not ready, etc.) */
  statusMessage: string | null
  /** Summary (usually "") */
  summary: string
  /** Summoner ID */
  summonerId: number
  /** XMPP timestamp (ms; 0 means not provided) */
  time: number
  /** Last seen online (usually null) */
  lastSeenOnlineTimestamp?: string | number | null
}

// ==================== Reward claiming (pass / Grants) ====================

/** Single reward within a reward group - rewardGroup.rewards[] */
export interface RewardItem {
  /** Reward id; this is what gets submitted on select */
  id: string
  /** Item id (e.g. itemId of a skin/champion/currency) */
  itemId: string
  /** Item type, e.g. CHAMPION_SKIN / CURRENCY / EMOTE, etc. */
  itemType: string
  /** Quantity */
  quantity: number
  /** Fulfillment source */
  fulfillmentSource?: string
  media?: {
    iconUrl?: string
    splashImage?: string
  }
  localizations?: {
    title?: string
    details?: string
  }
}

/** Selection strategy: choose N of M */
export interface RewardSelectionStrategyConfig {
  /** Max selections allowed */
  maxSelectionsAllowed: number
  /** Min selections required */
  minSelectionsAllowed: number
}

/** Reward group - rewardGroup */
export interface RewardGroup {
  id: string
  active: boolean
  productId: string
  rewardStrategy: string
  celebrationType: string
  childRewardGroupIds: string[]
  rewards: RewardItem[]
  /** null means granted directly (no selection needed); non-null means pick one of several / choose N of M */
  selectionStrategyConfig: RewardSelectionStrategyConfig | null
  localizations?: {
    title?: string
    description?: string
  }
  media?: Record<string, unknown>
  types: string[]
}

/** Grant info - grant.info */
export interface RewardGrantInfo {
  /** Grant id; the grantId needed to claim/select */
  id: string
  granteeId: string
  rewardGroupId: string
  /** Status, e.g. PENDING_SELECTION, SELECTED, GRANTED, etc. */
  status: string
  viewed: boolean
  dateCreated: string
  selectedIds: string[]
  grantElements: unknown[]
}

/** One reward grant - GET /lol-rewards/v1/grants */
export interface RewardsGrant {
  info: RewardGrantInfo
  rewardGroup: RewardGroup
}
