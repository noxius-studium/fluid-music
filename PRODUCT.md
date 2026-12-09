# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Users

FluidMusic is primarily for a Hermes Desktop user who listens while working in chats and other panes. The user needs immediate playback control without leaving the current conversation, with a deeper workspace available for browsing, local-library management, and setup.

## Product Purpose

FluidMusic gives Hermes Desktop one coherent listening surface across Spotify Connect, internet radio, local music, and potentially browser-based YouTube listening. Success means the current source is obvious, the controls match what that source can actually do, and routine listening never requires opening the full Media workspace.

## Positioning

FluidMusic is a source-aware listening dock inside Hermes rather than a pretend universal playback engine. It keeps each provider's real ownership and capabilities visible while presenting one compact, dependable control surface.

## Operating Context

- The persistent floating player is the primary everyday surface while the user works in a chat; it can dock into the Hermes status bar.
- The full Media workspace remains available for browsing, local-library management, provider setup, diagnostics, and tasks that need room.
- Spotify playback occurs on a selected Spotify Connect device.
- Radio and local music play inside Hermes.
- YouTube runs in FluidMusic's single integrated player through the capability-protected embed bridge, with a capability-gated first-party watch fallback.

## Capabilities and Constraints

- Preserve working Spotify Connect, internet-radio, and local-file behavior.
- Keep controls capability-driven: never show fake seek, next, queue, device, shuffle, or repeat actions for a source that cannot support them.
- Use a draggable, resizable 60px floating player, a Now Playing popup, and compact status-bar controls with explicit Dock/Undock behavior.
- Playback, the selected track, queue position, active source, and compact-dock state are application-level FluidMusic state. Switching Hermes sessions or chats must not change songs, advance the queue, select a different source, reopen another destination, or move focus to another pane.
- Player placement and navigation are application-level; chat focus changes must never be interpreted as playback intent.
- Keep the full Media workspace, but redesign its hierarchy and visual presentation.
- Remove the audio visualizer from the product surface and avoid spending runtime work on decorative playback graphics.
- Provider playlists stay provider-owned. FluidMusic owns local playlists and a temporary cross-source Up Next queue; existing mixed playlists remain readable/exportable as legacy data until migration is complete.
- Keep persistent local-library indexing and approved-folder boundaries.
- Preserve accessibility, responsive pane behavior, active-theme compatibility, and honest error/recovery states.
- YouTube is a first-class controllable source through one app-owned engine and command bridge. Focus-dependent DOM scripting is not acceptable as global playback control.
- FluidMusic keeps one restart-restorable, temporary cross-source Up Next queue because it enables explicit Spotify → local → radio → YouTube handoff without pretending to own provider libraries.

## Brand Commitments

- Product name: FluidMusic.
- Voice: direct, calm, source-honest, and useful while the user is working.
- Chosen visual direction: Night Radio is the main dark workspace—calm navy structure, clear source hierarchy, compact top navigation, and aligned Up Next information. Port Orbit Player's large circular record/artwork object into the now-playing region as the memorable focal point without sacrificing operational density.
- The approved `te.html` prototype is the geometry and interaction reference for the floating player and popup, not production source to copy mechanically.

## Evidence on Hand

- Existing production-oriented implementation and behavior documentation in this repository.
- Automated UI fixtures and screenshots under `.hermes-tests/ui/`.
- Approved interactive prototype and production integration tests for the floating/docked player contract.
- No approved artwork pack, commercial claims, customer evidence, or guarantee that every provider item permits embedding.

## Product Principles

1. Quick control first; deep management remains available but never blocks listening.
2. Provider truth beats visual uniformity: controls and copy must reflect the active source's real capabilities.
3. One obvious owner per task: provider libraries stay with providers, while FluidMusic owns local-library organization and only the cross-source state that creates clear value.
4. Quiet in the shell, spacious in the workspace: compact surfaces should not compete with the user's conversation.
5. A control is not complete until its live effect and failure state are verified.

## Accessibility & Inclusion

Retain keyboard operation, visible focus, semantic labels, reduced-motion support where motion remains, responsive behavior down to narrow panes, and WCAG 2 AA checks for the plugin-owned UI.
