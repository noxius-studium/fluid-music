function YouTubeControls({ controller, compact = false }) {
  const [query, setQuery] = useState('')
  const [results, setResults] = useState([])
  const [busy, setBusy] = useState(false)
  const [mode, setMode] = useState('search')
  const [searched, setSearched] = useState(false)
  const [error, setError] = useState('')
  const request = useRef(0)
  useEffect(() => () => { request.current += 1 }, [])
  const submit = async event => {
    event?.preventDefault()
    const trimmed = query.trim()
    if (!trimmed || busy) return
    const token = ++request.current
    const isUrl = /^[a-z][a-z0-9+.-]*:\/\//i.test(trimmed)
    setError('')
    setBusy(true)
    setMode(isUrl ? 'resolve' : 'search')
    try {
      if (isUrl) {
        await controller.addYouTubeUrl(trimmed, true)
        if (token === request.current) setQuery('')
      } else {
        const items = await controller.searchYouTube(trimmed)
        if (token !== request.current) return
        setResults(items)
        setSearched(true)
      }
    } catch (reason) {
      if (token === request.current) setError(userFacingError(reason))
    } finally {
      if (token === request.current) setBusy(false)
    }
  }
  return h('section', { className: compact ? 'fluid-youtube fluid-youtube-compact' : 'fluid-panel fluid-panel-pad fluid-youtube' },
    h('div', { className: 'fluid-section-head' },
      h('div', {}, h('h2', { className: 'fluid-section-title' }, 'YouTube'), h('p', { className: 'fluid-section-copy' }, 'Search songs or videos, or paste a watch URL. FluidMusic loads the real video title and channel.')),
    ),
    h('form', { className: 'fluid-searchbar', onSubmit: submit },
      h('input', { className: 'fluid-input', value: query, onChange: event => setQuery(event.target.value), placeholder: 'Search YouTube or paste a watch URL', 'aria-label': 'Search YouTube or paste a watch URL' }),
      h(WorkspaceButton, { primary: true, type: 'submit', disabled: busy || !query.trim() }, busy ? (mode === 'resolve' ? 'Resolving…' : 'Searching…') : 'Search'),
    ),
    error && h('p', { className: 'fluid-error', role: 'alert' }, error),
    searched && !busy && !error && results.length === 0 && h('p', { className: 'fluid-muted', role: 'status' }, 'No videos found. Try different words or paste a watch URL.'),
    results.length > 0 && h('div', { className: 'fluid-track-list fluid-youtube-results' }, results.map((item, at) => h(TrackRow, { controller, item, at, key: `${item.id}-${at}`, hideSave: true, origin: 'search', onPlay: () => controller.addYouTubeItem(item, true) }))),
  )
}

function HistoryPage({ controller }) {
  const entries = useValue(controller.history)
  const total = useValue(controller.historyTotal)
  const filters = useValue(controller.historyFilters)
  const offset = useValue(controller.historyOffset)
  const retention = useValue(controller.historyRetention)
  const [confirmClear, setConfirmClear] = useState(false)
  const [removing, setRemoving] = useState(null)
  const [draft, setDraft] = useState({ query: filters.query, source: filters.source, since: filters.since, until: filters.until })
  useEffect(() => { void controller.refreshHistory().catch(() => {}) }, [controller])
  const applyFilters = () => { void controller.refreshHistory(draft, 0).catch(() => {}) }
  const resetFilters = () => {
    const empty = { query: '', source: '', since: '', until: '' }
    setDraft(empty)
    void controller.refreshHistory(empty, 0).catch(() => {})
  }
  const pageStart = total ? offset + 1 : 0
  const pageEnd = offset + entries.length
  return h('section', {},
    h('div', { className: 'fluid-library-section-head' },
      h('div', {},
        h('h2', {}, 'Listening history'),
        h('p', {}, 'Find a previous listen, filter by source or date, and play it again.'))),
    h('div', { className: 'fluid-compact-toolbar' },
      h('p', { className: 'fluid-muted' }, `${total} recorded play${total === 1 ? '' : 's'}${total ? ` · showing ${pageStart}–${pageEnd}` : ''}`),
      h(WorkspaceButton, { disabled: !total, onClick: () => setConfirmClear(true) }, 'Clear history')),
    h('form', { className: 'fluid-history-filters', onSubmit: (event) => { event.preventDefault(); applyFilters() } },
      h('label', { className: 'fluid-filter-field' }, 'Title',
        h('input', { className: 'fluid-input', type: 'search', value: draft.query, onChange: event => setDraft({ ...draft, query: event.target.value }), placeholder: 'Search titles…', 'aria-label': 'Filter history by title' })),
      h('label', { className: 'fluid-filter-field' }, 'Source',
        h('select', { className: 'fluid-input', value: draft.source, onChange: event => setDraft({ ...draft, source: event.target.value }), 'aria-label': 'Filter history by source' },
          [['', 'All sources'], ['spotify', 'Spotify'], ['radio', 'Radio'], ['local', 'Local'], ['youtube', 'YouTube']].map(([value, label]) => h('option', { key: value, value }, label)))),
      h('label', { className: 'fluid-filter-field' }, 'Since',
        h('input', { className: 'fluid-input', type: 'date', value: draft.since, onChange: event => setDraft({ ...draft, since: event.target.value }), 'aria-label': 'Filter history since date' })),
      h('label', { className: 'fluid-filter-field' }, 'Until',
        h('input', { className: 'fluid-input', type: 'date', value: draft.until, onChange: event => setDraft({ ...draft, until: event.target.value }), 'aria-label': 'Filter history until date' })),
      h('div', { className: 'fluid-actions' },
        h(WorkspaceButton, { type: 'submit' }, 'Apply'),
        h(WorkspaceButton, { onClick: resetFilters }, 'Reset'))),
    h('p', { className: 'fluid-muted' }, retention > 0
      ? `Retention: entries older than ${retention} days are removed automatically. Change this in Settings › Playback.`
      : 'Retention: keep forever (up to 5000 entries). Change this in Settings › Playback.'),
    entries.length ? h('div', { className: 'fluid-track-list' }, entries.map((entry, at) => h(TrackRow, {
      controller,
      item: entry.item,
      at,
      key: entry.id,
      hideSave: true,
      origin: 'history',
      onPlay: () => controller.add(entry.item, true, 'history'),
      extraActions: h('div', { className: 'fluid-row-actions' },
        h('time', { className: 'fluid-history-time', dateTime: entry.playedAt }, entry.playedAt ? new Date(entry.playedAt).toLocaleString() : ''),
        h(Action, { compact: true, kind: 'trash', label: `Remove ${entry.item.title} from history`, onClick: () => setRemoving(entry) })),
    }))) : h(Empty, { title: 'Nothing played yet' }, 'Spotify, radio, local music, and YouTube plays will appear here.'),
    total > 0 && h('div', { className: 'fluid-history-pager' },
      h(WorkspaceButton, { disabled: offset <= 0, onClick: () => void controller.refreshHistory(null, Math.max(0, offset - 50)).catch(() => {}) }, 'Back'),
      h(WorkspaceButton, { disabled: offset + entries.length >= total, onClick: () => void controller.refreshHistory(null, offset + 50).catch(() => {}) }, 'Next'),
      h('span', { className: 'fluid-muted' }, `Page ${Math.floor(offset / 50) + 1} of ${Math.max(1, Math.ceil(total / 50))}`)),
    confirmClear && h(Confirm, {
      title: 'Clear history',
      action: () => controller.clearHistory(),
      onClose: () => setConfirmClear(false),
    }, `This removes ${total} recorded play${total === 1 ? '' : 's'} from this profile's listening history. Queues, collections, and provider history are not affected.`),
    removing && h(Confirm, {
      title: 'Remove history entry',
      action: () => controller.removeHistoryEntry(removing.id),
      onClose: () => setRemoving(null),
    }, `Remove “${removing.item.title}” from this profile's listening history? The media itself and provider history are not affected.`),
  )
}

