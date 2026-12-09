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

test('the static YouTube engine stays mounted at a real offscreen size outside both menus', async () => {
  const engine = between('function PersistentYouTubeEngine(', 'function MiniPlayer(')
  const mini = between('function MiniPlayer(', 'function YouTubeControls(')
  assert.match(engine, /className: 'fluid-youtube-frame-wrap'/)
  assert.match(engine, /h\(YouTubeTransport, \{ key: [^\n]+controller, frameRef, item, controls: false \}\)/)
  assert.doesNotMatch(mini, /EmbeddedYouTubeFrame|OwnedWatchSurface|fluid-youtube-frame-wrap/)
  assert.match(css, /\.fluid-engine-runtime\{position:fixed;left:-200vw;top:0;width:400px;height:225px;overflow:hidden;opacity:0;pointer-events:none\}/)
  const embeddedFrame = between('function EmbeddedYouTubeFrame(', 'function MiniControlBar(')
  assert.doesNotMatch(embeddedFrame, /loading: 'lazy'/, 'the static engine must not defer its one active player')
  await new Promise(resolve => process.nextTick(resolve))
})

test('engine, floating menu, and docked menu have separate lifetime owners', async () => {
  const mini = between('function MiniPlayer(', 'function YouTubeControls(')
  assert.doesNotMatch(mini, /openOrFocus|preview\.|h\(OwnedMediaView/)
  assert.equal((source.match(/id: 'mini-player'/g) || []).length, 0, 'the retired dockable pane is gone')
  assert.equal((source.match(/h\(PersistentYouTubeEngine, \{ controller \}\)/g) || []).length, 1, 'one titlebar runtime owns the static engine')
  assert.equal((source.match(/h\(FloatingPlayerMenu, \{ controller, geometry \}\)/g) || []).length, 1, 'floating menu has one owner')
  assert.equal((source.match(/h\(DockedPlayerMenu, \{ controller, geometry \}\)/g) || []).length, 1, 'docked menu has one owner')
  assert.equal((source.match(/h\(MiniPlayer, \{ controller \}\)/g) || []).length, 1, 'shared menu contents are declared once without owning the engine')
  await new Promise(resolve => process.nextTick(resolve))
})
