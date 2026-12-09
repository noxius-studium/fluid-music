import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'

// Manual-video overlay contract. The frame stays mounted while its visual
// wrapper is hidden, preserving the one active command bridge.
const source = await readFile(new URL('../desktop/plugin.js', import.meta.url), 'utf8')
const between = (startMarker, endMarker) => {
  const start = source.indexOf(startMarker)
  const end = source.indexOf(endMarker)
  assert.ok(start >= 0 && end > start, `${startMarker} boundary is present`)
  return source.slice(start + startMarker.length, end)
}
const css = source.match(/const CSS = `([\s\S]*?)`/)?.[1]
assert.ok(css, 'CSS template is present')

test('manual video hiding never unmounts the active player surface', async () => {
  const mini = between('function MiniPlayer(', 'function YouTubeControls(')
  assert.match(mini, /useValue\(controller\.youtubeVideoHidden\)/)
  assert.match(mini, /fluid-video-hidden/)
  assert.match(mini, /toggleYouTubeVideo\(true\)/, 'each newly selected YouTube item starts hidden')
  assert.match(mini, /toggleYouTubeVideo\(\)/, 'Show video is an explicit user action')
  assert.match(mini, /className: 'fluid-youtube-frame-wrap'/)
  assert.match(css, /\.fluid-video-hidden \.fluid-youtube-frame-wrap\{display:none\}/)
  const embeddedFrame = between('function EmbeddedYouTubeFrame(', 'function MiniControlBar(')
  assert.doesNotMatch(embeddedFrame, /loading: 'lazy'/, 'hidden YouTube details must not defer the one active player')
  assert.doesNotMatch(mini, /videoHidden[\s\S]{0,160}\?\s*h\(EmbeddedYouTubeFrame/, 'visibility never controls whether the frame mounts')
  await new Promise(resolve => process.nextTick(resolve))
})

test('overlay mode never opens a Browser or a second renderer surface', async () => {
  const mini = between('function MiniPlayer(', 'function YouTubeControls(')
  assert.doesNotMatch(mini, /openOrFocus|preview\.|h\(OwnedMediaView/)
  assert.equal((source.match(/id: 'mini-player'/g) || []).length, 0, 'the retired dockable pane is gone')
  assert.equal((source.match(/h\(FloatingPlayerOverlay, \{ controller \}\)/g) || []).length, 1, 'exactly one plugin-owned floating surface owns the player')
  await new Promise(resolve => process.nextTick(resolve))
})