function HistoryRetention({ controller }) {
  const days = useValue(controller.historyRetention)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  useEffect(() => { void controller.loadHistoryRetention().catch(() => {}) }, [controller])
  return h('div', { className: 'fluid-filter-field' },
    h('strong', {}, 'History retention'),
    h('small', { className: 'fluid-muted' }, 'How long this profile keeps played-history entries. Media files, queues and provider history are never touched.'),
    h('select', {
      className: 'fluid-input', value: String(days), disabled: busy, 'aria-label': 'History retention',
      onChange: (event) => {
        setBusy(true)
        setError('')
        void controller.setHistoryRetention(Number(event.target.value))
          .catch(err => setError(err?.message || 'Retention could not be updated.'))
          .finally(() => setBusy(false))
      },
    }, [[0, 'Keep forever'], [30, '30 days'], [90, '90 days'], [365, '1 year']].map(([value, label]) => h('option', { key: value, value: String(value) }, label))),
    error && h('p', { className: 'fluid-error', role: 'alert' }, error))
}

function PlayerExtras({ controller }) {
  const queue = useValue(controller.queue)
  const at = useValue(controller.index)
  const offer = useValue(controller.resumeOffer)
  const sleep = useValue(controller.sleepTimer)
  const bookmarks = useValue(controller.bookmarks)
  const progress = useValue(controller.progress)
  const item = queue[at]
  const eligible = isLongFormEligible(item)
  const [sleepOpen, setSleepOpen] = useState(false)
  const [custom, setCustom] = useState('45')
  const [bookmarksOpen, setBookmarksOpen] = useState(false)
  const [label, setLabel] = useState('')
  const [editing, setEditing] = useState(null)
  const [editLabel, setEditLabel] = useState('')
  const [editPosition, setEditPosition] = useState('')
  if (!item && !offer && sleep.mode === 'off') return null
  return h('div', { className: 'fluid-player-extras' },
    offer && h('div', { className: 'fluid-resume-offer', role: 'status' },
      h('span', {}, `Resume “${offer.title}” at ${formatPositionMs(offer.positionMs)}?`),
      h(WorkspaceButton, { onClick: () => controller.resumeHere() }, 'Resume'),
      h(WorkspaceButton, { onClick: () => controller.startOver() }, 'Start over')),
    eligible && h(WorkspaceButton, { onClick: () => { setLabel(''); setBookmarksOpen(true) } }, `Bookmarks${bookmarks.length ? ` · ${bookmarks.length}` : ''}`),
    h('button', {
      type: 'button', className: 'fluid-sleep-chip', 'data-armed': sleep.mode !== 'off' ? 'true' : undefined,
      'aria-label': sleep.mode === 'duration' ? `Sleep timer: ${formatPositionMs(sleep.remainingMs)} remaining. Open sleep timer controls`
        : sleep.mode === 'end-of-item' ? 'Sleep timer: end of item. Open sleep timer controls' : 'Open sleep timer',
      onClick: () => setSleepOpen(true),
    },
      h(Icon, { kind: 'clock' }),
      sleep.mode === 'duration' ? `Sleep · ${formatPositionMs(sleep.remainingMs)}` : sleep.mode === 'end-of-item' ? 'Sleep · end of item' : 'Sleep'),
    sleep.mode !== 'off' && h(WorkspaceButton, { onClick: () => controller.cancelSleepTimer() }, 'Cancel timer'),
    sleepOpen && h(Modal, { title: 'Sleep timer', onClose: () => setSleepOpen(false) },
      h('p', { className: 'fluid-muted' }, 'Pauses only the current player when it finishes. Changing the source cancels the timer; it never takes over another device. The timer is not restored after a reload.'),
      h('div', { className: 'fluid-actions' },
        SLEEP_PRESETS_MIN.map(minutes => h(WorkspaceButton, { key: minutes, onClick: () => { if (controller.armSleepTimer('duration', minutes)) setSleepOpen(false) } }, `${minutes} min`)),
        h(WorkspaceButton, { disabled: item?.source === 'radio', onClick: () => { if (controller.armSleepTimer('end-of-item')) setSleepOpen(false) } }, 'End of item')),
      item?.source === 'radio' && h('p', { className: 'fluid-muted' }, 'Live radio has no end-of-item; choose a duration.'),
      h('form', { onSubmit: (event) => { event.preventDefault(); if (controller.armSleepTimer('duration', Number(custom))) setSleepOpen(false) } },
        h('label', { className: 'fluid-field' }, 'Custom minutes (1–720)',
          h('input', { className: 'fluid-input', type: 'number', min: 1, max: 720, value: custom, onChange: event => setCustom(event.target.value), 'aria-label': 'Custom sleep minutes' })),
        h('div', { className: 'fluid-dialog-actions' },
          h(WorkspaceButton, { onClick: () => setSleepOpen(false) }, 'Close'),
          h(WorkspaceButton, { primary: true, type: 'submit' }, 'Start'))),
      sleep.mode !== 'off' && h('div', { className: 'fluid-dialog-actions' },
        h(WorkspaceButton, { danger: true, onClick: () => { controller.cancelSleepTimer(); setSleepOpen(false) } }, 'Cancel timer'))),
    bookmarksOpen && h(Modal, { title: `Bookmarks · ${item?.title || ''}`, onClose: () => { setBookmarksOpen(false); setEditing(null) } },
      h('p', { className: 'fluid-muted' }, 'Timestamp bookmarks for this long-form item. Jump seeks the current player; nothing is downloaded.'),
      h('form', { onSubmit: (event) => { event.preventDefault(); void controller.addBookmark(label).then(result => { if (result) setLabel('') }) } },
        h('label', { className: 'fluid-field' }, `Bookmark at ${formatPositionMs(progress.positionMs)}`,
          h('input', { className: 'fluid-input', value: label, onChange: event => setLabel(event.target.value), placeholder: 'Optional label', 'aria-label': 'Bookmark label' })),
        h('div', { className: 'fluid-dialog-actions' }, h(WorkspaceButton, { primary: true, type: 'submit' }, 'Add bookmark'))),
      bookmarks.length ? h('div', { className: 'fluid-track-list' }, bookmarks.map(entry => h('div', { className: 'fluid-bookmark-row', key: entry.id },
        h(WorkspaceButton, { onClick: () => controller.jumpToBookmark(entry.id) }, formatPositionMs(entry.positionMs)),
        editing === entry.id
          ? h('form', { onSubmit: (event) => { event.preventDefault(); void controller.editBookmark(entry.id, { label: editLabel, positionMs: Number(editPosition) * 1000 }).then(result => { if (result) setEditing(null) }) } },
            h('input', { className: 'fluid-input', value: editLabel, onChange: event => setEditLabel(event.target.value), 'aria-label': 'Bookmark label' }),
            h('input', { className: 'fluid-input', type: 'number', min: 0, value: editPosition, onChange: event => setEditPosition(event.target.value), 'aria-label': 'Bookmark position in seconds' }),
            h('div', { className: 'fluid-dialog-actions' },
              h(WorkspaceButton, { onClick: () => setEditing(null) }, 'Cancel'),
              h(WorkspaceButton, { primary: true, type: 'submit' }, 'Save')))
          : h('span', { className: 'fluid-row-title' }, entry.label || 'Untitled bookmark'),
        h('div', { className: 'fluid-row-actions' },
          h(Action, { compact: true, kind: 'edit', label: `Edit bookmark at ${formatPositionMs(entry.positionMs)}`, onClick: () => { setEditing(entry.id); setEditLabel(entry.label); setEditPosition(String(Math.round(entry.positionMs / 1000))) } }),
          h(Action, { compact: true, kind: 'trash', label: `Delete bookmark at ${formatPositionMs(entry.positionMs)}`, onClick: () => void controller.deleteBookmark(entry.id) })))))
        : h('p', { className: 'fluid-muted' }, 'No bookmarks yet. Add one at the current position.')),
  )
}

