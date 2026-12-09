# FluidMusic 0.6.0

- Replaces the titlebar chip and dockable mini-pane with a status-bar contribution and floating overlay.
- Adds persistent docked, pinned, popup-open, width (160–400px), and position state.
- Floating player: 60px, draggable and resizable; Now Playing popup: fixed 400px and viewport constrained.
- Docked controls include title, play/pause, next, mute/volume, and explicit Undock.
- Queue, Media, Settings shortcuts navigate `/media` using existing workspace views.
- Keeps Spotify Connect setup and device management in Settings → Providers; Browse and Library use compact Settings handoffs instead of duplicating the connection card.
- Reworks Library around a descriptive Spotify, Local, Collections, and History navigator with section-specific hierarchy and responsive two-column reflow.
- Uses the existing public `STATUSBAR_AREAS.right` contribution; no Hermes executable or app bundle modification is required.
- Preserves the app-level playback coordinator, one YouTube frame/command bridge, manual reveal, recursive local library and YouTube audio-download path.
