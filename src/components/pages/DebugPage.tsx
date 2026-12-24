import { useState, useRef, useEffect } from 'react'
import { SettingCard, SettingGroup } from '@/components/ui/SettingCard'
import { SonaButton } from '@/components/ui/SonaButton'
import { SonaInput } from '@/components/ui/SonaInput'
import { SonaSelect } from '@/components/ui/SonaSelect'
import { GameAnalysisModal } from '@/components/ui/GameAnalysisModal'
import type { GameAnalysisModalProps } from '@/components/ui/GameAnalysisModal'
import { store } from '@/lib/store'
import { lcu, SGP_SERVERS } from '@/lib/lcu'
import { aramggApi } from '@/lib/aramgg-api'
import { searchChampions, type ChampionInfo, getChampionBalanceMeta, getAllChampionBalances } from '@/lib/assets'
import { openOpggBuildRecommendationDebugPanel } from '@/lib/features/opgg-build-recommendation'
import { opggApi } from '@/lib/opgg-api'
import { getPluginAssetsFolderPath, resolvePluginAssetUrl } from '@/lib/plugin-resolver'
import { uploadImageToHostingServiceForDebug } from '@/lib/image-hosting-service'
import {
  decodeSonaStatusPayload,
  stripAvatarStatusPayload,
} from '@/lib/features/beautify-client/avatar-status-sync'
import { logger } from '@/index'
import { useI18n } from '@/i18n'
import '@/styles/SettingsPage.css'