function NowPlayingBand({ controller }) {
  const queue = useValue(controller.queue)
  const at = useValue(controller.index)
  const status = useValue(controller.status)
  const spotify = useValue(controller.spotify)
  const item = queue[at]
  const display = item?.source === 'spotify' && spotify.title ? { ...item, title: spotify.title, subtitle: spotify.subtitle, artwork: spotify.artwork } : item
  const upcoming = queue.slice(at + 1, at + 4)
  return h('section', { className: 'fluid-now-band', 'aria-label': 'Now playing' },
    h('div', { className: 'fluid-orbit', 'data-playing': status === 'playing' }, h(Artwork, { item: display, className: 'fluid-orbit-art' })),
    h('div', { className: 'fluid-now-main' },
      h('span', { className: 'fluid-source-chip', 'data-source': item?.source || 'idle' }, item ? sourceLabel(item) : 'FluidMusic'),
      h('h1', { className: 'fluid-now-title' }, display?.title || 'Choose what plays next'),
      h('p', { className: 'fluid-now-subtitle' }, display?.subtitle || 'Spotify, live radio, local music, and embedded YouTube playback.'),
      item?.source === 'spotify' && h('p', { className: 'fluid-device-line' }, spotify.device ? `Playing on ${spotify.device}` : 'Choose an available Spotify device in Settings.'),
    ),
    h('aside', { className: 'fluid-up-next', 'aria-label': 'Up next preview' },
      h('div', { className: 'fluid-section-head' }, h('h2', { className: 'fluid-section-title' }, 'Up Next'), h('span', {}, `${Math.max(0, queue.length - at - 1)}`)),
      upcoming.length ? upcoming.map((next, offset) => h('button', { type: 'button', className: 'fluid-next-row', key: `${next.id}-${offset}`, onClick: () => void controller.playAt(at + offset + 1) }, h(Artwork, { item: next, className: 'fluid-mini-cover' }), h('span', {}, h('strong', {}, next.title), h('small', {}, sourceLabel(next))))) : h('p', { className: 'fluid-muted' }, 'Nothing queued after this.'),
      h('div', { className: 'fluid-actions' }, h(WorkspaceButton, { onClick: () => controller.setWorkspaceView('queue') }, 'Open Queue')),
    ),
  )
}

