
/* CONTROLLER_START */
function createController(ctx, hostCapabilities = {}) {
  // Owned first-party watch capability is negotiated at registration from the
  // PUBLIC SDK namespace; absent capability is an honest unavailable state,
  // never a hidden reduced-scope fallback or an external app.
  const watchCapability = hostCapabilities.watchCapability || { available: false, missing: ['OwnedMediaView', 'host.mediaSession'] }
  let youtubeEngine = 'embed'
  let watchAttempts = 0
  // The active YouTube surface registers its real command channel here; the
  // shared transport drives it instead of provider-specific copies.
  let youtubeCommandSink = null
  const rawStoredQueue = ctx.storage.get('queue', [])
  const storedSelection = normalizeQueueSelection(rawStoredQueue, ctx.storage.get('queueIndex', -1))
  const rawStoredPlaylistState = ctx.storage.get('playlistState', { version: 2, playlists: [] })
  const storedPlaylists = normalizePlaylistState(rawStoredPlaylistState)
  const rawPlaylistRoot = rawStoredPlaylistState && typeof rawStoredPlaylistState === 'object' ? rawStoredPlaylistState : { version: 2, playlists: [] }
  const rawPlaylistEntries = Array.isArray(rawPlaylistRoot.playlists) ? rawPlaylistRoot.playlists : []
  const rawLegacyPlaylists = new Map()
  storedPlaylists.playlists.forEach((entry, at) => {
    if (entry.legacy && rawPlaylistEntries[at] && typeof rawPlaylistEntries[at] === 'object') rawLegacyPlaylists.set(entry.id, rawPlaylistEntries[at])
  })
  const overlayDocked = atom(Boolean(ctx.storage.get('overlayDocked', false)))
  const overlayPinned = atom(Boolean(ctx.storage.get('overlayPinned', false)))
  const overlayOpen = atom(Boolean(ctx.storage.get('overlayOpen', false)))
  const overlayWidth = atom(Math.max(160, Math.min(400, Number(ctx.storage.get('overlayWidth', 400)) || 400)))
  const storedOverlayPosition = ctx.storage.get('overlayPosition', null)
  const overlayPosition = atom(storedOverlayPosition && Number.isFinite(Number(storedOverlayPosition.x)) && Number.isFinite(Number(storedOverlayPosition.y))
    ? { x: Number(storedOverlayPosition.x), y: Number(storedOverlayPosition.y) }
    : null)
  const persistOverlay = () => {
    ctx.storage.set('overlayDocked', overlayDocked.get())
    ctx.storage.set('overlayPinned', overlayPinned.get())
    ctx.storage.set('overlayOpen', overlayOpen.get())
    ctx.storage.set('overlayWidth', Math.max(160, Math.min(400, overlayWidth.get())))
    ctx.storage.set('overlayPosition', overlayPosition.get())
  }
  const setOverlayOpen = value => { overlayOpen.set(Boolean(value)); persistOverlay(); return overlayOpen.get() }
  const toggleOverlay = () => setOverlayOpen(!overlayOpen.get())
  const setOverlayDocked = value => {
    overlayDocked.set(Boolean(value))
    persistOverlay()
    return overlayDocked.get()
  }
  const setOverlayPinned = value => {
    overlayPinned.set(Boolean(value))
    if (overlayPinned.get()) overlayOpen.set(true)
    persistOverlay()
    return overlayPinned.get()
  }
  const setOverlayWidth = value => { overlayWidth.set(Math.max(160, Math.min(400, Number(value) || 400))); persistOverlay(); return overlayWidth.get() }
  const setOverlayPosition = value => {
    if (!value || !Number.isFinite(Number(value.x)) || !Number.isFinite(Number(value.y))) return overlayPosition.get()
    const next = { x: Number(value.x), y: Number(value.y) }
    overlayPosition.set(next)
    persistOverlay()
    return next
  }
  const queue = atom(storedSelection.items)
  const index = atom(storedSelection.index)
  const favorites = atom(normalizeQueue(ctx.storage.get('favorites', [])))
  const volume = atom(clampVolume(ctx.storage.get('volume', .5)))
  const workspaceView = atom(isWorkspaceView(ctx.storage.get('workspaceView', 'browse')))
  const selectedPlaylist = atom(safeText(ctx.storage.get('selectedPlaylist', '')))
  const undoState = atom(null)
  const queueUndo = atom(null)
  const listeningSessions = atom(normalizeListeningSessions(ctx.storage.get('listeningSessions', [])))
  const resumeOffer = atom(null)
  const bookmarks = atom([])
  const sleepTimer = atom({ mode: 'off', remainingMs: 0, label: '' })
  const historyRetention = atom(0)
  // Stable identity of the approved local scan root used for fallback audio.
  const fallbackRootId = atom(safeText(ctx.storage.get('fallbackRootId', '')))
  const spotifyClientId = atom(safeText(ctx.storage.get('spotifyClientId', '')))
  const historyFilters = atom({ query: '', source: '', since: '', until: '' })
  const historyOffset = atom(0)
  const sourceHealth = atom({})
  const retryState = atom({})
  let unmutedVolume = clampVolume(ctx.storage.get('unmutedVolume', .5)) || .5
  let volumeTimer = null
  let volumeVersion = 0
  let sleepInterval = null
  let sleepDeadline = 0
  let sleepBound = null
  let sleepEndedFor = null
  let lastResumeSaveAt = 0
  const retryBudgets = new Map()
  let spotifyStartedUri = ''
  let localRefreshVersion = 0
  const status = atom('idle')
  const message = atom('')
  const logs = atom([])
  const spotify = atom({ connected: false, title: '', subtitle: '', playing: false })
  const spotifyAuth = atom({ state: 'loading', authenticated: false, needsClientId: false, detail: '' })
  const spotifyDevices = atom([])
  const spotifyFailure = atom(null)
  const spotifyLocalCapability = atom({ state: 'unverified', reasons: [], localAudio: null })
  const youtube = atom({ status: 'closed', title: 'YouTube', playing: false, nextAvailable: false, error: '' })

  // Owner-approved hide-video toggle: the frame stays MOUNTED so the single
  // active engine keeps decoding audio; only its visibility is toggled.
  const youtubeVideoHidden = atom(Boolean(ctx.storage.get('youtubeVideoHidden', true)))
  const progress = atom({ positionMs: 0, durationMs: 0 })
  const playlists = atom(storedPlaylists.playlists)
  const localTracks = atom([])
  const sessionTracks = atom([])
  const localRoots = atom([])
  const history = atom([])
  const historyTotal = atom(0)
  const shuffle = atom(false)
  const repeat = atom('off')
  const spotifyAutoplay = atom(Boolean(ctx.storage.get('spotifyAutoplay', false)))
  let audio = null
  let audioSource = null

  let disposed = false
  let radioGeneration = 0
  let radioTimeout = null
  let spotifyTimer = null
  let spotifyProgressTimer = null
  let authTimer = null
  let authAttempts = 0
  let pollIntervalOpen = 8
  let pollIntervalClosed = 20
  let pollOpen = false
  let spotifyDeviceId = safeText(ctx.storage.get('spotifyDeviceId', ''))
  let spotifyDeviceRefreshVersion = 0
  let spotifyStateFingerprint = ''
  let requestSequence = 0
  let spotifyProgressAnchor = null
  let spotifyQueueGuard = null
  let youtubeQueueGuard = null
  let youtubeHistoryRecorded = false
  let transition = 0
  let transitionChain = Promise.resolve()
  let lastHistory = { key: '', at: 0 }
  const localRegistry = new Map()

  const addLog = (level, event, detail = {}) => {
    const entry = {
      id: `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`,
      at: new Date().toISOString(),
      level,
      event,
      detail
    }
    logs.set([entry, ...logs.get()].slice(0, 250))
    return entry
  }
  const clearLogs = () => logs.set([])
  const diagnosticBody = body => {
    if (!body || typeof body !== 'object') return {}
    const device = safeText(body.device_id)
    return {
      context: safeText(body.context_uri),
      track: safeText(body.uri || body.uris?.[0] || (typeof body.offset === 'string' ? body.offset : body.offset?.uri)),
      device: device ? `…${device.slice(-6)}` : ''
    }
  }

  const current = () => {
    const items = queue.get()
    const at = index.get()
    return at >= 0 && at < items.length ? items[at] : null
  }
  const persist = () => {
    const persistentQueue = []
    let persistentIndex = -1
    queue.get().forEach((value, at) => {
      const item = serializePlaylistItem(value)
      if (!item || (item.source === 'local' && !item.localTrackId)) return
      if (at === index.get()) persistentIndex = persistentQueue.length
      persistentQueue.push(item)
    })
    ctx.storage.set('queue', persistentQueue)
    ctx.storage.set('queueIndex', persistentIndex)
    ctx.storage.set('favorites', favorites.get().filter(item => item.source !== 'local'))
    ctx.storage.set('volume', volume.get())
    ctx.storage.set('spotifyAutoplay', spotifyAutoplay.get())
  }
  const playlistStorageState = entries => ({
    ...rawPlaylistRoot,
    version: 3,
    playlists: entries.map(entry => rawLegacyPlaylists.get(entry.id) || entry)
  })
  const persistPlaylists = () => ctx.storage.set('playlistState', playlistStorageState(playlists.get()))
  persist()
  const revokeLocal = item => {
    if (item?.source !== 'local' || !item.objectUrl) return
    try { URL.revokeObjectURL(item.objectUrl) } catch { /* Session object URL cleanup is best-effort. */ }
  }
  const api = (path, options) => ctx.rest(path, options)
  const request = async (path, options) => {
    const method = safeText(options?.method, 'GET').toUpperCase()
    const route = safeText(path).split('?')[0]
    const requestId = `r${++requestSequence}`
    const started = Date.now()
    const quiet = method === 'GET' && ['/player', '/devices', '/spotify/auth/status', '/config'].includes(route)
      || method === 'PUT' && ['/volume', '/seek'].includes(route)
    try {
      const response = await api(path, options)
      if (response && response.ok === false) {
        const detail = typeof response.error === 'string' ? response.error : safeText(response.error?.message)
        const failure = new Error(userFacingError(detail))
        failure.statusCode = Number(response.status_code) || 0
        throw failure
      }
      if (!quiet) addLog('info', 'api.success', { requestId, method, route, status: Number(response?.status_code || response?.data?.status_code) || 200, durationMs: Date.now() - started, ...diagnosticBody(options?.body) })
      if (sourceHealth.get().backend?.state === 'unavailable') recordHealth('backend', 'ready', 'Backend reachable again.')
      return response && Object.prototype.hasOwnProperty.call(response, 'data') ? response.data : response
    } catch (error) {
      const failure = new Error(userFacingError(error, 'FluidMusic could not reach its backend. Retry after Hermes finishes reloading.'))
      failure.statusCode = Number(error?.statusCode) || 0
      addLog('error', 'api.failure', { requestId, method, route, status: failure.statusCode, durationMs: Date.now() - started, error: failure.message, ...diagnosticBody(options?.body) })
      recordHealth('backend', 'unavailable', 'A backend request failed. Hermes may be reloading or offline.', 'retry')
      throw failure
    }
  }
  const spotifyRequest = request
  const recordHistory = item => {
    const serialized = serializePlaylistItem(item)
    if (!serialized) return
    const key = `${serialized.source}:${serialized.id || serialized.uri || serialized.url || serialized.title}`
    const now = Date.now()
    if (lastHistory.key === key && now - lastHistory.at < 5000) return
    lastHistory = { key, at: now }
    void request('/history', { method: 'POST', body: { item: serialized } })
      .then(data => {
        const entry = data?.entry
        if (entry?.item) history.set([{ id: entry.id, playedAt: safeText(entry.played_at), item: normalizeQueueItem(entry.item) }, ...history.get()].filter(value => value.item).slice(0, 500))
      })
      .catch(() => {})
  }
  const refreshHistory = async (filters = null, offset = 0) => {
    if (filters) historyFilters.set({ query: safeText(filters.query), source: safeText(filters.source), since: safeText(filters.since), until: safeText(filters.until) })
    const active = historyFilters.get()
    const safeOffset = Math.max(0, Math.floor(Number(offset) || 0))
    historyOffset.set(safeOffset)
    const params = new URLSearchParams({ limit: '50', offset: String(safeOffset) })
    if (active.query) params.set('query', active.query)
    if (active.source) params.set('source', active.source)
    if (active.since) params.set('since', active.since)
    if (active.until) params.set('until', active.until)
    const data = await request(`/history?${params.toString()}`)
    const entries = (Array.isArray(data?.items) ? data.items : []).map(entry => {
      const item = normalizeQueueItem(entry?.item)
      return item ? { id: entry.id, playedAt: safeText(entry.played_at), item } : null
    }).filter(Boolean)
    history.set(entries)
    historyTotal.set(Math.max(0, Number(data?.total) || 0))
    return entries
  }
  const clearHistory = async () => {
    await request('/history', { method: 'DELETE' })
    history.set([])
    historyTotal.set(0)
    historyOffset.set(0)
  }
  const removeHistoryEntry = async id => {
    await request(`/history/${Number(id)}`, { method: 'DELETE' })
    history.set(history.get().filter(entry => entry.id !== Number(id)))
    historyTotal.set(Math.max(0, historyTotal.get() - 1))
  }
  const loadHistoryRetention = async () => {
    const data = await request('/history/retention')
    historyRetention.set(Math.max(0, Number(data?.days) || 0))
    return historyRetention.get()
  }
  const setHistoryRetention = async days => {
    const data = await request('/history/retention', { method: 'PUT', body: { days } })
    historyRetention.set(Math.max(0, Number(data?.days) || 0))
    message.set(Number(data?.removed) > 0 ? `Retention updated: ${data.removed} older entry(s) removed.` : 'History retention updated.')
    await refreshHistory(null, 0).catch(() => {})
    return historyRetention.get()
  }
  const spotifyCommandBody = (body = {}) => {
    const active = spotifyDevices.get().find(device => device.active && !device.restricted)
    // An explicit user choice is authoritative even while Spotify's device list is stale.
    // If Spotify rejects it as unavailable, surface that error; never retarget another device.
    const deviceId = spotifyDeviceId || active?.id || ''
    return deviceId ? { ...body, device_id: deviceId } : body
  }
  const clearSpotifyDeviceSelection = () => {
    spotifyDeviceId = ''
    ctx.storage.set('spotifyDeviceId', '')
  }
  const isSpotifyAuthFailure = error => Number(error?.statusCode) === 401 || /(?:authentication|auth).*(?:expired|required)|(?:expired|reconnect).*(?:authentication|auth)|reconnect required/i.test(error?.message || '')

  function armSpotifyQueueGuard(item, token = transition) {
    spotifyProgressAnchor = null
    progress.set({ positionMs: 0, durationMs: Math.max(0, Number(item?.durationMs) || 0) })
    spotifyQueueGuard = /^spotify:track:/.test(item?.uri || '')
      ? { token, expectedUri: item.uri, seenExpected: false, advancing: false }
      : null
  }

  function requestHermesQueueAdvance(reason, observedUri = '') {
    const guard = spotifyQueueGuard
    if (spotifyAutoplay.get() || !guard || guard.token !== transition || !guard.seenExpected || guard.advancing) return
    guard.advancing = true
    addLog('state', 'spotify.hermes-queue-advance', { reason, expectedTrack: guard.expectedUri, observedTrack: observedUri || 'none' })
    void next().catch(error => {
      guard.advancing = false
      message.set(error?.message || 'FluidMusic could not advance to the next queue item.')
    })
  }

  function armYouTubeQueueGuard(item, token = transition) {
    youtubeQueueGuard = item?.source === 'youtube' ? { token, itemId: item.id, advancing: false } : null
  }

  function requestYouTubeQueueAdvance() {
    const guard = youtubeQueueGuard
    if (!guard || guard.token !== transition || guard.itemId !== current()?.id || guard.advancing) return
    guard.advancing = true
    addLog('state', 'youtube.hermes-queue-advance', { item: guard.itemId })
    void next().catch(error => {
      guard.advancing = false
      message.set(error?.message || 'FluidMusic could not advance to the next queue item.')
    })
  }

  function updateSpotifyProgress() {
    const anchor = spotifyProgressAnchor
    if (!anchor || current()?.source !== 'spotify') return
    const elapsed = anchor.playing ? Math.max(0, Date.now() - anchor.receivedAt) : 0
    const positionMs = Math.min(anchor.durationMs || Number.MAX_SAFE_INTEGER, anchor.positionMs + elapsed)
    progress.set({ positionMs, durationMs: anchor.durationMs })
    const guard = spotifyQueueGuard
    if (anchor.playing && anchor.durationMs > 0 && positionMs >= anchor.durationMs && guard?.expectedUri === anchor.uri) {
      if (sleepTimer.get().mode === 'end-of-item' && sleepBoundMatches(current())) {
        finishSleepAtEndOfItem(current())
        void spotifyRequest('/pause', { method: 'POST', body: spotifyCommandBody() }).catch(() => {})
      } else requestHermesQueueAdvance('projected-end', anchor.uri)
    }
  }

  function setSpotifyAutoplay(value) {
    const enabled = Boolean(value)
    spotifyAutoplay.set(enabled)
    ctx.storage.set('spotifyAutoplay', enabled)
    if (enabled) {
      spotifyQueueGuard = null
    } else {
      const item = current()
      armSpotifyQueueGuard(item)
      if (spotifyQueueGuard && spotify.get().uri === spotifyQueueGuard.expectedUri) spotifyQueueGuard.seenExpected = true
    }
  }

  function stopInternalAudio() {
    radioGeneration += 1
    if (radioTimeout) clearTimeout(radioTimeout)
    radioTimeout = null
    if (audio) {
      audio.pause()
      audio.removeAttribute('src')
      audio.load()
      audio.remove()
      audio = null
      audioSource = null
    }

  }

  async function startRadio(item, _analyse, token) {
    stopInternalAudio()
    if (!item || item.source !== 'radio' || disposed || token !== transition) return
    const generation = radioGeneration
    let historyRecorded = false
    // Radio Browser directory etiquette: register one click per play attempt
    // for directory stations (canonical UUID ids). Presets and custom streams
    // are not directory entries. Fire-and-forget and failure-tolerant: this
    // never gates playback and never proxies the stream itself.
    const stationId = safeText(item.id)
    if (/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(stationId)) {
      void ctx.rest(`/radio/click/${encodeURIComponent(stationId)}`, { method: 'POST' }).catch(() => {})
    }
    const element = new Audio()
    audio = element
    audioSource = 'radio'
    element.preload = 'none'
    element.volume = volume.get()
    progress.set({ positionMs: 0, durationMs: 0 })
    status.set('loading')
    const isCurrent = () => !disposed && generation === radioGeneration && element === audio
    const finishFailure = (detail = '') => {
      if (!isCurrent()) return

      status.set('error')
      message.set(detail || 'This HTTPS radio stream could not connect. Choose another station or retry.')
      recordHealth('radio', 'degraded', detail || 'This HTTPS radio stream could not connect.', 'retry')
    }
    // Report the REAL failure boundary from the media element instead of one
    // generic notice: network reachability, decode/codec support, and
    // unsupported format-or-origin (the honest codec/CORS boundary) differ.
    const reportMediaError = () => {
      const code = Number(element.error?.code) || 0
      const detail = code === 2 ? 'The radio stream could not be reached (network boundary). Check the connection, then retry or choose another station.'
        : code === 3 ? 'This radio stream could not be decoded here (codec boundary). Try another station or format.'
        : code === 4 ? 'This stream is not playable here — its format or origin is unsupported (codec/CORS boundary). Try another station.'
        : ''
      finishFailure(detail)
    }
    radioTimeout = setTimeout(finishFailure, 15000)
    element.addEventListener('playing', () => {
      if (!isCurrent()) return
      clearTimeout(radioTimeout)
      recordHealth('radio', 'ready', 'Live stream playing.')
      radioTimeout = null
      status.set('playing')
      message.set('')
      if (!historyRecorded) { historyRecorded = true; recordHistory(item) }
    })
    element.addEventListener('pause', () => { if (isCurrent() && !element.ended && status.get() === 'playing') status.set('paused') })
    element.addEventListener('error', reportMediaError)
    element.addEventListener('ended', () => finishFailure('The live stream ended unexpectedly. Retry to reconnect.'))
    element.src = item.streamUrl
    try {
      await element.play()
    } catch {
      finishFailure()
    }
  }

  async function startLocal(item, token) {
    stopInternalAudio()
    if (!item || item.source !== 'local' || disposed || token !== transition) return
    const sources = [item.objectUrl, ...(Array.isArray(item.playbackUrls) ? item.playbackUrls : localPlaybackUrls(item.filePath))].filter(Boolean)
    if (item.unavailable || !sources.length) {
      status.set('error')
      message.set('This local track is unavailable. Rescan its music folder to restore it.')
      recordHealth('local', 'degraded', 'A local track is missing. Rescan its folder.', 'rescan')
      return
    }
    const generation = radioGeneration
    let historyRecorded = false
    const element = new Audio()
    audio = element
    audioSource = 'local'
    element.preload = 'metadata'
    element.volume = volume.get()
    progress.set({ positionMs: 0, durationMs: Math.max(0, Number(item.durationMs) || 0) })
    status.set('loading')
    let sourceIndex = 0
    let played = false
    const isCurrent = () => !disposed && generation === radioGeneration && element === audio && current()?.id === item.id
    const playSource = async () => {
      if (!isCurrent()) return
      element.src = sources[sourceIndex]
      try {
        await element.play()
      } catch {
        if (isCurrent() && sourceIndex + 1 < sources.length) {
          sourceIndex += 1
          await playSource()
        } else if (isCurrent()) {
          status.set('error')
          message.set('Hermes could not start this local audio file. Rescan it or check Chromium format support.')
        }
      }
    }
    element.addEventListener('playing', () => {
      if (!isCurrent()) return
      played = true
      sleepEndedFor = null
      status.set('playing')
      message.set('')
      if (!historyRecorded) { historyRecorded = true; recordHistory(item) }
    })
    element.addEventListener('loadedmetadata', () => {
      if (isCurrent()) progress.set({ positionMs: Math.max(0, Number(element.currentTime) || 0) * 1000, durationMs: Math.max(0, Number(element.duration) || 0) * 1000 })
    })
    element.addEventListener('timeupdate', () => {
      if (isCurrent()) {
        progress.set({ positionMs: Math.max(0, Number(element.currentTime) || 0) * 1000, durationMs: Math.max(0, Number(element.duration) || 0) * 1000 })
        saveResumePosition(false)
      }
    })
    element.addEventListener('pause', () => { if (isCurrent() && !element.ended) { status.set('paused'); saveResumePosition(false) } })
    element.addEventListener('ended', () => {
      if (!isCurrent()) return
      clearResumeOnEnded(item)
      if (sleepTimer.get().mode === 'end-of-item' && sleepBoundMatches(item)) { finishSleepAtEndOfItem(item); return }
      if (sleepEndedFor === item.id) return
      void next()
    })
    element.addEventListener('error', () => {
      if (!isCurrent()) return
      if (!played && sourceIndex + 1 < sources.length) {
        sourceIndex += 1
        void playSource()
        return
      }

      status.set('error')
      message.set('This local track is unavailable. Rescan its music folder and retry.')
    })
    await playSource()
  }

  async function refreshSpotify(token = transition) {
    try {
      const data = await spotifyRequest('/player')
      const state = data?.player || data || {}
      const item = state.item || state.currently_playing || {}
      const snapshot = {
        connected: Boolean(state.device || item.name || state.is_playing),
        title: safeText(item.name),
        subtitle: safeText((item.artists || []).map(entry => entry.name).join(', '), safeText(state.device?.name)),
        playing: Boolean(state.is_playing),
        artwork: safeText(item.album?.images?.[0]?.url),
        album: safeText(item.album?.name),
        context: safeText(state.context?.type),
        uri: safeText(item.uri),
        progressMs: Math.max(0, Number(state.progress_ms) || 0),
        durationMs: Math.max(0, Number(item.duration_ms) || 0),
        device: safeText(state.device?.name),
        deviceType: safeText(state.device?.type),
        volumePercent: Math.max(0, Math.min(100, Number(state.device?.volume_percent) || 0)),
        shuffle: Boolean(state.shuffle_state),
        repeat: safeText(state.repeat_state, 'off')
      }
      spotify.set(snapshot)
      spotifyFailure.set(null)
      shuffle.set(snapshot.shuffle)
      repeat.set(['off', 'context', 'track'].includes(snapshot.repeat) ? snapshot.repeat : 'off')
      const fingerprint = `${snapshot.playing}:${snapshot.uri}:${snapshot.device}`
      if (fingerprint !== spotifyStateFingerprint) {
        spotifyStateFingerprint = fingerprint
        addLog('state', 'spotify.playback', { playing: snapshot.playing, track: snapshot.uri, device: snapshot.device || 'none', context: snapshot.context || 'none', positionMs: snapshot.progressMs, durationMs: snapshot.durationMs, remainingMs: Math.max(0, snapshot.durationMs - snapshot.progressMs) })
      }
      if (token === transition && current()?.source === 'spotify') {
        spotifyProgressAnchor = { uri: snapshot.uri, positionMs: snapshot.progressMs, durationMs: snapshot.durationMs, playing: snapshot.playing, receivedAt: Date.now() }
        progress.set({ positionMs: snapshot.progressMs, durationMs: snapshot.durationMs })
        const guard = spotifyQueueGuard
        if (guard && guard.token === transition) {
          if (snapshot.uri === guard.expectedUri) {
            guard.seenExpected = true
          } else if (guard.seenExpected && snapshot.uri) {
            requestHermesQueueAdvance('provider-track-changed', snapshot.uri)
          }
          if (guard.seenExpected && !snapshot.playing && snapshot.durationMs > 0 && snapshot.progressMs >= snapshot.durationMs - 1000) {
            requestHermesQueueAdvance('provider-reported-end', snapshot.uri)
          }
        }
        status.set(snapshot.playing ? 'playing' : 'paused')
        if (snapshot.device) message.set('')
      }
      recordHealth('spotify', snapshot.connected ? 'ready' : 'unknown', snapshot.connected ? 'Spotify Connect responded.' : 'No active Connect session reported.', snapshot.connected ? '' : 'choose-device')
      return snapshot
    } catch (error) {
      const failure = classifySpotifyFailure(error)
      spotifyFailure.set(failure)
      recordHealth('spotify', ['auth-required', 'insufficient-scope'].includes(failure.reason) ? 'unavailable' : 'degraded', failure.message, failure.action)
      if (token === transition && current()?.source === 'spotify') {
        status.set('error')
        message.set(error?.message || 'Spotify Connect state could not be confirmed.')
      }
      return null
    }
  }

  async function refreshSpotifyAuth() {
    try {
      const snapshot = normalizeSpotifyAuth(await spotifyRequest('/spotify/auth/status'))
      spotifyAuth.set(snapshot)
      recordHealth('spotify', snapshot.authenticated ? 'ready' : 'unavailable', snapshot.authenticated ? 'Spotify sign-in confirmed.' : 'Not signed in to Spotify.', snapshot.authenticated ? '' : 'reconnect')
      return snapshot
    } catch (error) {
      const snapshot = { state: 'failed', authenticated: false, needsClientId: false, detail: error?.message || 'Spotify authentication status is unavailable.' }
      spotifyAuth.set(snapshot)
      recordHealth('spotify', 'unavailable', 'Spotify authentication status is unavailable.', 'reconnect')
      return snapshot
    }
  }

  async function refreshSpotifyDevices({ throwOnError = false } = {}) {
    const refreshVersion = ++spotifyDeviceRefreshVersion
    const hadSelectedDevice = Boolean(spotifyDeviceId)
    try {
      const devices = normalizeSpotifyDevices(await spotifyRequest('/devices'))
      // Discovery may be started by initialization, polling, a manual refresh,
      // or transfer. A late completion must never overwrite newer intent/state.
      if (refreshVersion !== spotifyDeviceRefreshVersion) return devices
      spotifyDevices.set(devices)
      const selectionVanished = hadSelectedDevice && !devices.some(device => device.id === spotifyDeviceId)
      if (selectionVanished) clearSpotifyDeviceSelection()
      if (!spotifyDeviceId && !hadSelectedDevice) {
        const active = devices.find(device => device.active && !device.restricted)
        if (active) {
          spotifyDeviceId = active.id
          ctx.storage.set('spotifyDeviceId', spotifyDeviceId)
        }
      }
      if (!current() && status.get() !== 'error') message.set('')
      return devices
    } catch (error) {
      if (refreshVersion !== spotifyDeviceRefreshVersion) {
        if (throwOnError) throw error
        return []
      }
      spotifyDevices.set([])
      clearSpotifyDeviceSelection()
      spotifyFailure.set(classifySpotifyFailure(error))
      if (isSpotifyAuthFailure(error)) {
        spotifyAuth.set({ state: 'failed', authenticated: false, needsClientId: false, detail: error?.message || 'Spotify authentication has expired. Reconnect to continue.' })
      }
      message.set(error?.message || 'Spotify devices could not be refreshed.')
      if (throwOnError) throw error
      return []
    }
  }

  function clearAuthPoll() { if (authTimer) clearTimeout(authTimer); authTimer = null }
  async function pollSpotifyAuth() {
    const snapshot = await refreshSpotifyAuth()
    if (disposed) { clearAuthPoll(); return snapshot }
    if (snapshot.authenticated || snapshot.state === 'failed') { clearAuthPoll(); return snapshot }
    authAttempts += 1
    if (authAttempts >= 80) {
      const timeout = { ...snapshot, state: 'timeout', detail: 'Spotify sign-in timed out. Reconnect to try again.' }
      spotifyAuth.set(timeout); clearAuthPoll(); return timeout
    }
    authTimer = setTimeout(() => void pollSpotifyAuth(), 1500)
    return snapshot
  }
  async function startSpotifyAuth(clientId = '') {
    clearAuthPoll(); authAttempts = 0
    spotifyAuth.set({ ...spotifyAuth.get(), state: 'connecting', detail: 'Opening Spotify authorization…' })
    const value = safeText(clientId)
    const data = await spotifyRequest('/spotify/auth/start', { method: 'POST', body: value ? { client_id: value } : {} })
    const rawUrl = safeText(data?.authorization_url)
    if (rawUrl) {
      let authorizationUrl
      try {
        const parsed = new URL(rawUrl)
        if (parsed.protocol !== 'https:' || parsed.hostname !== 'accounts.spotify.com' || parsed.pathname !== '/authorize' || parsed.username || parsed.password) throw new Error('invalid')
        authorizationUrl = parsed.toString()
      } catch {
        throw new Error('Spotify returned an invalid authorization page. Retry after updating FluidMusic.')
      }
      const opened = await ctx.os?.openExternal?.(authorizationUrl)
      if (!opened) throw new Error('Hermes could not open Spotify in your default browser. Retry from the Desktop app.')
    }
    spotifyAuth.set({ ...spotifyAuth.get(), state: 'connecting', detail: 'Waiting for browser approval…' })
    return pollSpotifyAuth()
  }
  async function transferSpotifyDevice(deviceId) {
    const id = safeText(deviceId)
    if (!id) throw new Error('Choose a Spotify device first.')
    await spotifyRequest('/transfer', { method: 'PUT', body: { device_id: id, play: false } })
    spotifyDeviceId = id
    ctx.storage.set('spotifyDeviceId', id)
    await refreshSpotify()
    return refreshSpotifyDevices()
  }

  function hydrateLocalReferences(items) {
    return items.map(item => {
      if (item?.source !== 'local' || item.objectUrl?.startsWith('blob:')) return item
      return localRegistry.get(item.localTrackId) || localRegistry.get(item.id) || { ...item, unavailable: true, filePath: '', playbackUrls: [] }
    })
  }

  async function refreshLocalLibrary() {
    const version = ++localRefreshVersion
    let rootsData
    let tracksData
    try {
      [rootsData, tracksData] = await Promise.all([
        request('/local/roots'),
        request('/local/tracks?include_missing=true&limit=5000&offset=0')
      ])
    } catch (error) {
      recordHealth('local', 'degraded', 'The local library could not be read. Rescan or retry.', 'rescan')
      throw error
    }
    if (disposed || version !== localRefreshVersion) return { roots: localRoots.get(), tracks: localTracks.get() }
    const roots = Array.isArray(rootsData?.roots) ? rootsData.roots : []
    const tracks = (Array.isArray(tracksData?.items) ? tracksData.items : []).map(localTrackItem).filter(Boolean)
    localRoots.set(roots)
    localTracks.set(tracks)
    if (!fallbackRootId.get() && roots.length === 1) await setFallbackRoot(roots[0].id)
    const sessionTracks = [...localRegistry.values()].filter(item => item.objectUrl?.startsWith('blob:'))
    localRegistry.clear()
    sessionTracks.forEach(item => localRegistry.set(item.id, item))
    tracks.forEach(item => {
      if (item.localTrackId) localRegistry.set(item.localTrackId, item)
      localRegistry.set(item.id, item)
    })
    queue.set(hydrateLocalReferences(queue.get()))
    persist()
    recordHealth('local', 'ready', `${tracks.length} indexed track(s) in ${roots.length} approved folder(s).`)
    return { roots, tracks }
  }

  function openLocalFiles(files) {
    const selected = Array.from(files || [])
    const supported = selected.filter(file => isSupportedLocalAudio(file) && file.size > 0)
    if (sessionTracks.get().length + supported.length > 500) throw new Error('Open up to 500 session files. Restart or use indexed folders for larger libraries.')
    const opened = []
    try {
      supported.forEach(file => {
        const objectUrl = URL.createObjectURL(file)
        const item = normalizeQueueItem({ source: 'local', id: `session:${Date.now().toString(36)}${Math.random().toString(36).slice(2, 10)}`, title: file.name.replace(/\.[^.]+$/, ''), subtitle: 'Opened file · this session only', objectUrl, mimeType: file.type })
        if (item) opened.push({ ...item, origin: 'session' })
        else URL.revokeObjectURL(objectUrl)
      })
    } catch (error) { opened.forEach(revokeLocal); throw new Error(userFacingError(error, 'Those files could not be opened.')) }
    if (opened.length) rememberQueueEdit('Open files')
    const before = queue.get().length
    opened.forEach(item => localRegistry.set(item.id, item))
    sessionTracks.set([...sessionTracks.get(), ...opened])
    queue.set([...queue.get(), ...opened])
    if (index.get() < 0 && opened.length) { index.set(before); status.set('paused') }
    persist()
    message.set(opened.length ? `Opened ${opened.length} audio file(s). Session files must be reopened after restart.${selected.length > opened.length ? ` Skipped ${selected.length - opened.length} unsupported/empty file(s).` : ''}` : 'Choose non-empty supported audio files.')
    return opened.length
  }

  async function addLocalRoot(path) {
    const folder = safeText(path)
    if (!folder) throw new Error('Choose a music folder first.')
    const result = await request('/local/roots', { method: 'POST', body: { path: folder }, timeoutMs: 120000 })
    const root = result?.root
    if (root?.id) await setFallbackRoot(root.id)
    return refreshLocalLibrary()
  }

  async function chooseLocalRoot() {
    if (typeof ctx.os?.pickOpenPath !== 'function') {
      message.set('The native folder picker is unavailable here. Enter an absolute backend folder path under Local music instead.')
      return null
    }
    const path = await ctx.os?.pickOpenPath?.({ directories: true, multiple: false, title: 'Choose a music folder' })
    if (!path) {
      message.set('No folder selected. In browser or remote views, enter an absolute backend folder path under Local music.')
      return null
    }
    return addLocalRoot(path)
  }

  async function rescanLocalLibrary(rootId = '') {
    await request('/local/rescan', { method: 'POST', body: rootId ? { root_id: rootId } : {}, timeoutMs: 120000 })
    return refreshLocalLibrary()
  }

  async function removeLocalRoot(rootId) {
    const id = safeText(rootId)
    if (!id) return false
    await request(`/local/roots/${encodeURIComponent(id)}`, { method: 'DELETE' })
    if (fallbackRootId.get() === id) await setFallbackRoot('')
    await refreshLocalLibrary()
    return true
  }

  async function stopActive(item) {
    if (item?.source === 'radio' || item?.source === 'local') stopInternalAudio()
    if (item?.source === 'spotify') {
      await spotifyRequest('/pause', { method: 'POST', body: spotifyCommandBody() })
    }
    if (item?.source === 'youtube') {
      // The embed surface owns the engine; leaving the item clears its reported
      // state so a stale iframe snapshot can never describe the next source.
      youtube.set({ ...youtube.get(), playing: false, ended: false })
    }
  }

  function runTransition(work) {
    const token = ++transition
    transitionChain = transitionChain.catch(() => {}).then(() => disposed ? false : work(token)).catch(error => {
      if (!disposed && token === transition) { status.set('error'); message.set(userFacingError(error)) }
      return false
    })
    return transitionChain
  }

  async function startSelected(nextIndex, token, contextPosition = null) {
    const item = queue.get()[nextIndex]
    if (!item || token !== transition || disposed) return
    const previousItem = current()
    if (previousItem && previousItem.id !== item.id) saveResumePosition(true)
    if (sleepBound && (sleepBound.id !== item.id || sleepBound.source !== item.source)) cancelSleepTimer('The source changed, so the sleep timer was cancelled. It never controls another device.')
    sleepEndedFor = null
    void loadResumeContext(item, token)
    index.set(nextIndex)
    persist()
    message.set('')
    if (item.source !== 'spotify') {
      spotifyProgressAnchor = null
      spotifyQueueGuard = null
    }
    if (item.source !== 'youtube') youtubeQueueGuard = null
    if (item.source === 'radio') {
      await startRadio(item, true, token)
      return
    }
    if (item.source === 'local') {
      await startLocal(item, token)
      return
    }
    if (item.source === 'youtube') {
      armYouTubeQueueGuard(item, token)
      youtubeHistoryRecorded = false
      progress.set({ positionMs: 0, durationMs: Math.max(0, Number(item.durationMs) || 0) })
      toggleYouTubeVideo(true)
      youtubeEngine = 'embed'
      watchAttempts = 0
      youtube.set({ status: 'loading', ready: false, engine: 'embed', watchUnavailable: false, url: item.url, title: item.title, subtitle: item.subtitle, artwork: item.artwork, durationMs: item.durationMs, playing: false, ended: false, error: '', reason: '', reloadToken: Number(youtube.get().reloadToken) || 0, item })
      progress.set({ positionMs: 0, durationMs: item.durationMs })
      status.set('paused')
      message.set('YouTube is loading in the FluidMusic player pane.')
      youtubeHistoryRecorded = false
      return
    }
    if (item.source === 'spotify') {
      armSpotifyQueueGuard(item, token)
      status.set('loading')
      try {
        const payload = Number.isInteger(contextPosition) ? { context_uri: item.uri, offset: contextPosition } : spotifyPlayPayload(item)
        await spotifyRequest('/play', { method: 'POST', body: spotifyCommandBody(payload) })
        recordHistory(item)
        spotifyStartedUri = item.uri
        if (token === transition) await refreshSpotify(token)
      } catch (error) {
        if (token === transition) {
          status.set('error')
          message.set(error?.message || 'Spotify Connect could not start this item. Open Spotify on a Connect device and try again.')
        }
      }
      return
    }
  }

  function playAt(nextIndex) {
    if (nextIndex < 0 || nextIndex >= queue.get().length) {
      status.set('idle')
      message.set('Add Spotify, radio, or local music to start a mixed queue.')
      return Promise.resolve()
    }
    return runTransition(async token => {
      if (token !== transition) return
      const previous = current()
      // A stale/unreachable previous engine must not trap the queue on that
      // source. Pause is best-effort; the switch to the new source still wins.
      try {
        await stopActive(previous)
      } catch (error) {
        addLog('error', 'source.stop-failed', { source: previous?.source || 'idle', error: userFacingError(error) })
      }
      if (token !== transition) return
      await startSelected(nextIndex, token)
    })
  }

  function toggle() {
    return runTransition(async token => {
      if (token !== transition) return
      const item = current()
      saveResumePosition(true)
      if (!item) { status.set('idle'); return }

      if (item.source === 'radio') {
        if (status.get() === 'playing' || status.get() === 'loading') {
          stopInternalAudio()
          if (token === transition) status.set('paused')
        } else {
          await startRadio(item, true, token)
        }
        return
      }
      if (item.source === 'local') {
        if ((status.get() === 'playing' || status.get() === 'loading') && audioSource === 'local' && audio) {
          audio.pause()
          if (token === transition) status.set('paused')
        } else if (audioSource === 'local' && audio) {
          try { await audio.play() } catch { if (token === transition) status.set('error') }
        } else {
          await startLocal(item, token)
        }
        return
      }
      if (item.source === 'youtube') {
        // A transport intent renews the transition, not the selected engine.
        // Rebind its completion guard or all subsequent iframe states go stale.
        armYouTubeQueueGuard(item, token)
        const playing = Boolean(youtube.get().playing)
        const sent = youtubeCommandSink ? youtubeCommandSink(playing ? 'pauseVideo' : 'playVideo', []) : false
        if (!sent && token === transition) message.set('The YouTube player is not ready yet. Open the player pane or retry.')
        return
      }
      const pause = status.get() === 'playing'
      status.set('loading')
      try {
        if (!pause) armSpotifyQueueGuard(item, token)
        const resume = spotifyStartedUri === item.uri
        await spotifyRequest(pause ? '/pause' : '/play', { method: 'POST', body: spotifyCommandBody(pause || resume ? {} : spotifyPlayPayload(item)) })
        if (!pause) recordHistory(item)
        if (!pause) spotifyStartedUri = item.uri
        if (token === transition) await refreshSpotify(token)
      } catch (error) {
        if (token === transition) {
          status.set('error')
          message.set(error?.message || 'Spotify Connect did not accept the transport request.')
        }
      }
    })
  }

  function stopPlayback() {
    return runTransition(async token => {
      if (token !== transition) return false
      const item = current()
      if (!item) return false
      if (item.source === 'youtube') {
        // Stop must not turn the provider's ended acknowledgement into Next.
        youtubeQueueGuard = null
        const sent = youtubeCommandSink?.('stopVideo', []) || false
        if (!sent) message.set('The YouTube player is not ready yet. Retry after it loads.')
        return sent
      }
      if (item.source === 'spotify') {
        await spotifyRequest('/pause', { method: 'POST', body: spotifyCommandBody() })
        if (token !== transition) return false
        await seekTo(0)
      } else if (item.source === 'local' && audioSource === 'local' && audio) {
        audio.pause()
        audio.currentTime = 0
      } else if (item.source === 'radio') stopInternalAudio()
      if (token !== transition) return false
      status.set('paused')
      progress.set({ ...progress.get(), positionMs: 0 })
      return true
    })
  }

  function next() {
    const item = current()
    if (item?.source === 'spotify' && (spotifyAutoplay.get() || /^spotify:(album|playlist):/.test(item.uri))) {
      return runTransition(async token => {
        if (token !== transition) return false
        await spotifyRequest('/next', { method: 'POST', body: spotifyCommandBody() })
        if (token === transition) await refreshSpotify(token)
      })
    }
    const nextIndex = nextQueueIndex(queue.get().length, index.get())
    return nextIndex < 0 ? playAt(-1) : playAt(nextIndex)
  }

  function previous() {
    const item = current()
    if (item?.source === 'spotify') {
      return runTransition(async token => {
        status.set('loading')
        try {
          await spotifyRequest('/previous', { method: 'POST', body: spotifyCommandBody() })
          if (token === transition) await refreshSpotify(token)
        } catch (error) {
          if (token === transition) { status.set('error'); message.set(error?.message || 'Spotify could not move to the previous track.') }
        }
      })
    }
    const previousIndex = previousQueueIndex(queue.get().length, index.get())
    return previousIndex < 0 ? playAt(-1) : playAt(previousIndex)
  }

  async function seekTo(positionMs) {
    const item = current()
    const durationMs = progress.get().durationMs
    const target = Math.max(0, Math.min(durationMs || 86_400_000, Number(positionMs) || 0))
    if (item?.source === 'local' && audioSource === 'local' && audio) {
      audio.currentTime = target / 1000
      progress.set({ positionMs: target, durationMs })
      return
    }
    if (item?.source === 'youtube') {
      const sent = youtubeCommandSink ? youtubeCommandSink('seekTo', [Math.round(target / 1000)]) : false
      if (sent) progress.set({ positionMs: target, durationMs })
      else message.set('The YouTube player is not ready yet. Open the player pane or retry.')
      return
    }
    if (item?.source === 'spotify') {
      await spotifyRequest('/seek', { method: 'PUT', body: spotifyCommandBody({ position_ms: Math.round(target) }) })
      progress.set({ positionMs: target, durationMs })
      await refreshSpotify()
    }

  }

  async function setShuffle(value) {
    if (current()?.source !== 'spotify') return
    const state = Boolean(value)
    await spotifyRequest('/shuffle', { method: 'PUT', body: spotifyCommandBody({ state }) })
    shuffle.set(state)
  }

  async function setRepeat(value) {
    if (current()?.source !== 'spotify') return
    const state = ['off', 'context', 'track'].includes(value) ? value : 'off'
    await spotifyRequest('/repeat', { method: 'PUT', body: spotifyCommandBody({ state }) })
    repeat.set(state)
  }

  function add(item, play = false, origin = '') {
    let normalized = normalizeQueueItem(item)
    if (normalized?.source === 'local' && normalized.localTrackId && !normalized.objectUrl) {
      // Durable history/queue references carry only the library ID; replay
      // revalidates availability against the CURRENT indexed library.
      const linked = localRegistry.get(normalized.localTrackId) || localRegistry.get(normalized.id)
      if (linked) normalized = normalizeQueueItem({ ...normalized, filePath: linked.filePath, objectUrl: linked.objectUrl, mimeType: linked.mimeType || normalized.mimeType, durationMs: linked.durationMs || normalized.durationMs, unavailable: linked.unavailable })
    }
    if (!normalized) {
      message.set('That item is not a supported public Spotify, HTTPS radio, or indexed local audio entry.')
      return false
    }
    if (normalized.source === 'local' && normalized.unavailable) {
      message.set('That local track is unavailable. Rescan its music folder first.')
      return false
    }
    if (normalized.source === 'local') {
      localRegistry.set(normalized.id, normalized)
      if (normalized.localTrackId) localRegistry.set(normalized.localTrackId, normalized)
    }
    if (origin && QUEUE_ORIGINS[origin]) normalized = { ...normalized, origin }
    rememberQueueEdit('Add to queue')
    const next = [...queue.get(), normalized]
    queue.set(next)
    if (index.get() === -1) {
      index.set(next.length - 1)
      status.set('paused')
    }
    persist()
    if (play) void playAt(next.length - 1)
    return true
  }

  function remove(at) {
    const items = queue.get()
    if (!Number.isInteger(at) || at < 0 || at >= items.length) return Promise.resolve(false)
    rememberQueueEdit('Remove from queue')
    if (at !== index.get()) {
      queue.set(items.filter((_, position) => position !== at))
      if (at < index.get()) index.set(index.get() - 1)
      persist()
      return Promise.resolve(true)
    }
    const wasPlaying = ['playing', 'loading'].includes(status.get())
    return runTransition(async token => {
      const items = queue.get()
      if (at < 0 || at >= items.length || token !== transition) return
      const currentIndex = index.get()
      const removingCurrent = at === currentIndex
      const previous = removingCurrent ? current() : null
      if (removingCurrent) await stopActive(previous)
      if (token !== transition) return
      const nextItems = items.filter((_, itemIndex) => itemIndex !== at)
      queue.set(nextItems)
      if (!nextItems.length) {
        index.set(-1)
        status.set('idle')
        persist()
        return
      }
      if (!removingCurrent) {
        if (at < currentIndex) index.set(currentIndex - 1)
        persist()
        return
      }
      const successor = Math.min(at, nextItems.length - 1)
      index.set(successor)
      persist()
      progress.set({ positionMs: 0, durationMs: 0 })
      spotifyQueueGuard = null
      spotifyProgressAnchor = null
      if (wasPlaying) await startSelected(successor, token)
      else status.set('paused')
    })
  }

  function move(at, direction) {
    const items = [...queue.get()]
    const target = at + direction
    if (!Number.isInteger(at) || !Number.isInteger(direction) || at < 0 || at >= items.length || target < 0 || target >= items.length) return
    rememberQueueEdit('Reorder queue')
    ;[items[at], items[target]] = [items[target], items[at]]
    const currentIndex = index.get()
    queue.set(items)
    if (currentIndex === at) index.set(target)
    else if (currentIndex === target) index.set(at)
    persist()
  }

  function toggleMute() {
    setVolume(volume.get() > 0 ? 0 : unmutedVolume)
  }

  function setVolume(value) {
    const next = clampVolume(value)
    volume.set(next)
    if (next > 0) { unmutedVolume = next; ctx.storage.set('unmutedVolume', next) }
    const version = ++volumeVersion
    if (volumeTimer) clearTimeout(volumeTimer)
    if (audio) audio.volume = next
    if (current()?.source === 'spotify') {
      const body = spotifyCommandBody({ volume_percent: Math.round(next * 100) })
      volumeTimer = setTimeout(() => {
        if (disposed || version !== volumeVersion || current()?.source !== 'spotify') return
        void spotifyRequest('/volume', { method: 'PUT', body }).catch(error => { if (version === volumeVersion) message.set(error?.message || 'Spotify volume could not be changed.') })
      }, 180)
    }
    if (current()?.source === 'youtube' && youtubeCommandSink) youtubeCommandSink('setVolume', [Math.round(next * 100)])

    persist()
  }

  function toggleFavorite(item) {
    const normalized = normalizeQueueItem(item)
    if (!normalized || normalized.source === 'local') return
    const existing = favorites.get()
    const has = existing.some(entry => entry.id === normalized.id)
    favorites.set(has ? existing.filter(entry => entry.id !== normalized.id) : [...existing, normalized])
    persist()
  }

  function clearQueue() {
    return runTransition(async token => {
      if (token !== transition) return false
      rememberQueueEdit('Clear queue')
      await stopActive(current())
      if (token !== transition) return false
      queue.set([])
      index.set(-1)
      spotifyQueueGuard = null
      youtubeQueueGuard = null
      spotifyProgressAnchor = null
      spotifyStartedUri = ''
      progress.set({ positionMs: 0, durationMs: 0 })
      status.set('idle')
      message.set('')
      persist()
      return true
    })
  }

  function resetSavedRadio() {
    favorites.set(favorites.get().filter(item => item.source !== 'radio'))
    persist()
  }

  function createPlaylist(name, description = '') {
    undoState.set(null)
    const now = new Date().toISOString()
    const playlist = { id: `playlist:${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`, name: safeText(name, 'Untitled collection'), description: safeText(description), createdAt: now, updatedAt: now, items: [], legacy: false }
    playlists.set([...playlists.get(), playlist])
    persistPlaylists()
    return playlist
  }

  function isEditablePlaylist(id) {
    return playlists.get().some(entry => entry.id === id && !entry.legacy)
  }

  function updatePlaylist(id, changes = {}) {
    if (!isEditablePlaylist(id)) return null
    undoState.set(null)
    let updated = null
    playlists.set(playlists.get().map(entry => {
      if (entry.id !== id) return entry
      updated = { ...entry, name: safeText(changes.name, entry.name), description: typeof changes.description === 'string' ? changes.description.trim() : entry.description, updatedAt: new Date().toISOString() }
      return updated
    }))
    persistPlaylists()
    return updated
  }

  function deletePlaylist(id) {
    const before = playlists.get()
    if (!before.some(entry => entry.id === id && !entry.legacy)) return false
    rememberPlaylistEdit('Delete playlist')
    playlists.set(before.filter(entry => entry.id !== id))
    persistPlaylists()
    return playlists.get().length !== before.length
  }

  function duplicatePlaylist(id) {
    const original = playlists.get().find(entry => entry.id === id)
    if (!original || original.legacy) return null
    const copy = createPlaylist(`${original.name} copy`, original.description)
    const items = original.items.map(item => ({ ...item }))
    playlists.set(playlists.get().map(entry => entry.id === copy.id ? { ...entry, items } : entry))
    persistPlaylists()
    return playlists.get().find(entry => entry.id === copy.id)
  }

  function addToPlaylist(id, value) {
    if (!isEditablePlaylist(id)) return false
    undoState.set(null)
    const normalized = normalizeQueueItem(value)
    if (!normalized) return false
    if (normalized.source !== 'local') { message.set('New FluidMusic collections are local-only. Use Up Next for cross-source listening.'); return false }
    if (normalized.source === 'local' && !normalized.localTrackId) { message.set('Session files cannot be saved to playlists. Index their folder to create persistent references.'); return false }
    if (normalized.source === 'local' && !normalized.unavailable) {
      localRegistry.set(normalized.id, normalized)
      if (normalized.localTrackId) localRegistry.set(normalized.localTrackId, normalized)
    }
    const stored = serializePlaylistItem(normalized)
    let found = false
    playlists.set(playlists.get().map(entry => {
      if (entry.id !== id) return entry
      found = true
      return { ...entry, items: [...entry.items, stored], updatedAt: new Date().toISOString() }
    }))
    if (found) persistPlaylists()
    return found
  }

  function removeFromPlaylist(id, at) {
    return removePlaylistItems(id, [at])
  }

  function moveInPlaylist(id, at, direction) {
    if (!isEditablePlaylist(id)) return false
    undoState.set(null)
    playlists.set(playlists.get().map(entry => {
      if (entry.id !== id) return entry
      const items = [...entry.items]
      const target = at + direction
      if (!Number.isInteger(at) || !Number.isInteger(direction) || at < 0 || at >= items.length || target < 0 || target >= items.length) return entry
      ;[items[at], items[target]] = [items[target], items[at]]
      return { ...entry, items, updatedAt: new Date().toISOString() }
    }))
    persistPlaylists()
  }

  function playlistItems(id) {
    const playlist = playlists.get().find(entry => entry.id === id)
    return hydrateLocalReferences(playlist?.items || [])
  }

  function playPlaylist(id, startAt = 0) {
    const items = playlistItems(id)
    if (!Number.isInteger(startAt) || startAt < 0 || startAt >= items.length) {
      message.set('This playlist is empty. Add tracks before playing it.')
      return Promise.resolve(false)
    }
    const selected = items[startAt]
    const playable = items.filter(item => item && !item.unavailable)
    if (!playable.length || selected?.unavailable) {
      message.set('The selected local track is missing. Rescan its folder or choose another track. Your queue has not changed.')
      return Promise.resolve(false)
    }
    const nextIndex = items.slice(0, startAt).filter(item => !item.unavailable).length
    return runTransition(async token => {
      if (token !== transition) return false
      rememberQueueEdit('Play collection')
      await stopActive(current())
      if (token !== transition) return false
      queue.set(playable.map(item => ({ ...item, origin: 'collection' })))
      index.set(nextIndex)
      persist()
      await startSelected(nextIndex, token)
      if (items.length !== playable.length) message.set(`${items.length - playable.length} missing local track(s) skipped. Saved playlist unchanged.`)
      return token === transition && status.get() !== 'error'
    })
  }

  function enqueuePlaylist(id) {
    const items = playlistItems(id)
    const playable = items.filter(item => !item.unavailable)
    if (!playable.length) { message.set('No playable tracks to add. Your queue has not changed.'); return 0 }
    rememberQueueEdit('Add collection')
    const before = queue.get().length
    queue.set([...queue.get(), ...playable.map(item => ({ ...item, origin: 'collection' }))])
    if (index.get() < 0) { index.set(before); status.set('paused') }
    persist()
    message.set(`Added ${playable.length} item(s) to the queue.${items.length > playable.length ? ` Skipped ${items.length - playable.length} missing track(s).` : ''}`)
    return playable.length
  }

  function saveQueueAsPlaylist(name) {
    const queued = queue.get()
    if (queued.some(item => item.source !== 'local' || !item.localTrackId)) {
      message.set('Collections accept indexed local tracks only. Remove cloud, radio, YouTube, and session-only items before saving this queue.')
      return null
    }
    const items = queued.map(serializePlaylistItem).filter(Boolean)
    if (!items.length) { message.set('There are no persistent items to save.'); return null }
    const playlist = createPlaylist(name)
    playlists.set(playlists.get().map(entry => entry.id === playlist.id ? { ...entry, items } : entry))
    persistPlaylists()
    return playlists.get().find(entry => entry.id === playlist.id)
  }

  function addManyToPlaylist(id, values) {
    if (!isEditablePlaylist(id)) return 0
    const raw = Array.isArray(values) ? values : []
    const items = raw.map(normalizeQueueItem)
    if (!raw.length || items.some(item => !item || item.source !== 'local' || !item.localTrackId)) {
      message.set('Collections accept indexed local tracks only. Nothing was saved.')
      return 0
    }
    undoState.set(null)
    let count = 0
    // Commit once, preserving duplicate occurrences and their order.
    playlists.set(playlists.get().map(entry => {
      if (entry.id !== id) return entry
      const stored = items.map(item => {
        if (!item.unavailable) {
          localRegistry.set(item.id, item)
          localRegistry.set(item.localTrackId, item)
        }
        return serializePlaylistItem(item)
      }).filter(Boolean)
      count = stored.length
      return { ...entry, items: [...entry.items, ...stored], updatedAt: new Date().toISOString() }
    }))
    if (count) persistPlaylists()
    return count
  }

  function rememberPlaylistEdit(label) {
    undoState.set({ label, playlists: playlists.get().map(entry => ({ ...entry, items: entry.items.map(item => ({ ...item })) })) })
  }

  function undoPlaylistEdit() {
    const saved = undoState.get()
    if (!saved) return false
    playlists.set(saved.playlists)
    undoState.set(null)
    persistPlaylists()
    return true
  }

  function removePlaylistItems(id, positions) {
    if (!isEditablePlaylist(id)) return 0
    const selected = new Set(positions.filter(Number.isInteger))
    if (!selected.size) return 0
    rememberPlaylistEdit('Remove tracks')
    let removed = 0
    playlists.set(playlists.get().map(entry => {
      if (entry.id !== id) return entry
      const items = entry.items.filter((_, at) => !selected.has(at))
      removed = entry.items.length - items.length
      return { ...entry, items, updatedAt: new Date().toISOString() }
    }))
    persistPlaylists()
    return removed
  }

  function deduplicatePlaylist(id) {
    const playlist = playlists.get().find(entry => entry.id === id)
    if (!playlist || playlist.legacy) return 0
    const seen = new Set()
    const duplicates = []
    playlist.items.forEach((item, at) => {
      const key = `${item.source}:${item.uri || item.localTrackId || item.streamUrl || item.id}`
      if (seen.has(key)) duplicates.push(at)
      else seen.add(key)
    })
    return removePlaylistItems(id, duplicates)
  }

  function exportPlaylists(id = '') {
    const entries = playlists.get().filter(entry => !id || entry.id === id).map(entry => {
      const raw = rawLegacyPlaylists.get(entry.id)
      return raw || normalizePlaylistState({ playlists: [entry] }).playlists[0]
    })
    return JSON.stringify({ format: 'fluid-music', version: 3, playlists: entries }, null, 2)
  }

  function importPlaylists(text) {
    if (typeof text !== 'string' || text.length > 2_000_000) throw new Error('Choose a FluidMusic JSON file smaller than 2 MB.')
    let data
    try { data = JSON.parse(text) } catch { throw new Error('That file is not valid JSON.') }
    if (data?.format !== 'fluid-music' || !Array.isArray(data.playlists) || data.playlists.length > 200) throw new Error('Choose a FluidMusic playlist export (up to 200 playlists).')
    if (data.playlists.some(entry => !entry || typeof entry.name !== 'string' || !Array.isArray(entry.items) || entry.items.length > 10000)) throw new Error('Invalid playlist structure or too many tracks.')
    const normalized = normalizePlaylistState(data)
    const supplied = data.playlists.reduce((count, entry) => count + entry.items.length, 0)
    const accepted = normalized.playlists.reduce((count, entry) => count + entry.items.length, 0)
    if (accepted !== supplied) throw new Error('The file contains unsupported or invalid tracks. Nothing was imported.')
    rememberPlaylistEdit('Import playlists')
    const imported = normalized.playlists.map((entry, at) => {
      const id = `playlist:${Date.now().toString(36)}${Math.random().toString(36).slice(2, 10)}`
      if (entry.legacy) rawLegacyPlaylists.set(id, { ...data.playlists[at], id })
      return { ...entry, id }
    })
    playlists.set([...playlists.get(), ...imported])
    persistPlaylists()
    return imported
  }

  const workspaceSection = atom('')
  function setWorkspaceView(view, section = '') {
    const next = isWorkspaceView(view)
    workspaceSection.set(section)
    workspaceView.set(next)
    ctx.storage.set('workspaceView', next)
  }

  function selectPlaylist(id) {
    selectedPlaylist.set(id)
    ctx.storage.set('selectedPlaylist', id)
  }


  function addYouTubeItem(value, select = true) {
    const item = normalizeQueueItem(value)
    if (!item || item.source !== 'youtube') throw new Error('Choose a valid YouTube video.')
    const before = queue.get().length
    if (!add(item, false)) return false
    if (select) void playAt(before)
    message.set(`Added “${item.title}” from YouTube.`)
    return true
  }

  async function addYouTubeUrl(url, select = true) {
    const data = await request('/youtube/resolve', { method: 'POST', body: { url } })
    return addYouTubeItem(data?.item, select)
  }

  async function searchYouTube(query) {
    const data = await request(`/youtube/search?q=${encodeURIComponent(query)}&limit=12`)
    return (Array.isArray(data?.items) ? data.items : []).map(normalizeQueueItem).filter(item => item?.source === 'youtube')
  }

  async function resolveYouTubeEmbedUrl(item) {
    const videoId = item?.source === 'youtube' ? safeText(item.id).replace(/^youtube:/, '') : ''
    if (!/^[A-Za-z0-9_-]{11}$/.test(videoId)) throw new Error('This YouTube item has an invalid video ID.')
    const data = await request(`/youtube/embed-host?video_id=${encodeURIComponent(videoId)}`)
    const url = safeText(data?.url)
    if (!url.startsWith('http://127.0.0.1:')) throw new Error('FluidMusic returned an invalid YouTube player URL.')
    return url
  }

  async function refreshQueuedYouTubeMetadata() {
    const stale = queue.get().filter(item => item.source === 'youtube' && (item.title === 'YouTube video' || item.subtitle === 'Embedded player'))
    if (!stale.length) return
    let changed = false
    for (const item of stale) {
      if (disposed) return
      try {
        const data = await request('/youtube/resolve', { method: 'POST', body: { url: item.url } })
        if (disposed) return
        const resolved = normalizeQueueItem(data?.item)
        if (!resolved) continue
        queue.set(queue.get().map(value => value.id === item.id ? resolved : value))
        if (current()?.id === resolved.id) youtube.set({ ...youtube.get(), title: resolved.title, subtitle: resolved.subtitle, artwork: resolved.artwork, item: resolved })
        changed = true
      } catch { /* Old queue labels remain usable when metadata is temporarily unavailable. */ }
    }
    if (changed && !disposed) persist()
  }

  const spotifyTrack = track => normalizeQueueItem({
    source: 'spotify', id: track?.id, title: track?.name, subtitle: (track?.artists || []).map(artist => artist.name).join(', '), uri: track?.uri,
    contextUri: track?.album?.uri, artwork: track?.album?.images?.[0]?.url, album: track?.album?.name, durationMs: track?.duration_ms, kind: 'track', explicit: track?.explicit
  })

  function setYouTubeCommandSink(sink) {
    youtubeCommandSink = !disposed && typeof sink === 'function' ? sink : null
  }

  function reportYouTubeState(state) {
    // Embed bridge adapter: surface relay reports bind to the exact selected
    // occurrence and the current transition generation; stale or foreign
    // reports are ignored, and completion advances the queue exactly once.
    if (!state || typeof state !== 'object' || disposed) return false
    const item = current()
    if (!item || item.source !== 'youtube') return false
    const expectedVideoId = safeText(item.id).replace(/^youtube:/, '')
    if (state.videoId && state.videoId !== expectedVideoId) return false
    if (state.engine && state.engine !== youtubeEngine) return false
    if (state.kind === 'ready') {
      youtube.set({ ...youtube.get(), status: 'ready', ready: true, error: '', reason: '' })
      recordHealth('youtube', 'ready', 'YouTube player is ready.')
      if (['loading', 'error'].includes(status.get())) status.set('paused')
      if (/^The YouTube player is not ready yet\./.test(message.get())) message.set('')
      return true
    }
    const guard = youtubeQueueGuard
    if (guard && guard.token !== transition) return false
    if (state.kind === 'error' || state.kind === 'autoplay-blocked') {
      const failure = classifyYouTubeFailure(state.kind === 'error' ? { kind: 'player-error', errorCode: state.errorCode } : { kind: 'autoplay-blocked' })
      youtube.set({ ...youtube.get(), status: failure.reason === 'autoplay-blocked' ? 'paused' : 'error', reason: failure.reason, error: failure.message, action: failure.action, retryable: failure.retryable, fallbackEligible: failure.fallbackEligible })
      recordHealth('youtube', failure.retryable ? 'degraded' : 'unavailable', failure.message, failure.action)
      youtube.set({ ...youtube.get(), playing: false, ended: false })
      status.set(failure.reason === 'autoplay-blocked' ? 'paused' : 'error')
      if (failure.message) message.set(`${failure.message} ${failure.remedy}`.trim())
      return true
    }
    if (state.kind !== 'state') return false
    const previousYouTube = youtube.get()
    const hasPlaying = typeof state.playing === 'boolean'
    const hasEnded = typeof state.ended === 'boolean'
    const nextPlaying = hasPlaying ? state.playing : Boolean(previousYouTube.playing)
    youtube.set({ ...previousYouTube, ready: true, status: 'ready', playing: nextPlaying, ...(hasEnded ? { ended: state.ended } : {}) })
    if (nextPlaying) recordHealth('youtube', 'ready', 'YouTube player reporting playback.')
    const previousProgress = progress.get()
    progress.set({
      positionMs: Number.isFinite(Number(state.positionMs)) ? Math.max(0, Number(state.positionMs)) : previousProgress.positionMs,
      durationMs: Number.isFinite(Number(state.durationMs)) ? Math.max(0, Number(state.durationMs)) : previousProgress.durationMs,
    })
    saveResumePosition(false)
    if (hasPlaying) status.set(nextPlaying ? 'playing' : 'paused')
    if (nextPlaying && !youtubeHistoryRecorded) {
      youtubeHistoryRecorded = true
      recordHistory(item)
    }
    if (state.ended) {
      clearResumeOnEnded(item)
      if (sleepTimer.get().mode === 'end-of-item' && sleepBoundMatches(item)) finishSleepAtEndOfItem(item)
      else requestYouTubeQueueAdvance()
    }
    return true
  }

  function attemptYouTubeWatchFallback() {
    const item = current()
    if (!item || item.source !== 'youtube' || youtubeEngine === 'watch') return false
    if (!youtube.get().fallbackEligible) return false
    if (!watchCapability.available) {
      youtube.set({ ...youtube.get(), watchUnavailable: true })
      message.set('First-party watch fallback needs an owned host view capability this Hermes build does not provide. Skip or choose another video.')
      recordHealth('youtube', 'degraded', 'Owned first-party watch view is not available on this host.', 'diagnose')
      return false
    }
    if (watchAttempts >= 1) {
      message.set('The first-party watch fallback was already tried for this video. Skip or choose another video.')
      return false
    }
    watchAttempts += 1
    youtubeEngine = 'watch'
    // Position and the once-per-transition history flag survive the switch;
    // exactly one engine is active because the surface renders either/or.
    youtube.set({ ...youtube.get(), engine: 'watch', status: 'switching', error: '', reason: '' })
    status.set('loading')
    message.set('Switching player…')
    return true
  }

  // Hide ONLY the video surface: the iframe/host view stays mounted and the
  // command sink stays attached, so the one active engine keeps playing audio.
  function toggleYouTubeVideo(value) {
    const next = typeof value === 'boolean' ? value : !youtubeVideoHidden.get()
    youtubeVideoHidden.set(next)
    ctx.storage.set('youtubeVideoHidden', next)
    return next
  }


  async function loadSettings() {
    try {
      const data = await request('/settings')
      const rootId = safeText(data?.fallback_root_id)
      fallbackRootId.set(rootId)
      ctx.storage.set('fallbackRootId', rootId)
      const clientId = safeText(data?.spotify_client_id)
      spotifyClientId.set(clientId)
      ctx.storage.set('spotifyClientId', clientId)
    } catch { /* Cached folder stays usable when settings cannot be read. */ }
  }

  async function setFallbackRoot(value) {
    const id = safeText(value)
    const data = await request('/settings', { method: 'PUT', body: { fallback_root_id: id } })
    const saved = safeText(data?.fallback_root_id)
    fallbackRootId.set(saved)
    ctx.storage.set('fallbackRootId', saved)
    if (saved) message.set('Local folder selected for recursive scanning and YouTube audio fallback.')
    return saved
  }

  async function setSpotifyClientId(value) {
    const clientId = safeText(value)
    if (!clientId) throw new Error('Enter your Spotify Client ID first.')
    const data = await request('/settings', { method: 'PUT', body: { spotify_client_id: clientId } })
    const saved = safeText(data?.spotify_client_id, clientId)
    spotifyClientId.set(saved)
    ctx.storage.set('spotifyClientId', saved)
    message.set('Spotify Client ID saved. You can now connect.')
    return saved
  }


  // User-requested local save (also used as the playback fallback): download
  // audio-only m4a into the approved root, index it, and place it Up Next.
  // It never selects the source item or starts/stops any playback engine.
  async function downloadYouTubeAudio(item = current()) {
    if (!item || item.source !== 'youtube') return false
    const url = safeText(item.url)
    if (!url) { message.set('This item has no source URL to download from.'); return false }
    if (!fallbackRootId.get()) { message.set('Choose a local music folder before using the audio fallback.'); return false }
    // A background download is NOT a transport transition: never rewrite the
    // shared status. Message-only progress keeps whatever is playing intact.
    message.set('Downloading audio to your music folder…')
    try {
      const result = await request('/youtube/fallback/audio', { method: 'POST', body: { url }, timeoutMs: 120000 })
      const title = safeText(result?.title, item.title || 'YouTube audio')
      if (!result?.registered || !result?.track_id) {
        message.set(`Saved “${title}” to your music folder. Rescan it to add the track to your library.`)
        return true
      }
      await refreshLocalLibrary()
      const local = localTracks.get().find(track => String(track.localTrackId) === String(result.track_id))
      if (local) addNext(local)
      message.set(`“${title}” saved to your music folder and added to your local library${local ? ' and Up Next' : ''}.`)
      return true
    } catch (error) {
      message.set(error?.message || 'The audio fallback could not complete.')
      return false
    }
  }

  async function assessSpotifyLocalPlayback() {
    let product = ''
    try {
      const data = await request('/spotify/local-capability')
      product = safeText(data?.account_product)
    } catch { product = '' }
    let sdkPresent = false
    let emeSupported = false
    let checked = false
    try {
      if (typeof window !== 'undefined') {
        sdkPresent = typeof window.Spotify?.Player === 'function'
        if (typeof navigator !== 'undefined' && typeof navigator.requestMediaKeySystemAccess === 'function') {
          try {
            await navigator.requestMediaKeySystemAccess('com.widevine.alpha', [{ initDataTypes: ['cenc'], videoCapabilities: [{ contentType: 'video/mp4;codecs="avc1.42E01E"' }] }])
            emeSupported = true
          } catch { emeSupported = false }
        }
        checked = true
      }
    } catch { checked = false }
    const capability = spotifyLocalPlaybackCapability({ product, sdkPresent, emeSupported, checked })
    spotifyLocalCapability.set(capability)
    return capability
  }

  function retryYouTube() {
    const item = current()
    if (!item || item.source !== 'youtube') return Promise.resolve(false)
    if (!tryRetry('youtube')) return Promise.resolve(false)
    youtube.set({ ...youtube.get(), status: 'loading', error: '', reason: '', reloadToken: (Number(youtube.get().reloadToken) || 0) + 1 })
    return playAt(index.get()).then(() => true)
  }

  async function searchSpotify(query) {
    const data = await spotifyRequest(`/search?q=${encodeURIComponent(query)}&type=track&limit=10&offset=0`)
    const tracks = data?.tracks?.items || []
    return tracks.map(spotifyTrack).filter(Boolean)
  }

  async function searchSpotifyCatalog(query, offset = 0) {
    const data = await spotifyRequest(`/search?q=${encodeURIComponent(query)}&type=track,album,artist,playlist&limit=10&offset=${Math.max(0, Number(offset) || 0)}`)
    const tracks = (data?.tracks?.items || []).map(spotifyTrack).filter(Boolean)
    const albums = (data?.albums?.items || []).map(album => normalizeQueueItem({ source: 'spotify', id: album.id, title: album.name, subtitle: (album.artists || []).map(artist => artist.name).join(', '), uri: album.uri, artwork: album.images?.[0]?.url, kind: 'album' })).filter(Boolean)
    const spotifyPlaylists = (data?.playlists?.items || []).filter(Boolean).map(playlist => normalizeQueueItem({ source: 'spotify', id: playlist.id, title: playlist.name, subtitle: playlist.owner?.display_name || 'Spotify playlist', uri: playlist.uri, artwork: playlist.images?.[0]?.url, kind: 'playlist' })).filter(Boolean)
    const artists = (data?.artists?.items || []).map(artist => ({ id: safeText(artist.id), source: 'spotify', kind: 'artist', title: safeText(artist.name, 'Artist'), subtitle: `${Number(artist.followers?.total || 0).toLocaleString()} followers`, artwork: safeText(artist.images?.[0]?.url), uri: safeText(artist.uri), genres: Array.isArray(artist.genres) ? artist.genres.slice(0, 3) : [] }))
    const cursors = { tracks: Boolean(data?.tracks?.next), albums: Boolean(data?.albums?.next), playlists: Boolean(data?.playlists?.next), artists: Boolean(data?.artists?.next) }
    return { tracks, albums, playlists: spotifyPlaylists, artists, cursors, offset: Math.max(0, Number(offset) || 0) }
  }

  async function loadSpotifyPlaylists(offset = 0) {
    const data = await spotifyRequest(`/playlists?limit=50&offset=${Math.max(0, Number(offset) || 0)}`)
    return { items: (data?.items || []).filter(Boolean).map(playlist => ({ id: safeText(playlist.id), name: safeText(playlist.name, 'Untitled playlist'), description: safeText(playlist.description), owner: safeText(playlist.owner?.display_name, safeText(playlist.owner?.id)), artwork: safeText(playlist.images?.[0]?.url), uri: safeText(playlist.uri), visibility: playlist.public === true ? 'Public' : playlist.public === false ? 'Private' : 'Unlisted', collaborative: Boolean(playlist.collaborative), trackCount: Math.max(0, Number(playlist.items?.total ?? playlist.tracks?.total) || 0) })), total: Math.max(0, Number(data?.total) || 0), next: Boolean(data?.next) }
  }

  async function loadSpotifyPlaylist(playlist, offset = 0) {
    const uri = safeText(playlist?.uri)
    const id = /^spotify:playlist:[A-Za-z0-9]+$/.test(uri) ? uri.split(':')[2] : safeText(playlist?.id)
    if (!/^[A-Za-z0-9]+$/.test(id)) throw new Error('Choose a valid Spotify playlist first.')
    const start = Math.max(0, Math.floor(Number(offset) || 0))
    const data = await spotifyRequest(`/playlists/${encodeURIComponent(id)}/tracks?limit=50&offset=${start}`)
    if (!Array.isArray(data?.items)) throw new Error('Spotify did not return playlist tracks. Retry or reconnect Spotify.')
    const tracks = [], unavailable = []
    data.items.forEach((entry, at) => {
      // An explicit null track/item means removed/unavailable — never fall
      // back to the wrapper object itself.
      const raw = entry && typeof entry === 'object' && ('track' in entry || 'item' in entry) ? (entry.track ?? entry.item) : entry
      const position = start + at
      const contextUri = `spotify:playlist:${id}`
      const track = spotifyTrack(raw)
      if (!track || raw?.is_playable === false || raw?.is_local) {
        // Unknown/unavailable/restricted entries stay visible at their exact
        // occurrence position — never silently dropped, never playable.
        unavailable.push({ ...(track || {}), source: 'spotify', kind: 'unavailable', unavailable: true, playable: false, id: track?.id || `unavailable:${id}:${position}`, title: track?.title || 'Unavailable track', unavailableReason: spotifyEntryUnavailableReason(raw), contextUri, contextPosition: position })
        return
      }
      tracks.push({ ...track, relinked: Boolean(raw?.linked_from), subtitle: raw?.linked_from ? `${track.subtitle} · relinked by Spotify` : track.subtitle, contextUri, contextPosition: position })
    })
    const rows = [...tracks, ...unavailable].sort((a, b) => a.contextPosition - b.contextPosition)
    const total = Number.isFinite(data.total) ? Math.max(0, data.total) : start + data.items.length
    const nextOffset = start + data.items.length
    return { playlist, tracks, unavailable, rows, total, next: Boolean(data.next) || nextOffset < total, nextOffset, skipped: unavailable.length }
  }

  function playSpotifyPlaylistTrack(queueItem, track) {
    if (track?.unavailable || track?.playable === false) {
      message.set(track?.unavailableReason || 'That entry is unavailable on Spotify.')
      return Promise.resolve(false)
    }
    if (!/^spotify:playlist:[A-Za-z0-9]+$/.test(queueItem?.uri || '') || track?.contextUri !== queueItem.uri || !Number.isInteger(track.contextPosition) || track.contextPosition < 0 || track.contextPosition > 10000) {
      message.set('Refresh this Spotify playlist before choosing the track.')
      return Promise.resolve(false)
    }
    return runTransition(async token => {
      if (token !== transition) return false
      let at = queue.get().indexOf(queueItem)
      if (at < 0) { message.set('That playlist is no longer in the queue.'); return false }
      const previous = current()
      if (previous?.source !== 'spotify') await stopActive(previous)
      if (token !== transition) return false
      at = queue.get().indexOf(queueItem)
      if (at < 0) return false
      await startSelected(at, token, track.contextPosition)
      return token === transition && status.get() !== 'error'
    })
  }

  async function resolvePlaylistSave(item, mode, options = {}) {
    const normalized = normalizeQueueItem(item)
    if (!normalized) throw new Error('Choose a supported track or playlist.')
    if (normalized.source !== 'local') throw new Error('New FluidMusic collections accept indexed local tracks only.')
    if (!normalized.localTrackId) throw new Error('Index this file’s folder before saving it to a playlist.')
    const checkCancelled = () => { if (disposed || options.signal?.aborted) throw new Error('Save cancelled. Nothing was changed.') }
    checkCancelled()
    return { items: [serializePlaylistItem(normalized)], skipped: 0 }
  }

  async function saveToPlaylist({ id = '', name = '', item, mode = 'tracks', signal, onProgress } = {}) {
    // Resolve all pages first. No empty destination or partial copy is published on failure/cancel.
    if (!id && !safeText(name)) throw new Error('Enter a playlist name.')
    if (id && playlists.get().some(entry => entry.id === id && entry.legacy)) throw new Error('Legacy mixes are read-only and cannot be save destinations.')
    if (id && !playlists.get().some(entry => entry.id === id && !entry.legacy)) throw new Error('Choose an existing writable local collection.')
    const resolved = await resolvePlaylistSave(item, mode, { signal, onProgress })
    if (disposed || signal?.aborted) throw new Error('Save cancelled. Nothing was changed.')
    const existing = playlists.get()
    if (id && !existing.some(entry => entry.id === id)) throw new Error('The destination was deleted. Nothing was saved.')
    const now = new Date().toISOString()
    const destinationId = id || `playlist:${Date.now().toString(36)}${Math.random().toString(36).slice(2, 10)}`
    const next = id ? existing.map(entry => entry.id === id ? { ...entry, items: [...entry.items, ...resolved.items], updatedAt: now } : entry) : [...existing, { id: destinationId, name: safeText(name), description: '', createdAt: now, updatedAt: now, items: resolved.items, legacy: false }]
    const state = playlistStorageState(next)
    ctx.storage.set('playlistState', state)
    if (JSON.stringify(ctx.storage.get('playlistState', null)) !== JSON.stringify(state)) throw new Error('Playlist storage could not confirm the save. Check available storage and retry.')
    undoState.set(null)
    playlists.set(next)
    return { playlist: next.find(entry => entry.id === destinationId), added: resolved.items.length, skipped: resolved.skipped }
  }

  function restartSpotifyPolling() {
    if (spotifyTimer) clearInterval(spotifyTimer)
    spotifyTimer = null
    // A disposed controller must never resurrect polling (late surface
    // unmount/remount after plugin disposal is not playback intent).
    if (disposed) return
    spotifyTimer = setInterval(() => {
      void refreshSpotify()
      void refreshSpotifyDevices()
    }, 1000 * (pollOpen ? pollIntervalOpen : pollIntervalClosed))
  }

  function setPollingOpen(open) {
    pollOpen = Boolean(open)
    restartSpotifyPolling()
  }

  async function loadConfig() {
    try {
      const config = await request('/config')
      if (disposed) return
      const settings = config?.settings || config || {}
      pollIntervalOpen = Math.max(8, Number(settings.poll_interval_open) || pollIntervalOpen)
      pollIntervalClosed = Math.max(20, Number(settings.poll_interval_closed) || pollIntervalClosed)
      restartSpotifyPolling()
    } catch { /* Default polling intervals remain safe when config is unavailable. */ }
  }

  restartSpotifyPolling()
  spotifyProgressTimer = setInterval(updateSpotifyProgress, 500)
  void loadConfig()
  void loadSettings()
  void refreshSpotify()
  void refreshSpotifyAuth()
  void refreshSpotifyDevices()
  void refreshLocalLibrary().catch(() => {})
  void refreshHistory().catch(() => {})
  void loadHistoryRetention().catch(() => {})
  void refreshQueuedYouTubeMetadata()
  ctx.onDispose(() => {
    disposed = true
    transition += 1
    clearInterval(spotifyTimer)
    clearInterval(spotifyProgressTimer)
    clearInterval(sleepInterval)
    sleepInterval = null
    clearAuthPoll()
    clearTimeout(volumeTimer)
    stopInternalAudio()
    youtubeCommandSink = null
    new Set([...queue.get(), ...localRegistry.values()]).forEach(revokeLocal)

  })

  // ---- Queue editing, one-step undo and provenance (FM-20) ----
  function rememberQueueEdit(label) {
    queueUndo.set({ label, queue: queue.get().map(item => ({ ...item })), index: index.get() })
  }

  function addNext(item, origin = '') {
    let normalized = normalizeQueueItem(item)
    if (!normalized) { message.set('That item is not a supported public Spotify, HTTPS radio, or indexed local audio entry.'); return false }
    if (normalized.source === 'local' && normalized.unavailable) { message.set('That local track is unavailable. Rescan its music folder first.'); return false }
    if (normalized.source === 'local') {
      localRegistry.set(normalized.id, normalized)
      if (normalized.localTrackId) localRegistry.set(normalized.localTrackId, normalized)
    }
    if (origin && QUEUE_ORIGINS[origin]) normalized = { ...normalized, origin }
    rememberQueueEdit('Play next')
    const items = queue.get()
    const at = index.get()
    const insertAt = at >= 0 && at < items.length ? at + 1 : items.length
    queue.set([...items.slice(0, insertAt), normalized, ...items.slice(insertAt)])
    if (index.get() < 0) { index.set(insertAt); status.set('paused') }
    persist()
    message.set(`Added “${normalized.title}” to play next.`)
    return true
  }

  function removeQueueItems(positions) {
    const items = queue.get()
    const set = new Set((Array.isArray(positions) ? positions : []).filter(p => Number.isInteger(p) && p >= 0 && p < items.length))
    if (!set.size) return false
    rememberQueueEdit('Remove selected')
    const at = index.get()
    const previous = current()
    const removingCurrent = set.has(at)
    const nextItems = items.filter((_, p) => !set.has(p))
    let nextIndex = -1
    if (nextItems.length) {
      if (!removingCurrent) {
        nextIndex = at - [...set].filter(p => p < at).length
      } else {
        const after = items.findIndex((_, p) => p > at && !set.has(p))
        const before = items.map((_, p) => p).filter(p => p < at && !set.has(p)).pop()
        nextIndex = nextItems.indexOf(items[after >= 0 ? after : before])
      }
    }
    const wasPlaying = ['playing', 'loading'].includes(status.get())
    return runTransition(async token => {
      if (token !== transition) return false
      if (removingCurrent) await stopActive(previous)
      if (token !== transition) return false
      queue.set(nextItems)
      index.set(nextIndex)
      persist()
      if (!nextItems.length) { status.set('idle'); message.set(''); return true }
      if (removingCurrent) {
        progress.set({ positionMs: 0, durationMs: 0 })
        spotifyQueueGuard = null
        spotifyProgressAnchor = null
        if (wasPlaying) await startSelected(nextIndex, token)
        else { status.set('paused'); message.set(`Removed ${set.size} item(s). Press play to resume.`) }
      } else message.set(`Removed ${set.size} item(s) from the queue.`)
      return true
    })
  }

  function moveQueueItems(positions, direction) {
    const items = queue.get()
    const set = new Set((Array.isArray(positions) ? positions : []).filter(p => Number.isInteger(p) && p >= 0 && p < items.length))
    if (!set.size || (direction !== -1 && direction !== 1)) return false
    if ((direction === -1 && Math.min(...set) === 0) || (direction === 1 && Math.max(...set) === items.length - 1)) return false
    rememberQueueEdit('Move selected')
    const next = [...items]
    const order = [...set].sort((a, b) => direction === -1 ? a - b : b - a)
    for (const p of order) { const t = p + direction; [next[p], next[t]] = [next[t], next[p]] }
    const currentItem = items[index.get()]
    const nextIndex = currentItem ? next.indexOf(currentItem) : index.get()
    queue.set(next)
    if (nextIndex >= 0) index.set(nextIndex)
    persist()
    return true
  }

  function clearUpcoming() {
    const items = queue.get()
    const at = index.get()
    if (at < 0 || at >= items.length - 1) return false
    rememberQueueEdit('Clear upcoming')
    queue.set(items.slice(0, at + 1))
    persist()
    message.set('Cleared everything after the current item. The current item keeps playing.')
    return true
  }

  function undoQueueEdit() {
    const saved = queueUndo.get()
    if (!saved) return false
    queueUndo.set(null)
    const previous = current()
    const restored = saved.queue[saved.index] || null
    queue.set(saved.queue)
    index.set(saved.index)
    persist()
    const sameOccurrence = previous && restored && previous.id === restored.id && previous.source === restored.source
    if (sameOccurrence) { message.set(`Undone: ${saved.label}.`); return true }
    if (!previous) {
      status.set(saved.queue.length ? 'paused' : 'idle')
      message.set(`Undone: ${saved.label}.`)
      return true
    }
    // The edit changed which occurrence is current: stop the engine the edit
    // started and pause honestly. Undo never auto-resumes playback.
    return runTransition(async token => {
      if (token !== transition) return false
      await stopActive(previous)
      if (token === transition) { status.set(saved.queue.length ? 'paused' : 'idle'); message.set(`Undone: ${saved.label}. Press play to resume.`) }
      return true
    })
  }

  // ---- Resumable listening sessions (FM-20): safe-reference snapshots ----
  const persistSessions = () => ctx.storage.set('listeningSessions', listeningSessions.get())

  function saveListeningSession(name) {
    const queued = queue.get()
    // Session-only opened files have no durable reference: skip them honestly
    // instead of persisting dead unavailable entries.
    const durable = queued.filter(item => item && !(item.source === 'local' && !item.localTrackId))
    const items = durable.map(serializePlaylistItem).filter(Boolean)
    const skipped = queued.length - items.length
    if (!items.length) { message.set('There are no durable items to save. Index session-only files first.'); return null }
    const session = { id: makeId('session', Date.now().toString(36)), name: safeText(name, 'Listening session').slice(0, 120), createdAt: new Date().toISOString(), items }
    listeningSessions.set([session, ...listeningSessions.get()].slice(0, 50))
    persistSessions()
    message.set(`Saved “${session.name}” (${items.length} item(s)${skipped ? `, ${skipped} session-only skipped` : ''}).`)
    return session
  }

  function listeningSessionPreview(id) {
    const session = listeningSessions.get().find(entry => entry.id === id)
    if (!session) return null
    const rows = session.items.map(reference => {
      const normalized = normalizeQueueItem(reference)
      if (!normalized) return { item: reference, available: false, reason: 'Unsupported reference' }
      if (normalized.source === 'local') {
        const linked = localRegistry.get(normalized.localTrackId) || localRegistry.get(normalized.id)
        if (!linked || linked.unavailable) return { item: normalized, available: false, reason: 'Missing local file · rescan its folder' }
        return { item: { ...normalized, filePath: linked.filePath, objectUrl: linked.objectUrl, mimeType: linked.mimeType || normalized.mimeType, durationMs: linked.durationMs || normalized.durationMs }, available: true }
      }
      return { item: normalized, available: true }
    })
    return { session, rows, unavailable: rows.filter(row => !row.available) }
  }

  function restoreListeningSession(id, mode) {
    const preview = listeningSessionPreview(id)
    if (!preview) return false
    const playable = preview.rows.filter(row => row.available).map(row => row.item)
    if (!playable.length) { message.set('Nothing in this session is currently available. Rescan local folders or reconnect providers, then try again.'); return false }
    const skipped = preview.rows.length - playable.length
    if (mode === 'append') {
      rememberQueueEdit('Append session')
      const before = queue.get().length
      queue.set([...queue.get(), ...playable])
      if (index.get() < 0) { index.set(before); status.set('paused') }
      persist()
      message.set(`Appended ${playable.length} item(s)${skipped ? `; ${skipped} unavailable skipped` : ''}. Press play to listen.`)
      return true
    }
    rememberQueueEdit('Restore session')
    return runTransition(async token => {
      if (token !== transition) return false
      await stopActive(current())
      if (token !== transition) return false
      queue.set(playable)
      index.set(0)
      status.set('paused')
      persist()
      message.set(`Restored “${preview.session.name}” (${playable.length} item(s)${skipped ? `, ${skipped} unavailable skipped` : ''}). Press play to listen.`)
      return true
    })
  }

  function deleteListeningSession(id) {
    const before = listeningSessions.get()
    const next = before.filter(entry => entry.id !== id)
    if (next.length === before.length) return false
    listeningSessions.set(next)
    persistSessions()
    return true
  }

  // ---- Long-form resume, bookmarks and source-aware sleep timer (FM-21) ----
  const monotonicNow = () => (typeof performance === 'object' && performance && typeof performance.now === 'function' ? performance.now() : Date.now())

  function sleepBoundMatches(item) {
    return Boolean(sleepBound && item && sleepBound.id === item.id && sleepBound.source === item.source)
  }

  function loadResumeContext(item, token) {
    const key = mediaKeyFor(item)
    if (!isLongFormEligible(item) || !key) {
      if (token === transition && current()?.id === item.id) { resumeOffer.set(null); bookmarks.set([]) }
      return Promise.resolve()
    }
    return Promise.all([
      request(`/resume?media_key=${encodeURIComponent(key)}`).catch(() => null),
      request(`/bookmarks?media_key=${encodeURIComponent(key)}`).catch(() => null),
    ]).then(([resumeData, bookmarkData]) => {
      if (token !== transition || current()?.id !== item.id) return
      const saved = normalizeResumePosition(resumeData?.resume)
      const position = saved && saved.mediaKey === key ? saved.positionMs : 0
      const duration = saved && saved.mediaKey === key && saved.durationMs > 0 ? saved.durationMs : Number(item.durationMs) || 0
      // Explicit Resume/Start over only — never an automatic seek on selection.
      const offerable = position >= 15000 && (duration <= 0 || position < duration - 15000)
      resumeOffer.set(offerable ? { mediaKey: key, positionMs: position, durationMs: duration, title: item.title } : null)
      bookmarks.set((Array.isArray(bookmarkData?.items) ? bookmarkData.items : []).map(normalizeBookmark).filter(Boolean))
    })
  }

  function saveResumePosition(force = false) {
    const item = current()
    const key = mediaKeyFor(item)
    if (!isLongFormEligible(item) || !key) return
    if (!force && monotonicNow() - lastResumeSaveAt < 15000) return
    const { positionMs, durationMs } = progress.get()
    if (positionMs < 15000) return
    if (durationMs > 0 && positionMs >= durationMs - 15000) return
    lastResumeSaveAt = monotonicNow()
    void request('/resume', { method: 'PUT', body: { media_key: key, position_ms: Math.round(positionMs), duration_ms: Math.round(durationMs) } }).catch(() => {})
  }

  function clearResumeOnEnded(item) {
    const key = mediaKeyFor(item)
    if (!isLongFormEligible(item) || !key) return
    if (current()?.id === item.id) resumeOffer.set(null)
    void request(`/resume?media_key=${encodeURIComponent(key)}`, { method: 'DELETE' }).catch(() => {})
  }

  function resumeHere() {
    const offer = resumeOffer.get()
    if (!offer || mediaKeyFor(current()) !== offer.mediaKey) return false
    resumeOffer.set(null)
    void seekTo(offer.positionMs)
    message.set(`Resumed at ${formatPositionMs(offer.positionMs)}.`)
    return true
  }

  function startOver() {
    const offer = resumeOffer.get()
    const key = offer && mediaKeyFor(current()) === offer.mediaKey ? offer.mediaKey : mediaKeyFor(current())
    if (!key) return false
    resumeOffer.set(null)
    void request(`/resume?media_key=${encodeURIComponent(key)}`, { method: 'DELETE' }).catch(() => {})
    void seekTo(0)
    message.set('Starting over from the beginning.')
    return true
  }

  const sortBookmarks = entries => [...entries].sort((a, b) => a.positionMs - b.positionMs || a.id - b.id)

  function refreshBookmarks() {
    const key = mediaKeyFor(current())
    if (!key) { bookmarks.set([]); return Promise.resolve([]) }
    return request(`/bookmarks?media_key=${encodeURIComponent(key)}`)
      .then(data => {
        const items = (Array.isArray(data?.items) ? data.items : []).map(normalizeBookmark).filter(Boolean)
        if (mediaKeyFor(current()) === key) bookmarks.set(items)
        return items
      })
      .catch(() => [])
  }

  async function addBookmark(label = '') {
    const item = current()
    const key = mediaKeyFor(item)
    if (!isLongFormEligible(item) || !key) { message.set('Bookmarks are available for long-form YouTube and local items (10 minutes or longer).'); return null }
    const positionMs = Math.round(progress.get().positionMs)
    try {
      const data = await request('/bookmarks', { method: 'POST', body: { media_key: key, position_ms: positionMs, label } })
      const bookmark = normalizeBookmark(data?.bookmark)
      if (bookmark && mediaKeyFor(current()) === key) bookmarks.set(sortBookmarks([...bookmarks.get(), bookmark]))
      message.set(`Bookmark saved at ${formatPositionMs(positionMs)}.`)
      return bookmark
    } catch (error) { message.set(userFacingError(error, 'That bookmark could not be saved.')); return null }
  }

  async function editBookmark(id, changes = {}) {
    const body = {}
    if (changes.positionMs !== undefined) body.position_ms = Math.round(Number(changes.positionMs) || 0)
    if (changes.label !== undefined) body.label = changes.label
    try {
      const data = await request(`/bookmarks/${Number(id)}`, { method: 'PUT', body })
      const bookmark = normalizeBookmark(data?.bookmark)
      if (bookmark) bookmarks.set(sortBookmarks(bookmarks.get().map(entry => entry.id === bookmark.id ? bookmark : entry)))
      return bookmark
    } catch (error) { message.set(userFacingError(error, 'That bookmark could not be updated.')); return null }
  }

  async function deleteBookmark(id) {
    try {
      await request(`/bookmarks/${Number(id)}`, { method: 'DELETE' })
      bookmarks.set(bookmarks.get().filter(entry => entry.id !== Number(id)))
      return true
    } catch (error) { message.set(userFacingError(error, 'That bookmark could not be deleted.')); return false }
  }

  function jumpToBookmark(id) {
    const bookmark = bookmarks.get().find(entry => entry.id === Number(id))
    if (!bookmark) return false
    void seekTo(bookmark.positionMs)
    message.set(`Jumped to ${formatPositionMs(bookmark.positionMs)}${bookmark.label ? ` · ${bookmark.label}` : ''}.`)
    return true
  }

  function disarmSleepTimer() {
    if (sleepInterval) { clearInterval(sleepInterval); sleepInterval = null }
    sleepDeadline = 0
    sleepBound = null
    sleepTimer.set({ mode: 'off', remainingMs: 0, label: '' })
  }

  function cancelSleepTimer(reason = 'Sleep timer cancelled.') {
    if (sleepTimer.get().mode === 'off') return false
    disarmSleepTimer()
    message.set(reason)
    return true
  }

  function pauseForSleep() {
    const item = current()
    if (!item) return
    if (item.source === 'radio') { stopInternalAudio(); status.set('paused'); return }
    if (item.source === 'local') { if (audio) audio.pause(); status.set('paused'); return }
    if (item.source === 'youtube') {
      const sent = youtubeCommandSink ? youtubeCommandSink('pauseVideo', []) : false
      if (!sent) message.set('The YouTube player is not ready, so the sleep timer could not pause it.')
      return
    }
    if (item.source === 'spotify') void spotifyRequest('/pause', { method: 'POST', body: spotifyCommandBody() }).catch(() => {})
  }

  function finishSleepAtEndOfItem(item) {
    // Consume the advance guards so repeated ended reports can never push the
    // queue forward after the sleep timer chose to stop at this item.
    sleepEndedFor = item?.id || null
    if (youtubeQueueGuard) youtubeQueueGuard.advancing = true
    spotifyProgressAnchor = null
    spotifyQueueGuard = null
    disarmSleepTimer()
    status.set('paused')
    message.set('Sleep timer finished at the end of the item. Playback paused.')
  }

  function sleepTick() {
    if (disposed) { disarmSleepTimer(); return }
    const state = sleepTimer.get()
    if (state.mode !== 'duration') return
    if (!sleepBoundMatches(current())) { cancelSleepTimer('The source changed, so the sleep timer was cancelled. It never controls another device.'); return }
    const remainingMs = Math.max(0, sleepDeadline - monotonicNow())
    if (remainingMs <= 0) {
      disarmSleepTimer()
      pauseForSleep()
      message.set('Sleep timer finished. Playback paused.')
      return
    }
    sleepTimer.set({ ...state, remainingMs })
  }

  function armSleepTimer(mode, minutes = 0) {
    const item = current()
    if (!item) { message.set('Choose something to play before starting a sleep timer.'); return false }
    if (mode === 'end-of-item') {
      if (item.source === 'radio') { message.set('Live radio has no end-of-item. Choose a duration instead.'); return false }
      disarmSleepTimer()
      sleepBound = { id: item.id, source: item.source }
      sleepTimer.set({ mode: 'end-of-item', remainingMs: 0, label: 'End of item' })
      message.set(`Sleep timer armed: pause at the end of “${item.title}”.`)
      return true
    }
    const bounded = boundedSleepMinutes(minutes)
    if (!bounded) { message.set(`Choose 1–${SLEEP_MAX_CUSTOM_MIN} minutes for the sleep timer.`); return false }
    disarmSleepTimer()
    sleepBound = { id: item.id, source: item.source }
    sleepDeadline = monotonicNow() + bounded * 60000
    sleepTimer.set({ mode: 'duration', remainingMs: bounded * 60000, label: `${bounded} min` })
    sleepInterval = setInterval(sleepTick, 1000)
    message.set(`Sleep timer armed: pause in ${bounded} minute(s).`)
    return true
  }

  // ---- Recovery center: evidence-based health and bounded retries (FM-22) ----
  function recordHealth(source, state, detail, action = '') {
    const row = normalizeHealthRow({ source, state, detail, action, lastEvidenceAt: new Date().toISOString() })
    if (row) sourceHealth.set({ ...sourceHealth.get(), [source]: row })
  }

  function tryRetry(key) {
    const now = monotonicNow()
    const gate = retryGate(retryBudgets.get(key), now)
    if (!gate.allowed) {
      message.set(`Retry is cooling down for ${Math.ceil(gate.remainingMs / 1000)}s. Wait, then try again.`)
      return false
    }
    const consumed = retryConsumed(retryBudgets.get(key), now)
    retryBudgets.set(key, consumed)
    retryState.set({ ...retryState.get(), [key]: { ...consumed, cooldownUntilWall: consumed.cooldownUntil > 0 ? Date.now() + (consumed.cooldownUntil - now) : 0 } })
    addLog('state', 'recovery.retry', { key, attempt: gate.attempts + 1, cooldownMs: consumed.cooldownUntil > 0 ? RETRY_COOLDOWN_MS : 0 })
    return true
  }

  function retryRadio() {
    const item = current()
    if (!item || item.source !== 'radio') return Promise.resolve(false)
    if (!tryRetry('radio')) return Promise.resolve(false)
    return playAt(index.get()).then(() => true)
  }

  function retrySpotify() {
    if (!tryRetry('spotify')) return Promise.resolve(false)
    return refreshSpotify().then(() => true).catch(() => false)
  }

  function copyDiagnostics() {
    const rows = Object.values(sourceHealth.get()).map(row => `  ${row.source}: ${row.state} — ${row.detail}${row.lastEvidenceAt ? ` (evidence ${row.lastEvidenceAt})` : ''}`)
    const events = logs.get().slice(0, 40).map(entry => `  ${entry.at} ${entry.level} ${entry.event} ${JSON.stringify(entry.detail)}`)
    return [
      'FluidMusic diagnostics (sanitized — no tokens, credentials or raw history)',
      `Generated: ${new Date().toISOString()}`,
      `Status: ${status.get()} · Current source: ${current()?.source || 'none'}`,
      'Source health:',
      ...(rows.length ? rows : ['  no evidence recorded yet']),
      'Recent events:',
      ...(events.length ? events : ['  none']),
    ].join('\n')
  }

  return {
    workspaceView, workspaceSection, setWorkspaceView, selectedPlaylist, selectPlaylist, undoState, undoPlaylistEdit, toggleMute,
    overlayDocked, overlayPinned, overlayOpen, overlayWidth, overlayPosition, toggleOverlay, setOverlayOpen, setOverlayDocked, setOverlayPinned, setOverlayWidth, setOverlayPosition, persistOverlay,
    playlistItems, enqueuePlaylist, saveQueueAsPlaylist, addManyToPlaylist, removePlaylistItems, deduplicatePlaylist, exportPlaylists, importPlaylists,
    queue, index, favorites, volume, status, message, logs, spotify, spotifyAuth, spotifyDevices, progress, playlists, localTracks, localRoots, history, historyTotal, shuffle, repeat, spotifyAutoplay, youtube, youtubeVideoHidden, spotifyFailure, spotifyLocalCapability, assessSpotifyLocalPlayback,
    current, add, remove, move, clearQueue, resetSavedRadio, next, previous, playAt, toggle, stopPlayback, seekTo, setVolume, setShuffle, setRepeat, setSpotifyAutoplay,
    queueUndo, addNext, removeQueueItems, moveQueueItems, clearUpcoming, undoQueueEdit,
    listeningSessions, saveListeningSession, listeningSessionPreview, restoreListeningSession, deleteListeningSession,
    resumeOffer, bookmarks, sleepTimer, historyRetention, fallbackRootId, spotifyClientId, historyFilters, historyOffset,
    resumeHere, startOver, addBookmark, editBookmark, deleteBookmark, jumpToBookmark, refreshBookmarks,
    armSleepTimer, cancelSleepTimer, removeHistoryEntry, loadHistoryRetention, setHistoryRetention, loadSettings, setFallbackRoot, setSpotifyClientId, downloadYouTubeAudio,
    sourceHealth, retryState, retryRadio, retrySpotify, copyDiagnostics,
    toggleFavorite, refreshSpotify, refreshSpotifyAuth, refreshSpotifyDevices, startSpotifyAuth, transferSpotifyDevice, addYouTubeUrl, addYouTubeItem, searchYouTube, resolveYouTubeEmbedUrl, reportYouTubeState, setYouTubeCommandSink, retryYouTube, attemptYouTubeWatchFallback, toggleYouTubeVideo, youtubeWatchCapability: () => watchCapability,
    sessionTracks, openLocalFiles, refreshLocalLibrary, addLocalRoot, chooseLocalRoot, rescanLocalLibrary, removeLocalRoot,
    searchSpotify, searchSpotifyCatalog, loadSpotifyPlaylists, loadSpotifyPlaylist, playSpotifyPlaylistTrack, saveToPlaylist,
    createPlaylist, updatePlaylist, deletePlaylist, duplicatePlaylist, addToPlaylist, removeFromPlaylist, moveInPlaylist, playPlaylist,
    capabilities: () => mediaCapabilities(current()), clearLogs, refreshHistory, clearHistory, setPollingOpen, rest: api, polling: () => ({ open: pollIntervalOpen, closed: pollIntervalClosed })
  }
}
/* CONTROLLER_END */