export function DebugPage() {
  const { t } = useI18n()
  const [output, setOutput] = useState('')
  const [gameId, setGameId] = useState('')
  const [puuid, setPuuid] = useState('')
  const [chatMsg, setChatMsg] = useState('')
  const [chatMsgType, setChatMsgType] = useState('celebration')
  const [riotId, setRiotId] = useState('')
  const [skinId, setSkinId] = useState('')
  const [lobbyQueueId, setLobbyQueueId] = useState('')
  const [corsTestUrl, setCorsTestUrl] = useState('')
  const [imageHostingAssetPath, setImageHostingAssetPath] = useState('')
  const [champSearch, setChampSearch] = useState('')
  const [champSuggestions, setChampSuggestions] = useState<ChampionInfo[]>([])
  const [showChampSuggestions, setShowChampSuggestions] = useState(false)
  const [selectedChampId, setSelectedChampId] = useState(0)
  const [gameAnalysisOpen, setGameAnalysisOpen] = useState(false)
  const [beautifyImagePreview, setBeautifyImagePreview] = useState<{
    src: string
    name: string
    type: string
    size: number
  } | null>(null)
  const champRef = useRef<HTMLDivElement>(null)
  const opggPanelButtonRef = useRef<HTMLDivElement>(null)
  const beautifyImageInputRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    const handler = (e: MouseEvent) => {
      if (champRef.current && !champRef.current.contains(e.target as Node)) setShowChampSuggestions(false)
    }
    document.addEventListener('mousedown', handler)
    return () => document.removeEventListener('mousedown', handler)
  }, [])


  const runAndLog = async (label: string, fn: () => Promise<unknown>) => {
    setOutput(`⏳ ${label}...`)
    try {
      const result = await fn()
      logger.info('%s ↓ \n%o', label, result)
      const text = JSON.stringify(result, null, 2)
      setOutput(`✅ ${label}\n${text}`)
    } catch (err) {
      setOutput(`❌ ${label}\n${String(err)}`)
    }
  }

  const formatBytes = (bytes: number) => {
    if (bytes < 1024) return `${bytes} B`
    if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
    return `${(bytes / 1024 / 1024).toFixed(2)} MB`
  }

  const handleBeautifyImageSelected = (file: File | null) => {
    if (!file) return
    if (!file.type.startsWith('image/')) {
      setOutput(`❌ Please choose an image file; current file type: ${file.type || 'unknown'}`)
      return
    }

    const reader = new FileReader()
    reader.onload = () => {
      if (typeof reader.result !== 'string') {
        setOutput('❌ Failed to read image: FileReader did not return a usable Data URL')
        return
      }

      setBeautifyImagePreview({
        src: reader.result,
        name: file.name,
        type: file.type,
        size: file.size,
      })
      setOutput(`✅ Image loaded\n${file.name}\n${file.type} · ${formatBytes(file.size)}`)
    }
    reader.onerror = () => {
      setOutput(`❌ Failed to read image\n${reader.error?.message ?? 'unknown error'}`)
    }
    reader.readAsDataURL(file)
  }

  const testImageHostingUpload = async () => {
    const assetPath = imageHostingAssetPath.trim()
    if (!assetPath) throw new Error('Enter the relative path of an image in the assets directory')

    const assetUrl = resolvePluginAssetUrl(assetPath)
    console.info('[Sona][ImageHosting] Reading plugin asset', { source: 'plugin-assets' })

    try {
      const response = await fetch(assetUrl)
      if (!response.ok) {
        throw new Error(`Failed to read plugin asset: ${response.status} ${response.statusText}`)
      }

      const image = await response.blob()
      const fileName = assetPath.replace(/\\/g, '/').split('/').filter(Boolean).at(-1) || 'sona-debug-image.png'
      if (!image.type.startsWith('image/')) {
        console.warn('[Sona][ImageHosting] Asset response is not image/*; continuing the test by file extension', {
          responseContentType: image.type || '(empty)',
        })
      }

      return await uploadImageToHostingServiceForDebug(image, fileName)
    } catch (err) {
      console.error('[Sona][ImageHosting] Upload pipeline failed', err)
      throw err
    }
  }

  const testOpggConnectivity = async () => {
    const url = 'https://lol-api-champion.op.gg/api/global/champions/ranked/versions'
    const startedAt = performance.now()
    const controller = new AbortController()
    const timer = window.setTimeout(() => controller.abort(), 10000)

    try {
      const resp = await fetch(url, {
        method: 'GET',
        mode: 'cors',
        headers: {
          Accept: 'application/json',
        },
        signal: controller.signal,
      })
      const elapsedMs = Math.round(performance.now() - startedAt)
      const contentType = resp.headers.get('content-type') ?? ''
      const bodyText = await resp.text()
      let body: unknown = bodyText

      try {
        body = bodyText ? JSON.parse(bodyText) : null
      } catch {
        body = bodyText.slice(0, 500)
      }

      return {
        url,
        ok: resp.ok,
        status: resp.status,
        statusText: resp.statusText,
        contentType,
        elapsedMs,
        dataPreview: Array.isArray(body) ? body.slice(0, 8) : body,
      }
    } catch (err) {
      const elapsedMs = Math.round(performance.now() - startedAt)
      const message = err instanceof Error ? err.message : String(err)
      return {
        url,
        ok: false,
        elapsedMs,
        error: message,
        hint: message.includes('abort')
          ? 'Request timed out. The network may be unreachable, or the client environment blocked the external request.'
          : 'If you see Failed to fetch / NetworkError here and CORS appears in the DevTools Console, the Pengu injected page cannot directly request the OP.GG API.',
      }
    } finally {
      window.clearTimeout(timer)
    }
  }

  const fetchOpggJson = async (path: string, params?: Record<string, string | number | undefined>) => {
    const url = new URL(`https://lol-api-champion.op.gg${path}`)
    Object.entries(params ?? {}).forEach(([key, value]) => {
      if (value != null && value !== '') url.searchParams.set(key, String(value))
    })

    const startedAt = performance.now()
    const controller = new AbortController()
    const timer = window.setTimeout(() => controller.abort(), 10000)

    try {
      const resp = await fetch(url.toString(), {
        method: 'GET',
        mode: 'cors',
        headers: { Accept: 'application/json' },
        signal: controller.signal,
      })
      const elapsedMs = Math.round(performance.now() - startedAt)
      const text = await resp.text()
      let body: unknown = text
      try {
        body = text ? JSON.parse(text) : null
      } catch {
        body = text.slice(0, 1000)
      }

      return {
        url: url.toString(),
        ok: resp.ok,
        status: resp.status,
        statusText: resp.statusText,
        elapsedMs,
        contentType: resp.headers.get('content-type') ?? '',
        dataPreview: Array.isArray(body) ? body.slice(0, 10) : body,
      }
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err)
      return {
        url: url.toString(),
        ok: false,
        elapsedMs: Math.round(performance.now() - startedAt),
        error: message,
        hint: message.includes('abort')
          ? 'Request timed out. The network may be unreachable, or the client environment blocked the external request.'
          : 'If you see Failed to fetch / NetworkError here and CORS appears in the DevTools Console, the current injected page cannot directly request the OP.GG API.',
      }
    } finally {
      window.clearTimeout(timer)
    }
  }

  const fetchCorsTestUrl = async () => {
    const rawUrl = corsTestUrl.trim()
    if (!rawUrl) throw new Error('Enter the URL to test')

    const url = new URL(rawUrl)
    const startedAt = performance.now()
    const controller = new AbortController()
    const timer = window.setTimeout(() => controller.abort(), 10000)

    try {
      const resp = await fetch(url.toString(), {
        method: 'GET',
        mode: 'cors',
        headers: { Accept: '*/*' },
        signal: controller.signal,
      })
      const text = await resp.text()
      let body: unknown = text
      try {
        body = text ? JSON.parse(text) : null
      } catch {
        body = text
      }

      return {
        url: url.toString(),
        ok: resp.ok,
        status: resp.status,
        statusText: resp.statusText,
        elapsedMs: Math.round(performance.now() - startedAt),
        contentType: resp.headers.get('content-type') ?? '',
        body,
      }
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err)
      return {
        url: url.toString(),
        ok: false,
        elapsedMs: Math.round(performance.now() - startedAt),
        error: message,
        hint: message.includes('abort')
          ? 'Request timed out. The network may be unreachable, or the target site is responding too slowly.'
          : 'If you see Failed to fetch / NetworkError here and CORS appears in the DevTools Console, the current injected page cannot make cross-origin requests to this URL directly.',
      }
    } finally {
      window.clearTimeout(timer)
    }
  }

  const fetchAramggAugmentsStats = async () => {
    return aramggApi.getAugmentsStatsRaw()
  }

  const fetchAramggMayhemAugmentsZhCn = async () => {
    return aramggApi.getMayhemAugmentsZhCn()
  }

  const readFetchBody = async (resp: Response) => {
    const text = await resp.text()
    try {
      return text ? JSON.parse(text) : null
    } catch {
      return text
    }
  }

  const previewToken = (token: string) => {
    return token.length > 24 ? `${token.slice(0, 12)}...${token.slice(-8)}` : token
  }

  const normalizeTokenPayload = (payload: unknown): string => {
    if (typeof payload === 'string') return payload.trim().replace(/^"|"$/g, '')
    if (!payload || typeof payload !== 'object') return ''

    const record = payload as Record<string, unknown>
    const candidates = [
      record.accessToken,
      record.access_token,
      record.token,
      record.idToken,
      record.id_token,
    ]

    return candidates.find((value): value is string => typeof value === 'string' && value.length > 0) ?? ''
  }

  const collectTokenFromPayload = (tokens: Array<Record<string, unknown>>, source: string, payload: unknown) => {
    const pushToken = (tokenType: string, value: unknown) => {
      if (typeof value !== 'string' || !value.trim()) return
      const token = value.trim().replace(/^"|"$/g, '')
      if (!token || tokens.some((item) => item.token === token)) return
      tokens.push({
        source,
        tokenType,
        token,
        tokenPreview: previewToken(token),
        length: token.length,
      })
    }

    if (typeof payload === 'string') {
      pushToken('raw', payload)
      return
    }
    if (!payload || typeof payload !== 'object') return

    const record = payload as Record<string, unknown>
    pushToken('accessToken', record.accessToken)
    pushToken('access_token', record.access_token)
    pushToken('token', record.token)
    pushToken('idToken', record.idToken)
    pushToken('id_token', record.id_token)
  }

  const fetchLocalAuthPayload = async (endpoint: string) => {
    const resp = await fetch(endpoint)
    const body = await readFetchBody(resp)

    return {
      endpoint,
      ok: resp.ok,
      status: resp.status,
      statusText: resp.statusText,
      body,
    }
  }

  const fetchRsoAccessToken = async () => {
    const resp = await fetch('/lol-rso-auth/v1/authorization/access-token')
    const body = await readFetchBody(resp)

    return {
      ok: resp.ok,
      status: resp.status,
      statusText: resp.statusText,
      token: resp.ok ? normalizeTokenPayload(body) : '',
      bodyPreview: resp.ok ? undefined : body,
    }
  }

  const fetchRiotUserinfoWithToken = async (source: string, token: string) => {
    if (!token) {
      return { source, ok: false, error: 'No usable token obtained' }
    }

    const startedAt = performance.now()
    const controller = new AbortController()
    const timer = window.setTimeout(() => controller.abort(), 10000)

    try {
      const resp = await fetch('https://auth.riotgames.com/userinfo', {
        method: 'GET',
        mode: 'cors',
        headers: {
          Authorization: `Bearer ${token}`,
          Accept: 'application/json',
        },
        signal: controller.signal,
      })
      const body = await readFetchBody(resp)

      return {
        source,
        ok: resp.ok,
        status: resp.status,
        statusText: resp.statusText,
        elapsedMs: Math.round(performance.now() - startedAt),
        tokenPreview: previewToken(token),
        body,
      }
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err)
      return {
        source,
        ok: false,
        elapsedMs: Math.round(performance.now() - startedAt),
        tokenPreview: previewToken(token),
        error: message,
        hint: message.includes('abort')
          ? 'Request timed out.'
          : 'If this is Failed to fetch / NetworkError, CORS or the client environment may be blocking direct requests to auth.riotgames.com.',
      }
    } finally {
      window.clearTimeout(timer)
    }
  }

  const collectUserinfoTokenCandidates = async () => {
    const tokens: Array<Record<string, unknown>> = []
    const endpoints = [
      '/lol-rso-auth/v1/authorization/access-token',
      '/lol-rso-auth/v1/authorization/id-token',
      '/lol-rso-auth/v1/authorization',
      '/lol-league-session/v1/league-session-token',
      '/entitlements/v1/token',
    ]

    const localResults = await Promise.all(
      endpoints.map((endpoint) => fetchLocalAuthPayload(endpoint)
        .then((result) => {
          collectTokenFromPayload(tokens, endpoint, result.body)
          return {
            endpoint,
            ok: result.ok,
            status: result.status,
            statusText: result.statusText,
          }
        })
        .catch((err) => ({
          endpoint,
          ok: false,
          error: err instanceof Error ? err.message : String(err),
        }))),
    )

    return {
      tips: [
        'These tokens are for local debugging only; do not share them with anyone.',
        'Prefer putting the token from /lol-rso-auth/v1/authorization/access-token into test/riot-userinfo.mjs for testing.',
        'If the Vercel/Node script returns 200, server-side auth can later use the corresponding token to request Riot UserInfo.',
      ],
      localResults,
      tokens,
    }
  }

  const testRiotUserinfoAuth = async () => {
    const result: Record<string, unknown> = {}

    const [entitlementsToken, rsoTokenResult, localUserinfoResult] = await Promise.all([
      lcu.getEntitlementsToken().catch((err) => ({
        error: err instanceof Error ? err.message : String(err),
        accessToken: '',
      })),
      fetchRsoAccessToken().catch((err) => ({
        ok: false,
        status: 0,
        statusText: '',
        token: '',
        bodyPreview: err instanceof Error ? err.message : String(err),
      })),
      fetch('/lol-rso-auth/v1/authorization/userinfo')
        .then(async (resp) => ({
          ok: resp.ok,
          status: resp.status,
          statusText: resp.statusText,
          body: await readFetchBody(resp),
        }))
        .catch((err) => ({
          ok: false,
          error: err instanceof Error ? err.message : String(err),
        })),
    ])

    const entitlementsAccessToken = 'accessToken' in entitlementsToken ? entitlementsToken.accessToken : ''
    const rsoAccessToken = rsoTokenResult.token

    result.localLcuUserinfo = localUserinfoResult
    result.entitlementsAccessToken = entitlementsAccessToken
      ? { tokenPreview: previewToken(entitlementsAccessToken), subject: 'subject' in entitlementsToken ? entitlementsToken.subject : undefined }
      : entitlementsToken
    result.rsoAccessToken = {
      ok: rsoTokenResult.ok,
      status: rsoTokenResult.status,
      statusText: rsoTokenResult.statusText,
      tokenPreview: rsoAccessToken ? previewToken(rsoAccessToken) : '',
      bodyPreview: rsoTokenResult.bodyPreview,
    }
    result.officialUserinfoWithEntitlementsToken = await fetchRiotUserinfoWithToken('entitlements.accessToken', entitlementsAccessToken)
    result.officialUserinfoWithRsoToken = await fetchRiotUserinfoWithToken('rso.authorization.access-token', rsoAccessToken)

    return result
  }

  const fetchOpggDebugBuildData = async () => {
    const championId = await getOpggDebugChampionId()
    const mode = 'ranked'
    const position = 'mid'
    const tier = 'platinum_plus'
    const champion = await opggApi.getChampion({
      id: championId,
      region: 'global',
      mode,
      position,
      tier,
    })
    const data = champion.data

    return {
      request: {
        championId,
        region: 'global',
        mode,
        position,
        tier,
        version: champion.meta.version,
      },
      summary: data.summary,
      starter_items: data.starter_items ?? [],
      boots: data.boots ?? [],
      core_items: data.core_items ?? [],
      prism_items: 'prism_items' in data ? data.prism_items : [],
      last_items: data.last_items ?? [],
      raw: champion,
    }
  }

  const fetchRegaliaBanners = async () => {
    const inventory = await lcu.getRegaliaBannerInventory()

    const banners = inventory.flatMap((entry, groupIndex) => {
      return (entry.items ?? []).map((item) => ({
        groupIndex,
        id: String(item.id),
        idSecondary: item.idSecondary,
        name: item.localizedName || `Banner ${item.id}`,
        assetPath: item.assetPath,
        regaliaType: item.regaliaType,
        isSelectable: item.isSelectable,
        isTencentOnly: item.isTencentOnly,
        isOwned: entry.isOwned,
        purchaseDate: entry.purchaseDate ?? '',
      }))
    })

    return {
      total: banners.length,
      owned: banners.filter((banner) => banner.isOwned).length,
      groups: inventory.length,
      banners,
      raw: inventory,
    }
  }

  const inspectOnlineFriendStatusMessages = async () => {
    const [me, friends] = await Promise.all([
      lcu.getChatMe(),
      lcu.getFriends(),
    ])

    const inspectStatusMessage = (statusMessage: string | null | undefined) => {
      const source = statusMessage ?? ''
      const parsedPayload = decodeSonaStatusPayload(source)

      return {
        statusMessage: source,
        statusMessageLength: source.length,
        visibleStatusMessage: stripAvatarStatusPayload(source),
        parsed: parsedPayload != null,
        parsedPayload,
      }
    }

    const onlineFriends = friends
      .filter((friend) => friend.availability !== 'offline')
      .map((friend) => ({
        gameName: friend.gameName,
        gameTag: friend.gameTag,
        riotId: friend.gameTag ? `${friend.gameName}#${friend.gameTag}` : friend.gameName,
        puuid: friend.puuid,
        friendId: friend.id,
        summonerId: friend.summonerId,
        availability: friend.availability,
        product: friend.product,
        ...inspectStatusMessage(friend.statusMessage),
      }))

    const result = {
      summary: {
        totalFriends: friends.length,
        nonOfflineFriends: onlineFriends.length,
        parsedFriends: onlineFriends.filter((friend) => friend.parsed).length,
      },
      self: {
        gameName: me.gameName,
        gameTag: me.gameTag,
        riotId: me.gameTag ? `${me.gameName}#${me.gameTag}` : me.gameName,
        puuid: me.puuid,
        summonerId: me.summonerId,
        availability: me.availability,
        ...inspectStatusMessage(me.statusMessage),
      },
      friends: onlineFriends,
    }

    console.info('[Sona][StatusMessageDebug] Status message parse results for self and non-offline friends\n%s', JSON.stringify(result, null, 2))
    return result
  }

  const getOpggDebugChampionId = async () => {
    if (selectedChampId > 0) return selectedChampId
    try {
      const session = await lcu.getChampSelectSession()
      const local = session.myTeam.find((player) => player.cellId === session.localPlayerCellId)
      if (local?.championId) return local.championId
    } catch {
      // ignore
    }
    return 68
  }

  const testChampSelectDodgeViaQuitV2 = async () => {
    const phase = await lcu.getGameflowPhase()
    logger.info('[Sona][DodgeDebug] Current Gameflow phase: %s', phase)

    if (phase !== 'ChampSelect') {
      throw new Error(`Current phase is ${phase}; dodge requests are only allowed during ChampSelect`)
    }

    const endpoint = '/lol-login/v1/session/invoke (lcdsServiceProxy → teambuilder-draft.quitV2)'
    logger.info('[Sona][DodgeDebug] About to call %s', endpoint)
    const response = await lcu.dodgeChampSelectViaQuitV2()
    const result = {
      success: true,
      phase,
      endpoint,
      response: response ?? null,
    }
    logger.info('[Sona][DodgeDebug] quitV2 request complete ↓\n%o', result)
    return result
  }

  return (
    <div className="sona-settings">
      <h2 className="sona-settings-title">{t('debug.title')}</h2>

      <SettingGroup title={t('debug.group.beautify')}>
        <p className="sona-subtitle">
          {t('debug.beautify.description')}
        </p>
        <input
          ref={beautifyImageInputRef}
          type="file"
          accept="image/*"
          style={{ display: 'none' }}
          onChange={(event) => {
            handleBeautifyImageSelected(event.currentTarget.files?.[0] ?? null)
            event.currentTarget.value = ''
          }}
        />
        <div className="sona-debug-actions">
          <SonaButton variant="primary" onClick={() => beautifyImageInputRef.current?.click()}>
            {t('debug.beautify.chooseImage')}
          </SonaButton>
          <SonaButton onClick={() => window.openPluginsFolder(getPluginAssetsFolderPath())}>
            {t('beautify.assets.openFolder')}
          </SonaButton>
          {beautifyImagePreview && (
            <SonaButton variant="secondary" onClick={() => setBeautifyImagePreview(null)}>
              {t('debug.beautify.clearPreview')}
            </SonaButton>
          )}
        </div>
        {beautifyImagePreview && (
          <div className="sona-debug-image-preview">
            <div className="sona-debug-image-meta">
              {beautifyImagePreview.name} · {beautifyImagePreview.type} · {formatBytes(beautifyImagePreview.size)}
            </div>
            <img src={beautifyImagePreview.src} alt={t('debug.beautify.chooseImage')} />
          </div>
        )}
        <p className="sona-subtitle" style={{ marginTop: 14 }}>
          Image hosting pipeline test: enter a relative image path under the assets directory; the console prints redacted step-by-step output.
        </p>
        <div className="sona-debug-actions" style={{ alignItems: 'center', gap: 8 }}>
          <div style={{ flex: 1, minWidth: 280 }}>
            <SonaInput
              value={imageHostingAssetPath}
              onChange={setImageHostingAssetPath}
              placeholder="e.g. test/avatar.png or assets/test/avatar.png"
              onKeyDown={(event) => {
                if (event.key === 'Enter') {
                  void runAndLog('Image hosting upload test', testImageHostingUpload)
                }
              }}
            />
          </div>
          <SonaButton
            variant="primary"
            onClick={() => runAndLog('Image hosting upload test', testImageHostingUpload)}
          >
            Upload to image host
          </SonaButton>
        </div>
      </SettingGroup>

      <SettingGroup title={t('debug.group.lcu')}>
        <div className="sona-debug-actions">
          <SonaButton onClick={() => runAndLog('Get summoner info', () => lcu.getSummonerInfo())}>
            {t('debug.action.summonerInfo')}
          </SonaButton>
          <SonaButton onClick={() => runAndLog('Get online status', () => lcu.getChatMe())}>
            {t('debug.action.chatMe')}
          </SonaButton>
          <SonaButton
            variant="primary"
            onClick={() => runAndLog('Parse status messages for self and non-offline friends', inspectOnlineFriendStatusMessages)}
          >
            Inspect status message JSON
          </SonaButton>
          <SonaButton onClick={() => runAndLog('Get gameflow', () => lcu.getGameflowPhase())}>
            {t('debug.action.gameflow')}
          </SonaButton>
          <SonaButton onClick={() => runAndLog('Get chat conversations', () => lcu.getChatConversations())}>
            {t('debug.action.chatSessions')}
          </SonaButton>
          <SonaButton onClick={() => runAndLog('Banner inventory (REGALIA_BANNER)', fetchRegaliaBanners)}>
            {t('debug.action.bannerInventory')}
          </SonaButton>
        </div>
      </SettingGroup>

      <SettingGroup title={t('debug.group.champSelect')}>
        <div className="sona-debug-actions">
          <SonaButton onClick={() => runAndLog('ARAM reroll', () => lcu.reroll())}>
            {t('debug.action.reroll')}
          </SonaButton>
          <SonaButton onClick={() => runAndLog('Champion select session', () => lcu.getChampSelectSession())}>
            {t('debug.action.champSession')}
          </SonaButton>
          <SonaButton onClick={() => runAndLog('GameFlow Session', () => lcu.getGameflowSession())}>
            GameFlow Session
          </SonaButton>
          <SonaButton onClick={() => runAndLog('Bench champions', () => lcu.getBenchChampions())}>
            {t('debug.action.bench')}
          </SonaButton>
          <SonaButton onClick={() => runAndLog('Pickable champions', () => lcu.getPickableChampionIds())}>
            {t('debug.action.pickable')}
          </SonaButton>
          <SonaButton variant="secondary" onClick={() => {
            if (!window.confirm(t('debug.confirm.dodgeQuitV2'))) {
              setOutput('Canceled quitV2 dodge test')
              return
            }
            void runAndLog('quitV2 dodge test', testChampSelectDodgeViaQuitV2)
          }}>
            {t('debug.action.dodgeQuitV2')}
          </SonaButton>
        </div>
        <p className="sona-subtitle">{t('debug.hint.dodgeQuitV2')}</p>
        <p className="sona-subtitle">{t('debug.hint.benchSlots')}</p>
        <div className="sona-debug-actions">
          {Array.from({ length: 10 }, (_, i) => (
            <SonaButton key={i} style={{ minWidth: 40, padding: '6px 0' }} onClick={() => runAndLog(`Bench swap (slot ${i + 1})`, async () => {
              const bench = await lcu.getBenchChampions()
              if (i >= bench.length) throw new Error(`Slot ${i + 1} does not exist; the current bench has ${bench.length} champions`)
              const target = bench[i]
              logger.info('Attempting to swap slot %d → championId: %d', i + 1, target.championId)
              return lcu.benchSwap(target.championId)
            })}>
              {i + 1}
            </SonaButton>
          ))}
        </div>
      </SettingGroup>

      <SettingGroup title={t('debug.group.lookup')}>
        <div className="sona-debug-actions" style={{ alignItems: 'flex-end', gap: 8 }}>
          <div style={{ flex: 1 }}>
            <SonaInput
              value={riotId}
              onChange={setRiotId}
              placeholder={t('debug.placeholder.riotId')}
            />
          </div>
          <SonaButton onClick={() => {
            const parts = riotId.trim().split('#')
            if (parts.length !== 2 || !parts[0] || !parts[1]) { setOutput('❌ Format: Name#Tag'); return }
            runAndLog(`Query summoner ${riotId}`, () => lcu.getSummonerByRiotId(parts[0], parts[1]))
          }}>
            {t('debug.action.queryPuuid')}
          </SonaButton>
          <SonaButton onClick={() => {
            const parts = riotId.trim().split('#')
            if (parts.length !== 2 || !parts[0] || !parts[1]) { setOutput('❌ Format: Name#Tag'); return }
            runAndLog(`Resolve puuid across regions ${riotId}`, async () => {
              const resolved = await lcu.resolveSummonerPuuidByRiotId(parts[0], parts[1])
              return resolved ? { riotId, puuid: resolved } : `❌ Not found (including CN server cross-region search): ${riotId}`
            })
          }}>
            Resolve puuid across regions
          </SonaButton>
        </div>
      </SettingGroup>

      <SettingGroup title={t('debug.group.matchHistory')}>
        <div className="sona-debug-actions">
          <SonaButton variant="primary" onClick={() => runAndLog('Greedily fetch 100 matches', async () => {
            const me = await lcu.getSummonerInfo()
            const puuid = me.puuid
            if (!puuid) return '❌ Unable to get PUUID'

            const page = await lcu.getMatchHistory(puuid, 0, 99)
            const games = page.games?.games || []
            return { total: games.length, games }
          })}>
            Greedy match fetch (100 games)
          </SonaButton>
          <SonaButton onClick={() => runAndLog('Recently played with', () => lcu.getRecentlyPlayedSummoners())}>
            Recent teammates
          </SonaButton>
        </div>
        <div className="sona-debug-actions" style={{ marginTop: 8, alignItems: 'flex-end', gap: 8 }}>
          <div style={{ flex: 1 }}>
            <SonaInput
              value={puuid}
              onChange={setPuuid}
              placeholder={t('debug.placeholder.puuid')}
            />
          </div>
          <SonaButton onClick={() => {
            if (!puuid.trim()) { setOutput('❌ Please enter a PUUID'); return }
            runAndLog(`Match history (${puuid.slice(0, 8)}...)`, () => lcu.getMatchHistory(puuid.trim()))
          }}>
            {t('debug.action.queryMatch')}
          </SonaButton>
        </div>
        <div className="sona-debug-actions" style={{ marginTop: 8, alignItems: 'flex-end', gap: 8 }}>
          <div style={{ flex: 1 }}>
            <SonaInput
              value={gameId}
              onChange={setGameId}
              placeholder={t('debug.placeholder.gameId')}
            />
          </div>
          <SonaButton onClick={() => {
            const id = Number(gameId)
            if (!id) { setOutput('❌ Please enter a valid Game ID'); return }
            runAndLog(`Match detail #${id}`, () => lcu.getMatchDetail(id))
          }}>
            {t('debug.action.matchDetail')}
          </SonaButton>
          <SonaButton onClick={() => {
            const id = Number(gameId)
            if (!id) { setOutput('❌ Please enter a valid Game ID'); return }
            runAndLog(`Timeline #${id}`, () => lcu.getMatchTimeline(id))
          }}>
            {t('debug.action.timeline')}
          </SonaButton>
        </div>
      </SettingGroup>

      <SettingGroup title={t('debug.group.auth')}>
        <p className="sona-subtitle">
          {t('debug.hint.auth')}
        </p>
        <div className="sona-debug-actions">
          <SonaButton variant="primary" onClick={() => runAndLog('Entitlements Token', () => lcu.getEntitlementsToken())}>
            Get Entitlements Token
          </SonaButton>
          <SonaButton onClick={() => runAndLog('League Session Token', () => lcu.getLeagueSessionToken())}>
            Get Session Token
          </SonaButton>
          <SonaButton onClick={() => runAndLog('Collect UserInfo token candidates', collectUserinfoTokenCandidates)}>
            Collect UserInfo Token
          </SonaButton>
          <SonaButton variant="primary" onClick={() => runAndLog('Riot UserInfo auth test', testRiotUserinfoAuth)}>
            Test UserInfo auth
          </SonaButton>
          <SonaButton onClick={() => runAndLog('SGP Server ID (parsed from issuer)', () => lcu.getSgpServerId())}>
            Resolve SGP Server ID
          </SonaButton>
        </div>
        <div className="sona-debug-actions" style={{ marginTop: 8 }}>
          <SonaButton onClick={() => runAndLog('SGP direct: own match history', async () => {
            const [tokenRes, me, sgpServerId] = await Promise.all([
              lcu.getEntitlementsToken(),
              lcu.getSummonerInfo(),
              lcu.getSgpServerId(),
            ])
            const sgpServer = SGP_SERVERS[sgpServerId.toUpperCase()]
            const baseUrl = sgpServer?.matchHistory
            if (!baseUrl) {
              return { error: `Unknown SGP server ID: ${sgpServerId}`, issuer: tokenRes.issuer, sgpServerId }
            }
            const url = `${baseUrl}/match-history-query/v1/products/lol/player/${me.puuid}/SUMMARY?startIndex=0&count=10`
            const result: Record<string, unknown> = {
              sgpServerId,
              baseUrl,
              puuid: me.puuid,
              requestUrl: url,
              tokenPreview: tokenRes.accessToken?.slice(0, 40) + '...',
            }
            try {
              const resp = await fetch(url, {
                headers: {
                  'Authorization': `Bearer ${tokenRes.accessToken}`,
                  'User-Agent': 'LeagueOfLegendsClient/14.13.596.7996 (rcp-be-lol-match-history)',
                },
              })
              result.status = resp.status
              result.statusText = resp.statusText
              result.ok = resp.ok
              if (resp.ok) {
                const data = await resp.json()
                result.dataPreview = data
              } else {
                result.errorBody = await resp.text().catch(() => '')
              }
            } catch (err: unknown) {
              result.fetchError = err instanceof Error ? err.message : String(err)
              result.hint = 'If you see a CORS/Network error, the CEF browser blocked the cross-origin request, so direct SGP requests will not work'
            }
            return result
          })}>
            SGP direct: own match history
          </SonaButton>
        </div>
      </SettingGroup>

      <SettingGroup title={t('debug.group.opgg')}>
        <p className="sona-subtitle">
          {t('debug.hint.opgg')}
        </p>
        <div className="sona-debug-actions" style={{ alignItems: 'center', gap: 8 }}>
          <div style={{ flex: 1 }}>
            <SonaInput
              value={corsTestUrl}
              onChange={setCorsTestUrl}
              placeholder={t('debug.placeholder.corsUrl')}
            />
          </div>
          <SonaButton variant="primary" onClick={() => runAndLog('Cross-origin GET test', fetchCorsTestUrl)}>
            GET test
          </SonaButton>
        </div>
        <div className="sona-debug-actions">
          <SonaButton variant="primary" onClick={() => runAndLog('OP.GG versions endpoint connectivity', testOpggConnectivity)}>
            Test OP.GG API
          </SonaButton>
          <SonaButton onClick={() => runAndLog('OP.GG ranked versions', () =>
            fetchOpggJson('/api/global/champions/ranked/versions')
          )}>
            Ranked versions
          </SonaButton>
          <SonaButton onClick={() => runAndLog('OP.GG ranked champion list', () =>
            fetchOpggJson('/api/global/champions/ranked', { tier: 'platinum_plus' })
          )}>
            Ranked list
          </SonaButton>
        </div>
        <div className="sona-debug-actions" style={{ marginTop: 8 }}>
          <SonaButton onClick={() => runAndLog('OP.GG single champion ranked', async () => {
            const id = await getOpggDebugChampionId()
            return fetchOpggJson(`/api/global/champions/ranked/${id}/mid`, { tier: 'platinum_plus' })
          })}>
            Single champion ranked
          </SonaButton>
          <SonaButton variant="primary" onClick={() => runAndLog('OP.GG build fields ranked/mid', fetchOpggDebugBuildData)}>
            Build fields
          </SonaButton>
          <SonaButton onClick={() => runAndLog('OP.GG single champion ARAM', async () => {
            const id = await getOpggDebugChampionId()
            return fetchOpggJson(`/api/global/champions/aram/${id}/none`, { tier: 'platinum_plus' })
          })}>
            Single champion ARAM
          </SonaButton>
          <SonaButton onClick={() => runAndLog('OP.GG single champion Arena', async () => {
            const id = await getOpggDebugChampionId()
            return fetchOpggJson(`/api/global/champions/arena/${id}`, { tier: 'all' })
          })}>
            Single champion Arena
          </SonaButton>
          <SonaButton onClick={() => runAndLog('OP.GG ARAM Balance', () =>
            fetchOpggJson('/api/contents/aram-balance')
          )}>
            ARAM Balance
          </SonaButton>
          <SonaButton onClick={() => runAndLog('ARAMGG Hextech raw stats', fetchAramggAugmentsStats)}>
            ARAMGG Hextech stats
          </SonaButton>
          <SonaButton onClick={() => runAndLog('ARAMGG Hextech CN info', fetchAramggMayhemAugmentsZhCn)}>
            ARAMGG Hextech CN
          </SonaButton>
          <div ref={opggPanelButtonRef} style={{ display: 'inline-block' }}>
            <SonaButton onClick={async () => {
              const anchor = opggPanelButtonRef.current
              if (!anchor) return

              try {
                const id = await getOpggDebugChampionId()
                await openOpggBuildRecommendationDebugPanel(anchor, id)
                setOutput(`✅ Opened OP.GG build recommendation panel\nchampionId=${id} · KIWI · queueId=3100`)
              } catch (err) {
                setOutput(`❌ Failed to open OP.GG build recommendation panel\n${err instanceof Error ? err.message : String(err)}`)
              }
            }}>
              Open build recommendation panel
            </SonaButton>
          </div>
          <SonaButton onClick={async () => {
            const anchor = opggPanelButtonRef.current
            if (!anchor) return

            try {
              const id = await getOpggDebugChampionId()
              await openOpggBuildRecommendationDebugPanel(anchor, id, {
                queueId: 420,
                gameMode: 'CLASSIC',
                position: 'mid',
              })
              setOutput(`✅ Opened OP.GG build recommendation panel\nchampionId=${id} · ranked/mid · queueId=420`)
            } catch (err) {
              setOutput(`❌ Failed to open ranked build recommendation panel\n${err instanceof Error ? err.message : String(err)}`)
            }
          }}>
            Open ranked panel
          </SonaButton>
        </div>
        <p className="sona-subtitle">{t('debug.hint.opggChampion')}</p>
      </SettingGroup>

      <SettingGroup title={t('debug.group.chat')}>
        <p className="sona-subtitle">
          {t('debug.hint.chat')}
        </p>
        <div className="sona-debug-actions" style={{ gap: 8 }}>
          <div style={{ flex: 1 }}>
            <SonaInput
              value={chatMsg}
              onChange={setChatMsg}
              placeholder={t('debug.placeholder.chat')}
            />
          </div>
          <SonaSelect
            value={chatMsgType}
            onChange={setChatMsgType}
            options={[
              { value: 'chat', label: 'chat (visible to all)' },
              { value: 'celebration', label: 'celebration (self only)' },
              { value: 'system', label: 'system (self only)' },
              { value: 'information', label: 'information (self only)' },
            ]}
          />
          <SonaButton onClick={() => {
            if (!chatMsg.trim()) { setOutput('❌ Please enter a message'); return }
            runAndLog(`Send chat [${chatMsgType}] (${chatMsg.length} chars)`, () => lcu.sendChampSelectMessage(chatMsg, chatMsgType))
          }}>
            {t('debug.action.send')}
          </SonaButton>
        </div>
        <p className="sona-subtitle">{t('debug.label.charCount', { count: chatMsg.length })}</p>
      </SettingGroup>

      <SettingGroup title={t('debug.group.client')}>
        <div className="sona-debug-actions">
          <SonaButton onClick={() => window.openDevTools()}>
            {t('debug.action.openDevtools')}
          </SonaButton>
          <SonaButton onClick={() => window.openPluginsFolder()}>
            {t('debug.action.openPluginFolder')}
          </SonaButton>
          <SonaButton variant="secondary" onClick={() => window.reloadClient()}>
            {t('debug.action.reloadClient')}
          </SonaButton>
          <SonaButton onClick={() => setGameAnalysisOpen(true)}>
            {t('debug.action.gameAnalysis')}
          </SonaButton>
        </div>
      </SettingGroup>

      <SettingGroup title={t('debug.group.assets')}>
        <div className="sona-debug-actions">
          <SonaButton onClick={() => runAndLog('Item list (items.json)', () => lcu.getItems())}>
            Item icons
          </SonaButton>
          <SonaButton onClick={() => runAndLog('Summoner spells (summoner-spells.json)', () => lcu.getSummonerSpells())}>
            Spell icons
          </SonaButton>
          <SonaButton onClick={() => runAndLog('Champion summary (champion-summary.json)', () => lcu.getChampionSummary())}>
            Champion summary data
          </SonaButton>
        </div>
        <div className="sona-debug-actions" style={{ marginTop: 8, alignItems: 'flex-start', gap: 8 }}>
          <div style={{ flex: 1, position: 'relative' }} ref={champRef}>
            <SonaInput
              value={champSearch}
              onChange={(v) => {
                setChampSearch(v)
                const results = searchChampions(v)
                setChampSuggestions(results)
                setShowChampSuggestions(results.length > 0)
              }}
              placeholder={t('debug.placeholder.champion')}
            />
            {showChampSuggestions && champSuggestions.length > 0 && (
              <div className="sona-champ-suggest">
                {champSuggestions.map((c) => (
                  <button
                    key={c.id}
                    className="sona-champ-suggest-item"
                    type="button"
                    onClick={() => {
                      setChampSearch(`${c.title} ${c.name}`)
                      setSelectedChampId(c.id)
                      setShowChampSuggestions(false)
                    }}
                  >
                    <img className="sona-champ-suggest-icon" src={`/lol-game-data/assets/v1/champion-icons/${c.id}.png`} alt="" />
                    <span className="sona-champ-suggest-title">{c.title}</span>
                    <span className="sona-champ-suggest-name">{c.name}</span>
                  </button>
                ))}
              </div>
            )}
          </div>
          <SonaButton onClick={() => {
            if (!selectedChampId) { setOutput('❌ Please select a champion first'); return }
            runAndLog(`Full champion data #${selectedChampId}`, async () => {
              const res = await fetch(`/lol-game-data/assets/v1/champions/${selectedChampId}.json`); return res.json()
            })
          }}>
            {t('debug.action.fullChampionData')}
          </SonaButton>
        </div>
        <div className="sona-debug-actions" style={{ marginTop: 8 }}>
          <SonaButton onClick={() => runAndLog('Rune list (perks.json)', () => lcu.getPerks())}>
            Rune list
          </SonaButton>
          <SonaButton onClick={() => runAndLog('Rune styles (perkstyles.json)', () => lcu.getPerkStyles())}>
            Rune styles
          </SonaButton>
          <SonaButton onClick={() => runAndLog('Hextech augments (cherry-augments.json)', () => lcu.getAugments())}>
          Hextech augments
          </SonaButton>
          <SonaButton onClick={() => runAndLog('Friend list (friends)', () => lcu.getFriends())}>
            Friend list
          </SonaButton>
        </div>
        <div className="sona-debug-actions" style={{ marginTop: 8 }}>
          <SonaButton onClick={() => runAndLog('Queue list (queues)', () => lcu.getQueues())}>
            Queue list
          </SonaButton>
          <SonaButton onClick={() => runAndLog('Game modes (game-type-config)', () => lcu.getGameModes())}>
            Game modes
          </SonaButton>
          <SonaButton onClick={() => runAndLog('Map info (maps)', () => lcu.getMaps())}>
            Map info
          </SonaButton>
          <SonaButton onClick={() => runAndLog('Map assets (maps.json)', () => lcu.getMapAssets())}>
            Map assets
          </SonaButton>
        </div>
      </SettingGroup>

      <SettingGroup title={t('debug.group.replay')}>
        <div className="sona-debug-actions" style={{ alignItems: 'flex-end', gap: 8 }}>
          <div style={{ flex: 1 }}>
            <SonaInput
              value={gameId}
              onChange={setGameId}
              placeholder={t('debug.placeholder.gameId')}
            />
          </div>
          <SonaButton onClick={() => {
            const id = Number(gameId)
            if (!id) { setOutput('❌ Please enter a Game ID'); return }
            runAndLog(`Replay metadata #${id}`, async () => {
              const res = await fetch(`/lol-replays/v1/metadata/${id}`); return res.ok ? res.json() : `❌ ${res.status} ${await res.text()}`
            })
          }}>
            Check status
          </SonaButton>
          <SonaButton onClick={() => {
            const id = Number(gameId)
            if (!id) { setOutput('❌ Please enter a Game ID'); return }
            runAndLog(`Watch directly #${id} (no download)`, async () => {
              const res = await fetch(`/lol-replays/v1/rofls/${id}/watch`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ componentType: 'replay', contextData: 'match-history' }),
              })
              return res.ok ? '✅ Watch request sent' : `❌ ${res.status} ${await res.text()}`
            })
          }}>
            {t('debug.action.watchDirectly')}
          </SonaButton>
          <SonaButton variant="secondary" onClick={() => {
            const id = Number(gameId)
            if (!id) { setOutput('❌ Please enter a Game ID'); return }
            runAndLog(`Download replay #${id}`, async () => {
              const res = await fetch(`/lol-replays/v1/rofls/${id}/download`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ componentType: 'replay', contextData: 'match-history' }),
              })
              return res.ok ? '✅ Download request sent' : `❌ ${res.status} ${await res.text()}`
            })
          }}>
            {t('debug.action.download')}
          </SonaButton>
        </div>
      </SettingGroup>

      <SettingGroup title={t('debug.group.honor')}>
        <div className="sona-debug-actions">
          <SonaButton onClick={() => runAndLog('Honor ballot (ballot)', async () => {
            const res = await fetch('/lol-honor-v2/v1/ballot'); return res.json()
          })}>
            View ballot
          </SonaButton>
          <SonaButton onClick={() => runAndLog('Honor config', async () => {
            const res = await fetch('/lol-honor-v2/v1/config'); return res.json()
          })}>
            Honor config
          </SonaButton>
          <SonaButton onClick={() => runAndLog('Latest honor', async () => {
            const res = await fetch('/lol-honor-v2/v1/latest-eligible-game'); return res.json()
          })}>
            Latest eligible game
          </SonaButton>
          <SonaButton variant="primary" onClick={() => runAndLog('Randomly honor all votes', async () => {
            const ballotRes = await fetch('/lol-honor-v2/v1/ballot')
            if (!ballotRes.ok) return `❌ No match available to honor ${ballotRes.status}`
            const ballot = await ballotRes.json()
            const allies = ballot.eligibleAllies || []
            if (allies.length === 0) return '⚠️ No teammates available to honor'
            const votes = ballot.votePool?.votes ?? 1
            const cats = ['HEART', 'COOL', 'SHOTCALLER']
            const results: string[] = []
            for (let i = 0; i < votes; i++) {
              const lucky = allies[Math.floor(Math.random() * allies.length)]
              const cat = cats[Math.floor(Math.random() * cats.length)]
              const res = await fetch('/lol-honor-v2/v1/honor-player', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ puuid: lucky.puuid, summonerId: lucky.summonerId, gameId: ballot.gameId, honorCategory: cat }),
              })
              results.push(res.ok ? `✅ [${cat}] → ${lucky.championName}` : `❌ ${res.status}`)
            }
            return results.join('\n')
          })}>
            Random honor
          </SonaButton>
        </div>
      </SettingGroup>

      <SettingGroup title={t('debug.group.lobby')}>
        <div className="sona-debug-actions">
          <SonaButton onClick={() => runAndLog('Lobby info (lobby)', async () => {
            const res = await fetch('/lol-lobby/v2/lobby'); return res.json()
          })}>
            Lobby info
          </SonaButton>
          <SonaButton onClick={() => runAndLog('Lobby members (members)', async () => {
            const res = await fetch('/lol-lobby/v2/lobby/members'); return res.json()
          })}>
            Member list
          </SonaButton>
          <SonaButton onClick={() => runAndLog('Invitation list (invitations)', async () => {
            const res = await fetch('/lol-lobby/v2/lobby/invitations'); return res.json()
          })}>
            Invitation list
          </SonaButton>
        </div>
        <div className="sona-debug-actions" style={{ marginTop: 8, alignItems: 'flex-end', gap: 8 }}>
          <div style={{ flex: 1 }}>
            <SonaInput
              value={lobbyQueueId}
              onChange={setLobbyQueueId}
              placeholder={t('debug.placeholder.queueId')}
            />
          </div>
          <SonaButton variant="primary" onClick={() => {
            const id = Number(lobbyQueueId)
            if (!id) { setOutput('❌ Please enter a valid Queue ID'); return }
            runAndLog(`Create lobby queueId=${id}`, () => lcu.createLobby(id))
          }}>
            Create lobby
          </SonaButton>
        </div>
      </SettingGroup>

      <SettingGroup title={t('debug.group.avatar')}>
        <div className="sona-debug-actions">
          <SonaButton onClick={() => runAndLog('Regalia v2', () => lcu.getRegalia())}>
            View Regalia
          </SonaButton>
          <SonaButton onClick={() => runAndLog('Current avatar', async () => {
            const res = await fetch('/lol-summoner/v1/current-summoner'); return res.json()
          })}>
            Current summoner
          </SonaButton>
          <SonaButton variant="primary" onClick={() => runAndLog('Restore default avatar (id=29)', async () => {
            const res = await fetch('/lol-summoner/v1/current-summoner/icon', {
              method: 'PUT',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ profileIconId: 29 }),
            }); return res.json()
          })}>
            Restore default avatar
          </SonaButton>
        </div>
      </SettingGroup>


      <SettingGroup title={t('debug.group.profileBg')}>
        <div className="sona-debug-actions">
          <SonaButton onClick={() => runAndLog('summoner-profile', async () => {
            const res = await fetch('/lol-summoner/v1/current-summoner/summoner-profile'); return res.json()
          })}>
            Current Profile
          </SonaButton>
          <SonaButton onClick={() => runAndLog('backdrop', async () => {
            const res = await fetch('/lol-collections/v1/inventories/local/backdrop'); return res.json()
          })}>
            Backdrop
          </SonaButton>
          <SonaButton onClick={() => runAndLog('Get skin inventory', async () => {
            const meRes = await fetch('/lol-summoner/v1/current-summoner')
            if (!meRes.ok) return '❌ Failed to get profile info'
            const me = await meRes.json()
            const skinsRes = await fetch(`/lol-champions/v1/inventories/${me.summonerId}/skins-minimal`)
            if (!skinsRes.ok) return `❌ ${skinsRes.status} Failed to get skins`
            const skins = await skinsRes.json()
            const ownedSkins = skins.filter((s: { ownership?: { owned?: boolean } }) => s.ownership?.owned)
            return ownedSkins
          })}>
            Skin inventory
          </SonaButton>
        </div>
        <div className="sona-debug-actions" style={{ marginTop: 8, alignItems: 'flex-end', gap: 8 }}>
          <div style={{ flex: 1 }}>
            <SonaInput
              value={skinId}
              onChange={setSkinId}
              placeholder={t('debug.placeholder.skinId')}
            />
          </div>
          <SonaButton variant="primary" onClick={() => {
            const id = Number(skinId)
            if (!id && id !== 0) { setOutput('❌ Please enter a valid skin ID'); return }
            runAndLog(`Set profile background skinId=${id}`, async () => {
              const postRes = await fetch('/lol-summoner/v1/current-summoner/summoner-profile', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ key: 'backgroundSkinId', value: id }),
              })
              return postRes.ok ? `✅ Background set to ${id}` : `❌ ${postRes.status} ${await postRes.text()}`
            })
          }}>
            Set background
          </SonaButton>
        </div>
      </SettingGroup>

      <SettingGroup title={t('debug.group.clientConfig')}>
        <div className="sona-debug-actions">
          <SonaButton onClick={() => runAndLog('General settings (game-settings)', () => lcu.getGameSettings())}>
            General settings
          </SonaButton>
          <SonaButton onClick={() => runAndLog('Hotkey settings (input-settings)', () => lcu.getInputSettings())}>
            Hotkey settings
          </SonaButton>
          <SonaButton onClick={() => runAndLog('Game version (game-version)', () => lcu.getGameVersion())}>
            Game version
          </SonaButton>
          <SonaButton onClick={() => runAndLog('Champion balance data (meta + count)', () =>
            Promise.resolve({ meta: getChampionBalanceMeta(), count: getAllChampionBalances().length })
          )}>
            Champion balance data
          </SonaButton>
        </div>
      </SettingGroup>

      <SettingGroup title={t('debug.group.region')}>
        <div className="sona-debug-actions">
          <SonaButton onClick={() => runAndLog('Region and locale', async () => {
            const res = await fetch('/riotclient/region-locale'); return res.json()
          })}>
            Region and locale
          </SonaButton>
          <SonaButton onClick={() => runAndLog('Chroma catalog', async () => {
            const res = await fetch('/lol-store/v1/catalog?inventoryType=CHROMA'); return res.json()
          })}>
            Chroma catalog
          </SonaButton>
          <SonaButton onClick={() => runAndLog('Feature toggles', async () => {
            const res = await fetch('/lol-platform-config/v3/namespaces/FeatureToggles'); return res.json()
          })}>
            Feature toggles
          </SonaButton>
        </div>
        <div className="sona-debug-actions" style={{ marginTop: 8 }}>
          <SonaButton onClick={() => runAndLog('Config namespaces', async () => {
            const res = await fetch('/lol-platform-config/v3/namespaces'); return res.json()
          })}>
            Config namespaces
          </SonaButton>
          <SonaButton onClick={() => runAndLog('Chromas config', async () => {
            const res = await fetch('/lol-platform-config/v3/namespaces/Chromas'); return res.json()
          })}>
            Chromas config
          </SonaButton>
          <SonaButton onClick={() => runAndLog('Store config', async () => {
            const res = await fetch('/lol-platform-config/v3/namespaces/LcuStore'); return res.json()
          })}>
            Store config
          </SonaButton>
        </div>
      </SettingGroup>

      <SettingGroup title={t('debug.group.store')}>
        <SettingCard title="Current config snapshot" description="View the current values of all persisted settings">
          <SonaButton onClick={() => setOutput(JSON.stringify(store.getAll(), null, 2))}>
            {t('debug.action.view')}
          </SonaButton>
        </SettingCard>
        <SettingCard title="Reset all settings" description="Restore all settings to their default values">
          <SonaButton variant="secondary" onClick={() => { store.resetAll(); setOutput('✅ All settings reset') }}>
            {t('common.reset')}
          </SonaButton>
        </SettingCard>
      </SettingGroup>

      {/* Output area */}
      {output && (
        <div className="sona-debug-output">
          <pre>{output}</pre>
        </div>
      )}

      <GameAnalysisModal open={gameAnalysisOpen} onClose={() => setGameAnalysisOpen(false)} mockData={GAME_ANALYSIS_MOCK} />
    </div>
  )
}