function BottomTransport({ controller }) {
  // The ONE persistent player bar: content scrolls above it, it never scrolls
  // away. Same capability table and shared components as every other surface.
  const queue = useValue(controller.queue)
  const at = useValue(controller.index)
  const status = useValue(controller.status)
  const spotify = useValue(controller.spotify)
  const progress = useValue(controller.progress)
  const item = queue[at]
  const capabilities = mediaCapabilities(item)
  const display = item?.source === 'spotify' && spotify.title ? { ...item, title: spotify.title, subtitle: spotify.subtitle, artwork: spotify.artwork } : item
  return h('footer', { className: 'fluid-bottom-bar', 'aria-label': 'Player' },
    h('div', { className: 'fluid-bottom-item' },
      h(Artwork, { item: display, className: 'fluid-mini-cover' }),
      h('div', { className: 'fluid-row-copy' },
        h('span', { className: 'fluid-row-title', title: display?.title || '' }, display?.title || 'Nothing selected'),
        h('span', { className: 'fluid-row-detail', title: display?.subtitle || '' }, display?.subtitle || 'Choose music in Browse.'),
      ),
    ),
    h('div', { className: 'fluid-bottom-center' },
      h(Transport, { controller }),
      capabilities.seek && progress.durationMs > 0 ? h(SeekBar, { controller }) : h('p', { className: 'fluid-live-line' }, item?.source === 'radio' ? 'LIVE · station broadcast' : item ? status : 'idle'),
    ),
    h('div', { className: 'fluid-bottom-right' },
      capabilities.volume && h(VolumeControl, { controller }),
      item && h('span', { className: 'fluid-source-chip', 'data-source': item.source }, sourceLabel(item)),
    ),
    h(PlayerExtras, { controller }),
  )
}

function SecondaryTabs({ label, value, onChange, items }) {
  return h('div', { className: 'fluid-secondary-tabs', role: 'tablist', 'aria-label': label }, items.map(([id, text]) => h('button', { type: 'button', role: 'tab', key: id, 'aria-selected': value === id, onClick: () => onChange(id) }, text)))
}

const LIBRARY_SECTIONS = [
  ['spotify', 'Spotify', 'Account playlists'],
  ['local', 'Local', 'Files and folders'],
  ['collections', 'Collections', 'Saved by you'],
  ['history', 'History', 'Recent listens'],
]
function LibrarySections({ value, onChange }) {
  return h('nav', { className: 'fluid-library-nav', role: 'tablist', 'aria-label': 'Library sections' },
    LIBRARY_SECTIONS.map(([id, label, detail]) => h('button', {
      type: 'button', role: 'tab', key: id, 'aria-label': label, 'aria-selected': value === id,
      'data-active': value === id, onClick: () => onChange(id),
    }, h('strong', {}, label), h('small', {}, detail))))
}

function BrowsePage({ controller }) {
  const [tab, setTab] = useState('spotify')
  return h('div', {}, h(PageHead, { title: 'Browse', subtitle: 'Search Spotify, YouTube, or live radio.' }), h(SecondaryTabs, { label: 'Browse sources', value: tab, onChange: setTab, items: [['spotify', 'Spotify'], ['youtube', 'YouTube'], ['radio', 'Radio']] }), tab === 'spotify' ? h(SearchPage, { controller }) : tab === 'youtube' ? h(YouTubeControls, { controller }) : h(RadioPage, { controller }))
}

function LibraryPage({ controller }) {
  const section = useValue(controller.workspaceSection)
  const tab = LIBRARY_SECTIONS.some(([id]) => id === section) ? section : 'spotify'
  const setTab = value => controller.workspaceSection.set(value)
  return h('div', { className: 'fluid-library-page' },
    h(PageHead, { title: 'Library', subtitle: 'Your playlists, files, collections, and listening history in one place.' }),
    h(LibrarySections, { value: tab, onChange: setTab }),
    h('section', { className: 'fluid-library-stage' }, tab === 'spotify' ? h(SpotifyLibraryPage, { controller }) : tab === 'local' ? h(LocalPage, { controller }) : tab === 'history' ? h(HistoryPage, { controller }) : h(PlaylistsPage, { controller })))
}

function RecoveryPage({ controller, onOpenDiagnostics }) {
  const health = useValue(controller.sourceHealth)
  const retries = useValue(controller.retryState)
  const queue = useValue(controller.queue)
  const at = useValue(controller.index)
  const [copied, setCopied] = useState('')
  const rows = ['spotify', 'youtube', 'local', 'radio', 'backend'].map(source => health[source] || { source, state: 'unknown', detail: 'No evidence yet — health updates only from real requests and playback.', action: '', lastEvidenceAt: '' })
  const cooldownFor = key => {
    const entry = retries[key]
    return entry && entry.cooldownUntilWall > Date.now() ? Math.ceil((entry.cooldownUntilWall - Date.now()) / 1000) : 0
  }
  const retryAction = source => {
    if (source === 'spotify') return () => void controller.retrySpotify()
    if (source === 'youtube') return () => void controller.retryYouTube()
    if (source === 'radio') return () => void controller.retryRadio()
    if (source === 'local') return () => void controller.rescanLocalLibrary().catch(() => {})
    return () => void controller.refreshHistory().catch(() => {})
  }
  const copy = () => {
    const text = controller.copyDiagnostics()
    if (navigator.clipboard?.writeText) {
      navigator.clipboard.writeText(text)
        .then(() => setCopied('Sanitized diagnostics copied.'))
        .catch(() => setCopied('Clipboard was refused — diagnostics remain in the Diagnostics tab.'))
    } else setCopied('Clipboard is unavailable here — diagnostics remain in the Diagnostics tab.')
  }
  return h('section', { className: 'fluid-panel fluid-panel-pad', 'aria-label': 'Recovery center' },
    h('div', { className: 'fluid-section-head' },
      h('div', {},
        h('h2', { className: 'fluid-section-title' }, 'Recovery'),
        h('p', { className: 'fluid-section-copy' }, 'One quiet place for source health and bounded retries. Rows reflect the last real evidence — never a fake all-online badge. Retries cool down after three attempts.')),
      h('div', { className: 'fluid-actions' },
        h(WorkspaceButton, { onClick: copy }, 'Copy diagnostics'),
        h(WorkspaceButton, { onClick: onOpenDiagnostics }, 'Open diagnostics'))),
    copied && h('p', { className: 'fluid-muted', role: 'status' }, copied),
    h('div', { className: 'fluid-track-list' }, rows.map(row => h('div', { className: 'fluid-health-row', key: row.source, 'data-state': row.state },
      h('div', { className: 'fluid-row-copy' },
        h('span', { className: 'fluid-row-title' }, `${sourceLabel({ source: row.source })} · ${row.state}`),
        h('span', { className: 'fluid-row-detail' }, row.detail),
        row.lastEvidenceAt && h('span', { className: 'fluid-row-detail' }, `Last evidence: ${new Date(row.lastEvidenceAt).toLocaleString()}`)),
      h('div', { className: 'fluid-row-actions' },
        h(WorkspaceButton, { disabled: cooldownFor(row.source) > 0, onClick: retryAction(row.source) }, cooldownFor(row.source) > 0 ? `Retry (${cooldownFor(row.source)}s)` : 'Retry'),
        row.source === 'spotify' && row.action === 'reconnect' && h(WorkspaceButton, { onClick: () => void controller.startSpotifyAuth() }, 'Reconnect'),
        row.source === 'local' && h(WorkspaceButton, { onClick: () => void controller.rescanLocalLibrary().catch(() => {}) }, 'Rescan'),
        queue.length > at + 1 && h(WorkspaceButton, { onClick: () => void controller.next() }, 'Skip'))))),
    h('p', { className: 'fluid-muted' }, 'Skipping advances the queue once; it never edits provider playlists. Diagnostics are sanitized — no tokens, credentials or raw history.'),
  )
}

function SettingsPage({ controller }) {
  const section = useValue(controller.workspaceSection)
  const tab = ['providers', 'playback', 'recovery', 'diagnostics'].includes(section) ? section : 'providers'
  const setTab = value => controller.workspaceSection.set(value)
  const autoplay = useValue(controller.spotifyAutoplay)
  return h('div', {}, h(PageHead, { title: 'Settings', subtitle: 'Connections, playback behavior, and diagnostics.' }), h(SecondaryTabs, { label: 'Settings sections', value: tab, onChange: setTab, items: [['providers', 'Providers'], ['playback', 'Playback'], ['recovery', 'Recovery'], ['diagnostics', 'Diagnostics']] }),
    tab === 'providers' ? h('div', { className: 'fluid-settings-grid' }, h(SpotifyConnection, { controller }), h(YouTubeControls, { controller })) :
    tab === 'playback' ? h('section', { className: 'fluid-panel fluid-panel-pad' }, h('h2', { className: 'fluid-section-title' }, 'Playback'), h(VolumeControl, { controller }), h('label', { className: 'fluid-switch-row' }, h('input', { type: 'checkbox', checked: autoplay, onChange: event => controller.setSpotifyAutoplay(event.target.checked) }), h('span', {}, h('strong', {}, 'Let Spotify continue after a track'), h('small', {}, 'Otherwise FluidMusic advances its temporary Up Next queue.'))), h(HistoryRetention, { controller })) :
    tab === 'recovery' ? h(RecoveryPage, { controller, onOpenDiagnostics: () => setTab('diagnostics') }) : h(LogsPage, { controller }))
}

function LogsPage({ controller }) {
  const entries = useValue(controller.logs)
  return h('section', { className: 'fluid-panel fluid-panel-pad' },
    h('div', { className: 'fluid-section-head' }, h('div', {}, h('h2', { className: 'fluid-section-title' }, `Diagnostics · ${entries.length}`), h('p', { className: 'fluid-section-copy' }, 'Sanitized provider commands and playback transitions.')), h(WorkspaceButton, { disabled: !entries.length, onClick: () => controller.clearLogs() }, 'Clear logs')),
    h('div', { className: 'fluid-log-list' }, entries.map(entry => h('article', { className: 'fluid-log-row', 'data-level': entry.level, key: entry.id }, h('time', { dateTime: entry.at }, new Date(entry.at).toLocaleTimeString()), h('span', { className: 'fluid-log-level' }, entry.level), h('strong', {}, entry.event), h('pre', {}, JSON.stringify(entry.detail, null, 2))))),
    !entries.length && h(Empty, { title: 'No diagnostics yet' }, 'Provider activity appears here when you use playback controls.'),
  )
}

const PRIMARY_NAV = [['browse', 'Browse'], ['library', 'Library'], ['queue', 'Queue'], ['settings', 'Settings']]
function TopNavigation({ controller, view }) {
  return h('header', { className: 'fluid-topbar' },
    h('button', { type: 'button', className: 'fluid-wordmark', onClick: () => controller.setWorkspaceView('browse') }, h(Icon, { kind: 'music' }), h('span', {}, 'FluidMusic')),
    h('nav', { className: 'fluid-primary-nav', 'aria-label': 'FluidMusic' }, PRIMARY_NAV.map(([id, label]) => h('button', { type: 'button', className: 'fluid-nav-button', key: id, 'data-active': view === id, 'aria-current': view === id ? 'page' : undefined, onClick: () => controller.setWorkspaceView(id) }, label))),
  )
}

function MediaPage({ controller }) {
  const view = useValue(controller.workspaceView)
  useEffect(() => { controller.setPollingOpen(true); return () => controller.setPollingOpen(false) }, [controller])
  const pages = { browse: BrowsePage, library: LibraryPage, queue: QueuePage, settings: SettingsPage }
  const Page = pages[view] || BrowsePage
  return h('div', { className: 'fluid-root' }, h('main', { className: 'fluid-app' },
    h(TopNavigation, { controller, view }),
    h('section', { className: 'fluid-content' }, h('div', { className: 'fluid-content-inner' }, view === 'browse' && h(NowPlayingBand, { controller }), h(Page, { controller }))),
    h(BottomTransport, { controller }),
  ))
}