const GAME_ANALYSIS_MOCK: NonNullable<GameAnalysisModalProps['mockData']> = {
  gameInfo: {
    queueName: 'Ranked Solo/Duo',
    gameMode: 'CLASSIC',
    mapName: "Summoner's Rift",
    isBlueTeam: true,
    queueId: 420,
  },
  blueTeam: [
    {
      puuid: 'mock-blue-1', summonerId: 1, summonerName: 'Vayne #CN1', championId: 67, teamParticipantId: 1, selectedPosition: 'top',
      winRate: 75, wins: 30, total: 40, kdaNum: 5.2, avgK: 8.2, avgD: 4.1, avgA: 13.1,
      rankText: 'Challenger 1426 LP Solo/Duo', rankColor: '#f1c40f', rating: 'God of War', premadeGroup: 'A', isBroadcaster: false,
      recentGames: [
        { championId: 67, win: true, kills: 12, deaths: 3, assists: 8 },
        { championId: 67, win: true, kills: 7, deaths: 5, assists: 11 },
        { championId: 22, win: false, kills: 4, deaths: 8, assists: 6 },
        { championId: 67, win: true, kills: 9, deaths: 2, assists: 14 },
        { championId: 51, win: true, kills: 6, deaths: 4, assists: 9 },
      ],
    },
    {
      puuid: 'mock-blue-2', summonerId: 2, summonerName: 'Yasuo #JP2', championId: 157, teamParticipantId: 1, selectedPosition: 'mid',
      winRate: 62, wins: 31, total: 50, kdaNum: 2.1, avgK: 9.5, avgD: 7.8, avgA: 6.9,
      rankText: 'Grandmaster 687 LP Solo/Duo', rankColor: '#e74c3c', rating: 'Fierce Warrior', premadeGroup: 'A', isBroadcaster: false,
      recentGames: [
        { championId: 157, win: false, kills: 11, deaths: 9, assists: 3 },
        { championId: 157, win: true, kills: 15, deaths: 5, assists: 4 },
        { championId: 157, win: false, kills: 3, deaths: 12, assists: 2 },
        { championId: 238, win: true, kills: 8, deaths: 6, assists: 5 },
        { championId: 157, win: false, kills: 6, deaths: 10, assists: 4 },
      ],
    },
    {
      puuid: 'mock-blue-3', summonerId: 3, summonerName: 'Lux #KR3', championId: 99, teamParticipantId: 3, selectedPosition: 'jungle',
      winRate: 55, wins: 22, total: 40, kdaNum: 4.8, avgK: 5.1, avgD: 3.2, avgA: 10.3,
      rankText: 'Master 356 LP Solo/Duo', rankColor: '#9b59b6', rating: 'Sharpshooter', premadeGroup: null, isBroadcaster: false,
      recentGames: [
        { championId: 99, win: true, kills: 4, deaths: 2, assists: 16 },
        { championId: 99, win: true, kills: 7, deaths: 3, assists: 12 },
        { championId: 161, win: false, kills: 3, deaths: 6, assists: 8 },
        { championId: 99, win: true, kills: 6, deaths: 4, assists: 11 },
        { championId: 143, win: false, kills: 2, deaths: 5, assists: 9 },
      ],
    },
    {
      puuid: 'mock-blue-4', summonerId: 4, summonerName: 'Lee Sin #SEA4', championId: 64, teamParticipantId: 4, selectedPosition: 'bot',
      winRate: 48, wins: 24, total: 50, kdaNum: 3.3, avgK: 7.3, avgD: 5.8, avgA: 11.8,
      rankText: 'Diamond II 45 LP Solo/Duo', rankColor: '#3498db', rating: 'Vanguard', premadeGroup: null, isBroadcaster: false,
      recentGames: [
        { championId: 64, win: true, kills: 8, deaths: 4, assists: 14 },
        { championId: 64, win: false, kills: 5, deaths: 7, assists: 9 },
        { championId: 64, win: true, kills: 10, deaths: 3, assists: 12 },
        { championId: 120, win: true, kills: 6, deaths: 5, assists: 10 },
        { championId: 64, win: false, kills: 3, deaths: 9, assists: 7 },
      ],
    },
    {
      puuid: 'mock-blue-5', summonerId: 5, summonerName: 'Thresh #EU5', championId: 412, teamParticipantId: 5, selectedPosition: 'utility',
      winRate: 25, wins: 8, total: 32, kdaNum: 2.8, avgK: 2.1, avgD: 5.3, avgA: 12.8,
      rankText: 'Emerald IV 12 LP Flex', rankColor: '#00d084', rating: 'Anchor', premadeGroup: null, isBroadcaster: false,
      recentGames: [
        { championId: 412, win: false, kills: 1, deaths: 7, assists: 14 },
        { championId: 412, win: false, kills: 3, deaths: 4, assists: 18 },
        { championId: 201, win: false, kills: 0, deaths: 8, assists: 10 },
        { championId: 412, win: true, kills: 2, deaths: 3, assists: 16 },
        { championId: 89, win: false, kills: 1, deaths: 6, assists: 9 },
      ],
    },
  ],
  redTeam: [
    {
      puuid: 'mock-red-1', summonerId: 6, summonerName: 'Zed #CN6', championId: 238, teamParticipantId: 6, selectedPosition: 'top',
      winRate: 58, wins: 29, total: 50, kdaNum: 4.5, avgK: 10.2, avgD: 4.8, avgA: 11.3,
      rankText: 'Platinum I Solo/Duo', rankColor: '#b8c4cc', rating: 'Assassin', premadeGroup: 'B', isBroadcaster: false,
      recentGames: [
        { championId: 238, win: true, kills: 14, deaths: 3, assists: 6 },
        { championId: 238, win: true, kills: 11, deaths: 5, assists: 8 },
        { championId: 91, win: false, kills: 6, deaths: 9, assists: 3 },
        { championId: 238, win: true, kills: 9, deaths: 4, assists: 7 },
        { championId: 238, win: false, kills: 5, deaths: 8, assists: 4 },
      ],
    },
    {
      puuid: 'mock-red-2', summonerId: 7, summonerName: 'Azir #KR7', championId: 268, teamParticipantId: 6, selectedPosition: 'mid',
      winRate: 44, wins: 17, total: 39, kdaNum: 3.9, avgK: 6.5, avgD: 3.8, avgA: 8.3,
      rankText: 'Gold III Solo/Duo', rankColor: '#c8aa6e', rating: 'Commander', premadeGroup: 'B', isBroadcaster: false,
      recentGames: [
        { championId: 268, win: true, kills: 7, deaths: 3, assists: 10 },
        { championId: 268, win: false, kills: 4, deaths: 6, assists: 7 },
        { championId: 69, win: true, kills: 8, deaths: 2, assists: 9 },
        { championId: 268, win: true, kills: 5, deaths: 4, assists: 11 },
        { championId: 112, win: false, kills: 3, deaths: 7, assists: 5 },
      ],
    },
    {
      puuid: 'mock-red-3', summonerId: 8, summonerName: 'Unknown', championId: 119, teamParticipantId: 0, selectedPosition: 'jungle',
      winRate: 35, wins: 13, total: 37, kdaNum: 2.5, avgK: 8.8, avgD: 7.2, avgA: 9.1,
      rankText: 'Silver II Flex', rankColor: '#a09b8c', rating: 'Valiant', premadeGroup: null,
      recentGames: [
        { championId: 119, win: false, kills: 9, deaths: 8, assists: 5 },
        { championId: 119, win: true, kills: 14, deaths: 4, assists: 6 },
        { championId: 119, win: false, kills: 5, deaths: 10, assists: 3 },
        { championId: 22, win: true, kills: 7, deaths: 5, assists: 8 },
        { championId: 119, win: false, kills: 3, deaths: 9, assists: 4 },
      ],
      isBroadcaster: true,
    },
    {
      puuid: 'mock-red-4', summonerId: 9, summonerName: 'Xin Zhao #TW9', championId: 5, teamParticipantId: 9, selectedPosition: 'bot',
      winRate: 22, wins: 7, total: 32, kdaNum: 2.9, avgK: 6.8, avgD: 6.1, avgA: 10.9,
      rankText: 'Bronze I Solo/Duo', rankColor: '#cd7f32', rating: 'Charger', premadeGroup: 'C', isBroadcaster: false,
      recentGames: [
        { championId: 5, win: false, kills: 8, deaths: 5, assists: 13 },
        { championId: 5, win: false, kills: 4, deaths: 8, assists: 7 },
        { championId: 120, win: false, kills: 7, deaths: 4, assists: 12 },
        { championId: 5, win: true, kills: 9, deaths: 3, assists: 11 },
        { championId: 113, win: false, kills: 3, deaths: 9, assists: 6 },
      ],
    },
    {
      puuid: 'mock-red-5', summonerId: 10, summonerName: 'Alistar #JP10', championId: 12, teamParticipantId: 9, selectedPosition: 'utility',
      winRate: 15, wins: 4, total: 27, kdaNum: 3.1, avgK: 1.8, avgD: 4.5, avgA: 12.1,
      rankText: 'Iron IV Solo/Duo', rankColor: '#7e7e7e', rating: 'Anchor', premadeGroup: 'C', isBroadcaster: false,
      recentGames: [
        { championId: 12, win: false, kills: 2, deaths: 3, assists: 18 },
        { championId: 12, win: false, kills: 0, deaths: 6, assists: 11 },
        { championId: 201, win: false, kills: 1, deaths: 4, assists: 15 },
        { championId: 89, win: true, kills: 3, deaths: 5, assists: 13 },
        { championId: 12, win: false, kills: 1, deaths: 7, assists: 8 },
      ],
    },
  ],
}