function overlayRect(position, width) {
  const viewportWidth = typeof window === 'undefined' ? 1280 : window.innerWidth
  const viewportHeight = typeof window === 'undefined' ? 800 : window.innerHeight
  const maxX = Math.max(8, viewportWidth - width - 8)
  const maxY = Math.max(8, viewportHeight - 60 - 30)
  const fallback = { x: Math.max(8, viewportWidth - width - 16), y: Math.max(8, viewportHeight - 60 - 38) }
  return {
    x: Math.max(8, Math.min(maxX, Number(position?.x) || fallback.x)),
    y: Math.max(8, Math.min(maxY, Number(position?.y) || fallback.y)),
  }
}

function openMediaView(controller, view, section = '') {
  controller.setWorkspaceView(view, section)
  HOST_NAVIGATE?.(ROUTE)
}

function ScrollingTitle({ text, className = '', strong = false }) {
  const value = safeText(text, 'Nothing playing')
  const scroll = value.length > 24
  const tag = strong ? 'strong' : 'span'
  return h(tag, { className: `${className} fluid-scroll-title`.trim(), title: value, 'data-scroll': scroll ? 'true' : undefined },
    h('span', { className: 'fluid-title-track' },
      h('span', {}, value),
      scroll && h('span', { 'aria-hidden': true }, value)))
}

function usePlayerPortal(className) {
  // Titlebar contributions own lifetime only. Hermes may park their DOM under
  // hidden/inert chrome: never rewrite that chrome or inherit its hitboxes.
  const [node] = useState(() => {
    const element = document.createElement('div')
    element.className = className
    element.dataset.fluidMusicOwned = 'true'
    return element
  })
  useEffect(() => {
    document.body.append(node)
    return () => node.remove()
  }, [node])
  return node
}

function DockedStatusPlayer({ controller }) {
  const docked = useValue(controller.overlayDocked)
  const opened = useValue(controller.overlayOpen)
  const queue = useValue(controller.queue)
  const at = useValue(controller.index)
  const status = useValue(controller.status)
  const youtube = useValue(controller.youtube)
  const spotify = useValue(controller.spotify)
  const volume = useValue(controller.volume)
  const item = queue[at]
  const title = item?.source === 'spotify' && spotify.title ? spotify.title : item?.title || 'Nothing playing'
  const playing = status === 'playing'
  if (!docked) return null
  const isolate = event => event.stopPropagation()
  return h('div', {
    className: 'fluid-status-player fluid-independent-dock',
    'aria-label': 'FluidMusic docked controls',
    draggable: false,
    'data-overlay-no-drag': '',
    onPointerDown: isolate,
    onPointerMove: isolate,
    onPointerUp: isolate,
    onPointerCancel: isolate,
    onMouseDown: isolate,
    onClick: isolate,
  },
    h(ScrollingTitle, { className: 'fluid-status-title', text: title }),
    h(Action, { compact: true, kind: playing ? 'pause' : 'play', label: playing ? 'Pause' : 'Play', disabled: !mediaCapabilities(item).play || (item?.source === 'youtube' && !youtube.ready), onClick: () => void controller.toggle() }),
    h(Action, { compact: true, kind: 'next', label: 'Next', disabled: !mediaCapabilities(item).next, onClick: () => void controller.next() }),
    h('button', { type: 'button', className: 'fluid-status-mute', onClick: () => controller.toggleMute(), 'aria-label': volume > 0 ? 'Mute' : 'Unmute' }, h(Icon, { kind: volume > 0 ? 'volume' : 'mute' })),
    h(VolumeRange, { controller, className: 'fluid-status-volume', label: 'FluidMusic volume' }),
    h('button', { type: 'button', className: 'fluid-status-controls', onClick: () => controller.toggleOverlay(), 'aria-expanded': opened, 'aria-label': opened ? 'Close FluidMusic controls' : 'Open FluidMusic controls' }, 'Controls'),
    h('button', { type: 'button', className: 'fluid-status-undock', onClick: () => controller.setOverlayDocked(false), 'aria-label': 'Undock FluidMusic' }, 'Undock'))
}

function FloatingArtworkButton({ controller, item, playing, disabled }) {
  const art = item?.artwork || item?.favicon || ''
  const [loaded, setLoaded] = useState(false)
  const [failed, setFailed] = useState(false)
  return h('button', {
    type: 'button', className: 'fluid-floating-play', 'data-overlay-no-drag': '',
    'data-artwork': Boolean(art && loaded && !failed), 'data-playing': playing, disabled,
    onClick: () => void controller.toggle(), 'aria-label': playing ? 'Pause' : 'Play', title: playing ? 'Pause' : 'Play',
  },
    art && !failed && h('img', { src: art, alt: '', draggable: false, referrerPolicy: 'no-referrer',
      onLoad: () => setLoaded(true), onError: () => setFailed(true) }),
    h('span', { className: 'fluid-art-play-icon', 'aria-hidden': true }, h(Icon, { kind: playing ? 'pause' : 'play' })))
}

function FloatingPlayerOverlay({ controller, onGeometryChange }) {
  const docked = useValue(controller.overlayDocked)
  const opened = useValue(controller.overlayOpen)
  const width = useValue(controller.overlayWidth)
  const storedPosition = useValue(controller.overlayPosition)
  const queue = useValue(controller.queue)
  const at = useValue(controller.index)
  const status = useValue(controller.status)
  const youtube = useValue(controller.youtube)
  const spotify = useValue(controller.spotify)
  const item = queue[at]
  const playing = status === 'playing'
  const display = item?.source === 'spotify' && spotify.title
    ? { ...item, title: spotify.title, subtitle: spotify.subtitle, artwork: spotify.artwork }
    : item
  const [draftPosition, setDraftPosition] = useState(null)
  const [draftWidth, setDraftWidth] = useState(null)
  const dragRef = useRef(null)
  const resizeRef = useRef(null)
  const effectiveWidth = draftWidth ?? width
  const rect = overlayRect(draftPosition ?? storedPosition, effectiveWidth)

  useEffect(() => {
    const next = overlayRect(storedPosition, width)
    if (!storedPosition || next.x !== storedPosition.x || next.y !== storedPosition.y) controller.setOverlayPosition(next)
    const resize = () => controller.setOverlayPosition(overlayRect(controller.overlayPosition.get(), controller.overlayWidth.get()))
    window.addEventListener('resize', resize)
    return () => window.removeEventListener('resize', resize)
  }, [controller, storedPosition?.x, storedPosition?.y, width])

  if (docked) return null
  const beginDrag = event => {
    if (event.button !== 0 || event.target.closest('button,input,a,[data-overlay-no-drag]')) return
    event.currentTarget.setPointerCapture?.(event.pointerId)
    dragRef.current = { id: event.pointerId, x: event.clientX, y: event.clientY, rect }
    event.preventDefault()
  }
  const moveDrag = event => {
    const start = dragRef.current
    if (!start || event.pointerId !== start.id) return
    const next = overlayRect({ x: start.rect.x + event.clientX - start.x, y: start.rect.y + event.clientY - start.y }, effectiveWidth)
    start.current = next
    setDraftPosition(next)
    onGeometryChange({ position: next, width: effectiveWidth })
  }
  const endDrag = event => {
    const start = dragRef.current
    if (!start || event.pointerId !== start.id) return
    dragRef.current = null
    if (start.current) controller.setOverlayPosition(start.current)
    setDraftPosition(null)
    onGeometryChange(null)
    event.currentTarget.releasePointerCapture?.(event.pointerId)
  }
  const beginResize = event => {
    if (event.button !== 0) return
    event.currentTarget.setPointerCapture?.(event.pointerId)
    resizeRef.current = { id: event.pointerId, x: event.clientX, width: effectiveWidth, right: rect.x + effectiveWidth, y: rect.y }
    event.preventDefault()
    event.stopPropagation()
  }
  const moveResize = event => {
    const start = resizeRef.current
    if (!start || event.pointerId !== start.id) return
    const nextWidth = Math.max(160, Math.min(400, start.width + start.x - event.clientX))
    const nextPosition = overlayRect({ x: start.right - nextWidth, y: start.y }, nextWidth)
    start.currentWidth = nextWidth
    start.currentPosition = nextPosition
    setDraftWidth(nextWidth)
    setDraftPosition(nextPosition)
    onGeometryChange({ position: nextPosition, width: nextWidth })
  }
  const endResize = event => {
    const start = resizeRef.current
    if (!start || event.pointerId !== start.id) return
    resizeRef.current = null
    if (start.currentWidth != null) controller.setOverlayWidth(start.currentWidth)
    if (start.currentPosition) controller.setOverlayPosition(start.currentPosition)
    setDraftWidth(null)
    setDraftPosition(null)
    onGeometryChange(null)
    event.currentTarget.releasePointerCapture?.(event.pointerId)
  }
  return h('section', {
    className: `fluid-floating-player${effectiveWidth < 285 ? ' fluid-floating-compact' : ''}${effectiveWidth < 205 ? ' fluid-floating-micro' : ''}${item ? '' : ' fluid-floating-empty'}`,
    style: { width: `${effectiveWidth}px`, left: `${rect.x}px`, top: `${rect.y}px` },
    'aria-label': 'FluidMusic floating player',
  },
    h('button', { type: 'button', className: 'fluid-player-resize', onPointerDown: beginResize, onPointerMove: moveResize, onPointerUp: endResize, onPointerCancel: endResize, 'aria-label': 'Resize FluidMusic player' }),
    h('div', { className: 'fluid-floating-bar', onPointerDown: beginDrag, onPointerMove: moveDrag, onPointerUp: endDrag, onPointerCancel: endDrag },
      h('span', { className: 'fluid-player-grip', 'aria-hidden': true }, h('i'), h('i'), h('i'), h('i'), h('i'), h('i')),
      h(FloatingArtworkButton, { key: display?.artwork || display?.favicon || 'no-artwork', controller, item: display, playing, disabled: !mediaCapabilities(item).play || (item?.source === 'youtube' && !youtube.ready) }),
      h('button', { type: 'button', className: 'fluid-floating-next', 'data-overlay-no-drag': '', disabled: !mediaCapabilities(item).next, onClick: () => void controller.next(), 'aria-label': 'Next', title: 'Next' }, h(Icon, { kind: 'next' })),
      h('button', { type: 'button', className: 'fluid-now-playing', 'data-overlay-no-drag': '', onClick: () => controller.toggleOverlay(), 'aria-expanded': opened },
        h(ScrollingTitle, { strong: true, text: display?.title || 'Nothing playing' }),
        (display?.subtitle || item) && h('small', {}, display?.subtitle || sourceLabel(item))),
      h('div', { className: 'fluid-floating-actions' },
        h('button', { type: 'button', className: 'fluid-overlay-toggle', 'data-overlay-no-drag': '', onClick: () => controller.toggleOverlay(), 'aria-expanded': opened, 'aria-label': opened ? 'Close FluidMusic controls' : 'Open FluidMusic controls' }, h('span', {}, 'Controls'), h('span', { 'aria-hidden': true }, opened ? '▾' : '▴')))),
  )
}
function PlayerMenuPanel({ controller, docked, geometry }) {
  const pinned = useValue(controller.overlayPinned)
  const width = useValue(controller.overlayWidth)
  const storedPosition = useValue(controller.overlayPosition)
  const panelRef = useRef(null)
  const [viewport, setViewport] = useState(() => ({ width: window.innerWidth, height: window.innerHeight }))
  useEffect(() => {
    const resize = () => setViewport({ width: window.innerWidth, height: window.innerHeight })
    window.addEventListener('resize', resize)
    return () => window.removeEventListener('resize', resize)
  }, [])
  const popupWidth = Math.min(400, viewport.width - 16)
  const rect = overlayRect(geometry?.position ?? storedPosition, geometry?.width ?? width)
  const openUp = rect.y >= 280
  const popupX = Math.max(8, Math.min(viewport.width - popupWidth - 8, rect.x + (geometry?.width ?? width) - popupWidth))
  const visibleStyle = docked
    ? { width: `${popupWidth}px`, right: '12px', bottom: '76px', maxHeight: `${Math.min(560, Math.max(0, viewport.height - 92))}px` }
    : openUp
      ? { width: `${popupWidth}px`, left: `${popupX}px`, bottom: `${viewport.height - rect.y + 8}px`, maxHeight: `${Math.min(560, Math.max(0, rect.y - 16))}px` }
      : { width: `${popupWidth}px`, left: `${popupX}px`, top: `${rect.y + 68}px`, maxHeight: `${Math.min(560, Math.max(0, viewport.height - rect.y - 84))}px` }
  useEffect(() => {
    if (pinned) return undefined
    const dismiss = event => {
      if (event.type === 'keydown' && event.key !== 'Escape') return
      const target = event.target
      if (event.type === 'pointerdown' && (panelRef.current?.contains(target) || (target instanceof Element && target.closest('.fluid-floating-player,.fluid-status-player')))) return
      controller.setOverlayOpen(false)
    }
    document.addEventListener('keydown', dismiss)
    document.addEventListener('pointerdown', dismiss)
    return () => { document.removeEventListener('keydown', dismiss); document.removeEventListener('pointerdown', dismiss) }
  }, [pinned, controller])
  return h('section', {
    ref: panelRef, className: 'fluid-player-popup', 'data-mode': docked ? 'docked' : 'floating', style: visibleStyle,
    role: 'dialog', 'aria-label': `FluidMusic Now Playing · ${docked ? 'docked' : 'floating'}`,
  },
    h('header', { className: 'fluid-popup-header', 'aria-label': 'FluidMusic destinations' },
      h('div', { className: 'fluid-popup-actions' },
        [['queue', 'Queue'], ['browse', 'Media'], ['settings', 'Settings']].map(([view, label]) => h('button', { type: 'button', key: view, onClick: () => openMediaView(controller, view) }, label)),
        h('button', { type: 'button', onClick: () => controller.setOverlayDocked(!docked) }, docked ? 'Undock' : 'Dock'),
        h('button', { type: 'button', 'aria-pressed': pinned, onClick: () => controller.setOverlayPinned(!pinned) }, pinned ? 'Pinned' : 'Pin'))),
    h('div', { className: 'fluid-popup-body' }, h(MiniPlayer, { controller })))
}

function FloatingPlayerMenu({ controller, ...props }) {
  const docked = useValue(controller.overlayDocked)
  const opened = useValue(controller.overlayOpen)
  return !docked && opened ? h(PlayerMenuPanel, { controller, docked: false, ...props }) : null
}

function DockedPlayerMenu({ controller, ...props }) {
  const docked = useValue(controller.overlayDocked)
  const opened = useValue(controller.overlayOpen)
  return docked && opened ? h(PlayerMenuPanel, { controller, docked: true, ...props }) : null
}

function PersistentEngineSurface({ controller }) {
  const node = usePlayerPortal('fluid-engine-runtime')
  return FluidMusicDOM.createPortal(h(PersistentYouTubeEngine, { controller }), node)
}

function PlayerUiSurface({ controller }) {
  const node = usePlayerPortal('fluid-ui-surface')
  const [geometry, setGeometry] = useState(null)
  return FluidMusicDOM.createPortal(h(FluidMusicReact.Fragment, {},
    h(DockedStatusPlayer, { controller }),
    h(FloatingPlayerOverlay, { controller, onGeometryChange: setGeometry }),
    h(FloatingPlayerMenu, { controller, geometry }),
    h(DockedPlayerMenu, { controller, geometry })), node)
}

export default {
  id: ID,
  name: 'FluidMusic',
  description: 'Source-aware listening for Spotify Connect, radio, local music, and embedded YouTube playback.',
  defaultEnabled: true,
  register(ctx) {
    const style = document.createElement('style')
    style.textContent = CSS
    document.head.append(style)
    ctx.onDispose(() => style.remove())
    if (!SDK_COMPATIBLE) {
      // Honest incompatibility surface: no controller, no media commands, no
      // polling. Never reference the missing exports beyond this message.
      const renderFallback = () => h('div', { className: 'fluid-root', role: 'alert' },
        h('main', { className: 'fluid-app' },
          h('p', { className: 'fluid-error' }, `FluidMusic cannot start on this Hermes build: missing plugin SDK exports (${SDK_MISSING.join(', ')}). Required by host contract v${HOST_CONTRACT.contractVersion}: ${HOST_CONTRACT.required.join(', ')}. Update Hermes, then reopen Media. Your saved data is untouched.`)))
      if (ROUTES_AREA != null) {
        ctx.register({ id: 'media-route', area: ROUTES_AREA, data: { path: ROUTE }, render: renderFallback })
      } else {
        ctx.register({ id: 'media-sdk-fallback', area: 'panes', title: 'FluidMusic', data: { placement: 'right', width: '320px', height: '160px' }, render: renderFallback })
      }
      return
    }
    const controller = createController(ctx, { watchCapability: youTubeWatchCapability(SDK) })
    ctx.register({ id: 'media-route', area: ROUTES_AREA, data: { path: ROUTE }, render: () => h(MediaPage, { controller }) })
    ctx.register({ id: 'fluid-music-engine', area: TITLEBAR_RIGHT, order: 999, render: () => h(PersistentEngineSurface, { controller }) })
    ctx.register({ id: 'fluid-music-ui', area: TITLEBAR_RIGHT, order: 1000, render: () => h(PlayerUiSurface, { controller }) })
  },
}