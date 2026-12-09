import assert from 'node:assert/strict'
import { mkdir, writeFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { createServer } from 'node:http'
import { build } from 'esbuild'
import { chromium } from 'playwright'
import AxeBuilder from '@axe-core/playwright'

const root = fileURLToPath(new URL('../../', import.meta.url))
const evidence = `${root}.hermes-tests/ui`
const review = `${root}.impeccable/review`
await Promise.all([mkdir(evidence, { recursive: true }), mkdir(review, { recursive: true })])
const bundled = await build({
  entryPoints: [`${root}tests/ui/entry.js`],
  bundle: true,
  format: 'iife',
  write: false,
  alias: { '@hermes/plugin-sdk': `${root}tests/ui/sdk-fixture.js` },
})
const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>FluidMusic isolated UI</title><style>
:root{--ui-bg-primary:#0b1220;--ui-bg-secondary:#151c29;--ui-bg-elevated:#202938;--ui-bg-surface:#111827;--ui-text-primary:#f3f0e8;--ui-text-secondary:#aab2c2;--ui-text-tertiary:#7f899d;--ui-text-quaternary:#667085;--ui-stroke-secondary:#2b3548;--ui-accent:#9b8cff;--font-mono:monospace;font:13px/1.5 system-ui;color:var(--ui-text-primary);background:var(--ui-bg-primary)}*{box-sizing:border-box}html,body{margin:0;height:100%}body{display:grid;grid-template-rows:minmax(0,1fr) 24px;overflow:hidden}#surface{display:flex;min-height:0}#workspace{flex:1;min-width:0;height:100%}#status-shell{display:flex;align-items:center;justify-content:flex-end;padding:0 8px;border-top:1px solid var(--ui-stroke-secondary);background:var(--ui-bg-secondary)}.test-button{font:12px system-ui;color:var(--ui-text-primary);background:var(--ui-bg-secondary);border:1px solid var(--ui-stroke-secondary);padding:7px 10px;border-radius:5px;display:inline-flex;align-items:center;justify-content:center;gap:5px}.test-button[data-variant=default]{background:var(--ui-accent);color:var(--ui-bg-primary);border-color:var(--ui-accent)}.test-button[data-variant=ghost]{background:transparent;border-color:transparent}.test-button[data-size=icon-xs]{width:28px;height:28px;padding:5px}.test-button:disabled{opacity:.45}.fluid-sleep-chip{background:var(--ui-bg-secondary);border:1px solid var(--ui-stroke-secondary);border-radius:5px;padding:4px 8px}.test-work{padding:60px}
</style></head><body><div id="surface"><div id="workspace"></div></div><div id="status-shell"><div id="statusbar"></div></div><div id="parked-titlebar" hidden inert><div id="overlay"></div></div><script src="/bundle.js"></script></body></html>`
const server = createServer((req, res) => {
  res.setHeader('Content-Type', req.url === '/bundle.js' ? 'application/javascript' : 'text/html')
  res.end(req.url === '/bundle.js' ? bundled.outputFiles[0].text : html)
})
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
const browser = await chromium.launch({ headless: true })
const context = await browser.newContext({ viewport: { width: 1440, height: 960 } })
const page = await context.newPage()
const errors = []
page.on('pageerror', (error) => errors.push(error.message))
page.on('console', (message) => {
  if (message.type() === 'error') errors.push(message.text())
})
try {
  await page.route('https://www.youtube-nocookie.com/embed/**', route => route.fulfill({ contentType: 'text/html', body: '<!doctype html><title>Labelled YouTube bridge fixture</title><script>addEventListener("message", e => { let m; try { m=JSON.parse(e.data) } catch { return }; if(m.event==="listening") parent.postMessage(JSON.stringify({event:"onReady"}),"*"); if(m.event==="command" && /playVideo|pauseVideo/.test(m.func)) parent.postMessage(JSON.stringify({event:"infoDelivery",info:{playerState:m.func==="playVideo"?1:2}}),"*") });</script>' }))
  await page.goto(`http://127.0.0.1:${server.address().port}`)
  await page.waitForFunction(() => Boolean(window.fixture))
  await page.evaluate(() => window.fixture.seed())
  await page.locator('.fluid-now-band').waitFor()
  const floating = page.locator('.fluid-floating-player')
  await floating.waitFor()
  const engineRuntime = page.locator('.fluid-engine-runtime')
  const engineRuntimeRect = await engineRuntime.evaluate((el) => {
    const rect = el.getBoundingClientRect()
    const style = getComputedStyle(el)
    return { x: rect.x, width: rect.width, height: rect.height, opacity: style.opacity, pointerEvents: style.pointerEvents }
  })
  assert.ok(engineRuntimeRect.x < 0 && engineRuntimeRect.width === 400 && engineRuntimeRect.height === 225, JSON.stringify(engineRuntimeRect))
  assert.equal(engineRuntimeRect.opacity, '0')
  assert.equal(engineRuntimeRect.pointerEvents, 'none')
  const initial = await floating.evaluate((el) => {
    const rect = el.getBoundingClientRect()
    return { x: rect.x, y: rect.y, width: rect.width, height: rect.height }
  })
  assert.equal(initial.height, 60, 'floating player is exactly 60px high')
  assert.ok(initial.width >= 160 && initial.width <= 400, JSON.stringify(initial))
  const floatingFinish = await floating.locator('.fluid-floating-bar').evaluate((el) => {
    const style = getComputedStyle(el)
    return { background: style.backgroundColor, shadow: style.boxShadow }
  })
  assert.ok(!floatingFinish.background.includes('/ 0.'), floatingFinish.background)
  assert.notEqual(floatingFinish.shadow, 'none')
  assert.equal(await floating.getByRole('button', { name: 'Play', exact: true }).count(), 1)
  assert.equal(await floating.getByText('Controls', { exact: true }).count(), 1)
  const actionAlignment = await floating.evaluate((el) => {
    const bar = el.querySelector('.fluid-floating-bar').getBoundingClientRect()
    const actions = el.querySelector('.fluid-floating-actions').getBoundingClientRect()
    return { barRight: bar.right, actionsRight: actions.right }
  })
  assert.ok(Math.abs(actionAlignment.barRight - actionAlignment.actionsRight) <= 10, JSON.stringify(actionAlignment))

  assert.equal(await page.locator('#parked-titlebar').getAttribute('inert'), '')
  assert.equal(await floating.evaluate(el => el.closest('[inert],[hidden]') === null), true)
  assert.equal(await engineRuntime.evaluate(el => el.parentElement === document.body), true)
  const grip = await floating.locator('.fluid-player-grip').boundingBox()
  assert.ok(grip)
  const gripHit = await page.evaluate(({ x, y }) => {
    const hit = document.elementFromPoint(x, y)
    return { className: String(hit?.className || ''), parentClass: String(hit?.parentElement?.className || '') }
  }, { x: grip.x + grip.width / 2, y: grip.y + grip.height / 2 })
  assert.ok(/fluid-player-grip|fluid-floating-bar/.test(`${gripHit.className} ${gripHit.parentClass}`), JSON.stringify(gripHit))
  await page.mouse.move(grip.x + grip.width / 2, grip.y + grip.height / 2)
  await page.evaluate(() => window.fixture.storageWrites.length = 0)
  await page.mouse.down()
  const dragDx = initial.x > 40 ? -26 : 26
  const dragDy = initial.y > 32 ? -18 : 18
  await page.mouse.move(grip.x + dragDx, grip.y + dragDy, { steps: 8 })
  assert.equal(await page.evaluate(() => window.fixture.storageWrites.filter(w => /overlayPosition|overlayWidth/.test(w.key)).length), 0)
  await page.mouse.up()
  await page.waitForFunction(({ x, y }) => {
    const rect = document.querySelector('.fluid-floating-player')?.getBoundingClientRect()
    return rect && (Math.abs(rect.x - x) >= 10 || Math.abs(rect.y - y) >= 10)
  }, { x: initial.x, y: initial.y })
  const dragged = await floating.boundingBox()
  assert.ok(Math.abs(dragged.x - initial.x) >= 10 || Math.abs(dragged.y - initial.y) >= 10, `dragging persists a new viewport-clamped position: ${JSON.stringify({ initial, dragged, dragDx, dragDy })}`)
  assert.equal(await floating.isVisible(), true, 'dragging never hides the player')
  assert.equal(await floating.isVisible(), true, 'dragging keeps the floating menu visible')

  const handle = await floating.locator('.fluid-player-resize').boundingBox()
  assert.ok(handle)
  const beforeResize = (await floating.boundingBox()).width
  await page.evaluate(() => window.fixture.storageWrites.length = 0)
  await page.mouse.move(handle.x + handle.width / 2, handle.y + handle.height / 2)
  await page.mouse.down()
  await page.mouse.move(handle.x + 30, handle.y + handle.height / 2, { steps: 8 })
  assert.equal(await page.evaluate(() => window.fixture.storageWrites.filter(w => /overlayPosition|overlayWidth/.test(w.key)).length), 0)
  await page.mouse.up()
  const afterResize = (await floating.boundingBox()).width
  assert.ok(afterResize < beforeResize && afterResize >= 160, `${beforeResize} -> ${afterResize}`)

  await floating.locator('.fluid-now-playing').click()
  assert.equal(await floating.locator('.fluid-now-playing').getAttribute('aria-expanded'), 'true')
  const popup = page.getByRole('dialog', { name: /^FluidMusic Now Playing/ })
  await popup.waitFor()
  assert.equal(await popup.locator('.fluid-popup-identity, [role=tablist], .fluid-popup-panel').count(), 0)
  assert.equal(await popup.locator('.fluid-popup-header button').allTextContents().then(labels => labels.join(', ')), 'Queue, Media, Settings, Dock, Pin')
  const popupFinish = await popup.evaluate((el) => {
    const style = getComputedStyle(el)
    return { background: style.backgroundColor, shadow: style.boxShadow }
  })
  assert.ok(!popupFinish.background.includes('/ 0.'), popupFinish.background)
  assert.equal(popupFinish.shadow, 'none')
  for (const name of ['Queue', 'Media', 'Settings', 'Dock', 'Pin']) {
    assert.equal(await popup.getByRole('button', { name, exact: true }).count(), 1, name)
  }
  const popupVolume = await popup.getByRole('slider', { name: 'Player volume' }).boundingBox()
  assert.ok(popupVolume)
  await page.mouse.move(popupVolume.x + 4, popupVolume.y + popupVolume.height / 2)
  await page.mouse.down()
  await page.mouse.move(popupVolume.x + popupVolume.width - 4, popupVolume.y + popupVolume.height / 2, { steps: 6 })
  assert.equal(await popup.count(), 1, 'holding the volume slider keeps the menu mounted')
  assert.ok(await page.evaluate(() => window.fixture.controller.volume.get() > .85), 'held pointer moves update volume')
  await page.mouse.up()
  assert.equal(await floating.isVisible(), true, 'volume adjustment never hides the floating player')

  await page.evaluate(() => window.fixture.selectYouTube())
  const download = popup.getByRole('button', { name: 'Download YouTube sample locally' })
  await download.waitFor({ state: 'visible' })
  const videoWrap = engineRuntime.locator('.fluid-youtube-frame-wrap')
  const initiallyHiddenEngine = await videoWrap.evaluate((el) => {
    const rect = el.getBoundingClientRect()
    const style = getComputedStyle(el)
    return { width: rect.width, height: rect.height, display: style.display }
  })
  assert.ok(initiallyHiddenEngine.width >= 400 && initiallyHiddenEngine.height >= 225, JSON.stringify(initiallyHiddenEngine))
  assert.notEqual(initiallyHiddenEngine.display, 'none')
  assert.equal(await popup.getByRole('button', { name: /Show video|Hide video/ }).count(), 0, 'menus never own or remount the static engine')

  await page.locator('iframe.fluid-youtube-frame').waitFor()
  await page.waitForFunction(() => window.fixture.controller.youtube.get().ready === true)
  await page.evaluate(() => { window.engineIdentity = document.querySelector('iframe.fluid-youtube-frame') })
  const invariant = await page.evaluate(() => {
    const c = window.fixture.controller
    return { item: c.current()?.id, index: c.index.get(), status: c.status.get(), youtube: c.youtube.get() }
  })
  await page.evaluate(() => window.fixture.changeChatFocus('different-chat'))
  assert.deepEqual(
    await page.evaluate(() => {
      const c = window.fixture.controller
      return { item: c.current()?.id, index: c.index.get(), status: c.status.get(), youtube: c.youtube.get() }
    }),
    invariant,
  )

  await popup.getByRole('button', { name: 'Pin', exact: true }).click()
  await page.locator('#workspace').click({ position: { x: 5, y: 5 } })
  assert.equal(await popup.count(), 1, 'pinned popup ignores outside clicks')
  await popup.getByRole('button', { name: 'Pinned', exact: true }).click()
  await page.keyboard.press('Escape')
  assert.equal(await popup.count(), 0, 'Escape dismisses an unpinned popup')
  assert.equal(await page.locator('.fluid-youtube-frame').count(), 1, 'closing the popup preserves the one YouTube engine')
  const closedEngine = await page.locator('.fluid-youtube-frame').boundingBox()
  assert.ok(closedEngine && closedEngine.width >= 400 && closedEngine.height >= 225, JSON.stringify(closedEngine))

  await floating.locator('.fluid-overlay-toggle').click()
  await popup.getByRole('button', { name: 'Queue', exact: true }).click()
  assert.equal(await page.evaluate(() => window.lastNavigation), '/media')
  assert.equal(
    await page.locator('.fluid-primary-nav').getByRole('button', { name: 'Queue', exact: true }).getAttribute('aria-current'),
    'page',
  )
  await popup.getByRole('button', { name: 'Dock', exact: true }).click()
  await floating.waitFor({ state: 'detached' })
  const docked = page.locator('.fluid-status-player')
  await docked.waitFor()
  assert.equal(await page.evaluate(() => document.querySelector('iframe.fluid-youtube-frame') === window.engineIdentity), true)
  const dockedPlacement = await docked.evaluate((el) => {
    const style = getComputedStyle(el)
    return { position: style.position, right: style.right, bottom: style.bottom, height: el.getBoundingClientRect().height }
  })
  assert.deepEqual(dockedPlacement, { position: 'fixed', right: '12px', bottom: '36px', height: 32 }, 'docked player is locked outside the reorderable host bar')
  for (const name of ['Play', 'Next', 'Mute', 'Close FluidMusic controls', 'Undock FluidMusic']) {
    assert.equal(await docked.getByRole('button', { name, exact: true }).count(), 1, name)
  }
  assert.equal(await popup.count(), 1, 'docking repositions the open menu instead of closing or remounting its engine')
  assert.equal(await page.locator('.fluid-youtube-frame').count(), 1, 'docking preserves the same YouTube engine')
  const dockedVolume = await docked.getByRole('slider', { name: 'FluidMusic volume' }).boundingBox()
  assert.ok(dockedVolume)
  await page.mouse.move(dockedVolume.x + 4, dockedVolume.y + dockedVolume.height / 2)
  await page.mouse.down()
  await page.mouse.move(dockedVolume.x + dockedVolume.width - 4, dockedVolume.y + dockedVolume.height / 2, { steps: 6 })
  assert.equal(await docked.isVisible(), true, 'holding docked volume keeps the docked player mounted')
  assert.ok(await page.evaluate(() => window.fixture.controller.volume.get() > .85))
  assert.equal(await docked.evaluate(el => getComputedStyle(el).right), '12px')
  assert.equal(await page.locator('#statusbar').textContent(), '')
  await page.mouse.up()
  await docked.getByRole('button', { name: 'Play', exact: true }).click()
  await docked.getByRole('button', { name: 'Pause', exact: true }).waitFor()
  await popup.getByRole('button', { name: 'Pause', exact: true }).waitFor()
  await docked.getByRole('button', { name: 'Pause', exact: true }).click()
  await docked.getByRole('button', { name: 'Play', exact: true }).waitFor()
  await docked.getByRole('button', { name: 'Close FluidMusic controls', exact: true }).click()
  assert.equal(await popup.count(), 0, 'docked controls can close the persistent menu without unmounting its engine')
  await docked.getByRole('button', { name: 'Open FluidMusic controls', exact: true }).click()
  await popup.waitFor()
  assert.equal(await popup.getByRole('button', { name: 'Undock', exact: true }).count(), 1, 'the menu works while docked')
  await popup.getByRole('button', { name: 'Undock', exact: true }).click()
  await floating.waitFor()
  if ((await popup.count()) === 0) await floating.locator('.fluid-overlay-toggle').click()
  await popup.waitFor()
  const popupGeometry = await popup.evaluate((el) => {
    const bounds = el.getBoundingClientRect()
    const body = el.querySelector('.fluid-popup-body')?.getBoundingClientRect()
    const player = el.querySelector('.fluid-mini-player')?.getBoundingClientRect()
    const details = el.querySelector('.fluid-mini-details')?.getBoundingClientRect()
    const controls = el.querySelector('.fluid-mini-controls')?.getBoundingClientRect()
    return {
      top: bounds.top, bottom: bounds.bottom,
      body: body && { top: body.top, bottom: body.bottom, height: body.height },
      player: player && { top: player.top, bottom: player.bottom, height: player.height },
      details: details && { top: details.top, bottom: details.bottom, height: details.height },
      controlsTop: controls?.top, controlsBottom: controls?.bottom,
    }
  })
  assert.ok(popupGeometry.controlsTop >= popupGeometry.top && popupGeometry.controlsBottom <= popupGeometry.bottom, JSON.stringify(popupGeometry))
  await page.evaluate(() => window.fixture.controller.reportYouTubeState({ kind: 'state', engine: 'embed', positionMs: 8000, durationMs: 258000 }))
  await popup.getByRole('slider', { name: 'Seek through current track' }).waitFor()
  const layout = await popup.evaluate(el => {
    const box = selector => { const r = el.querySelector(selector).getBoundingClientRect(); return { top: r.top, bottom: r.bottom, left: r.left, right: r.right } }
    return { art: box('.fluid-mini-art'), title: box('.fluid-mini-title'), seek: box('.fluid-player-progress'), transport: box('.fluid-player-controls'), volume: box('.fluid-volume'), download: box('.fluid-mini-links') }
  })
  assert.ok(layout.art.right <= layout.title.left && layout.title.bottom <= layout.seek.top)
  assert.ok(layout.seek.bottom <= layout.transport.top && layout.transport.right <= layout.volume.left)
  assert.ok(layout.download.top >= layout.transport.bottom)
  await page.screenshot({ path: `${review}/floating-player-popup.png`, fullPage: true })
  // Artwork belongs to the one left transport button, never a second tile.
  assert.equal(await floating.locator('.fluid-floating-eq, .fluid-floating-art').count(), 0)
  assert.equal(await floating.locator('.fluid-floating-play').count(), 1)
  const leftOrder = await floating.locator('.fluid-floating-bar').evaluate(el => [...el.children].map(child => child.className))
  assert.deepEqual(leftOrder, ['fluid-player-grip', 'fluid-floating-play', 'fluid-floating-next', 'fluid-now-playing', 'fluid-floating-actions'])
  await page.route('https://fluid-fixture.invalid/cover.svg', route => route.fulfill({ contentType: 'image/svg+xml', body: '<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64"><rect width="64" height="64" fill="teal"/><circle cx="32" cy="32" r="18" fill="white"/></svg>' }))
  await page.route('https://fluid-fixture.invalid/missing.svg', route => route.fulfill({ contentType: 'image/png', body: 'Deliberately invalid image fixture' }))
  const setArtwork = async artwork => page.evaluate(artwork => { const c = window.fixture.controller; c.queue.set(c.queue.get().map((item, i) => i === c.index.get() ? { ...item, artwork } : item)) }, artwork)
  await setArtwork('https://fluid-fixture.invalid/cover.svg')
  await floating.locator('.fluid-floating-play[data-artwork=true]').waitFor()
  await floating.getByRole('button', { name: 'Play', exact: true }).click()
  await floating.getByRole('button', { name: 'Pause', exact: true }).waitFor()
  await popup.getByRole('button', { name: 'Pause', exact: true }).waitFor()
  assert.equal(await floating.locator('.fluid-floating-play img').evaluate(el => getComputedStyle(el).animationPlayState), 'running')
  const turnA = await floating.locator('.fluid-floating-play img').evaluate(el => getComputedStyle(el).transform)
  await page.waitForTimeout(120)
  const turnB = await floating.locator('.fluid-floating-play img').evaluate(el => getComputedStyle(el).transform)
  assert.notEqual(turnA, turnB, 'playing artwork actually rotates')
  assert.equal(await floating.locator('.fluid-art-play-icon').evaluate(el => getComputedStyle(el).animationName), 'none')
  await page.emulateMedia({ reducedMotion: 'reduce' })
  assert.equal(await floating.locator('.fluid-floating-play img').evaluate(el => getComputedStyle(el).animationName), 'none')
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  await floating.getByRole('button', { name: 'Pause', exact: true }).click()
  await floating.getByRole('button', { name: 'Play', exact: true }).waitFor()
  assert.equal(await floating.locator('.fluid-floating-play img').evaluate(el => getComputedStyle(el).animationPlayState), 'paused')
  await floating.screenshot({ path: `${review}/artwork-button.png` })
  await setArtwork('https://fluid-fixture.invalid/missing.svg')
  await page.waitForFunction(() => !document.querySelector('.fluid-floating-play img'))
  assert.equal(await floating.locator('.fluid-floating-play').getAttribute('data-artwork'), 'false')
  await setArtwork('')
  assert.equal(await floating.locator('.fluid-floating-play img').count(), 0)
  assert.equal(await floating.locator('.fluid-floating-play').getAttribute('data-artwork'), 'false')
  assert.equal(await page.evaluate(() => document.querySelector('iframe.fluid-youtube-frame') === window.engineIdentity), true)
  await floating.getByRole('button', { name: 'Play', exact: true }).click()
  await floating.getByRole('button', { name: 'Pause', exact: true }).waitFor()
  assert.equal(await floating.locator('.fluid-floating-play').evaluate(el => getComputedStyle(el).animationName), 'fluid-play-breathe')
  await page.emulateMedia({ reducedMotion: 'reduce' })
  assert.equal(await floating.locator('.fluid-floating-play').evaluate(el => getComputedStyle(el).animationName), 'none')
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  await floating.getByRole('button', { name: 'Pause', exact: true }).click()
  await floating.getByRole('button', { name: 'Play', exact: true }).waitFor()
  assert.equal(await floating.locator('.fluid-floating-play').evaluate(el => getComputedStyle(el).animationName), 'none')
  await floating.screenshot({ path: `${review}/no-artwork-button.png` })
  for (const [name, destination] of [['Media', 'Browse'], ['Settings', 'Settings'], ['Queue', 'Queue']]) {
    await popup.getByRole('button', { name, exact: true }).click()
    assert.equal(await page.locator('.fluid-primary-nav').getByRole('button', { name: destination, exact: true }).getAttribute('aria-current'), 'page')
    assert.equal(await popup.locator('.fluid-mini-player').count(), 1, 'header destinations do not replace Now Playing')
    assert.equal(await page.evaluate(() => document.querySelector('iframe.fluid-youtube-frame') === window.engineIdentity), true)
  }
  await page.evaluate(() => window.fixture.leaveMedia())
  assert.equal(await page.evaluate(() => document.querySelector('iframe.fluid-youtube-frame') === window.engineIdentity), true)
  await page.evaluate(() => window.fixture.returnMedia())
  for (const width of [160, 400]) {
    await page.evaluate(width => window.fixture.controller.setOverlayWidth(width), width)
    assert.equal(Math.round((await floating.boundingBox()).width), width)
    assert.ok(await floating.evaluate(el => el.scrollWidth <= el.clientWidth), `active player @${width}`)
  }
  await page.evaluate(() => { window.fixtureSnapshot = { queue: window.fixture.controller.queue.get(), index: window.fixture.controller.index.get() }; window.fixture.controller.queue.set([]); window.fixture.controller.index.set(-1) })
  for (const width of [160, 400]) {
    await page.evaluate(width => window.fixture.controller.setOverlayWidth(width), width)
    assert.ok(await floating.evaluate(el => el.scrollWidth <= el.clientWidth), `empty player @${width}`)
    assert.equal(await floating.getByRole('button', { name: 'Play', exact: true }).isDisabled(), true)
  }
  await page.evaluate(() => { window.fixture.controller.queue.set(window.fixtureSnapshot.queue); window.fixture.controller.index.set(window.fixtureSnapshot.index) })

  // A real pointer click on the new transport uses the existing queue path.
  await page.evaluate(() => window.fixture.controller.add({ source: 'youtube', id: 'youtube:abcdefgh002', url: 'https://www.youtube.com/watch?v=abcdefgh002', title: 'Next fixture track' }))
  const beforeNext = await page.evaluate(() => window.fixture.controller.index.get())
  const beforeNextBox = await floating.boundingBox()
  await floating.getByRole('button', { name: 'Next', exact: true }).click()
  await page.waitForFunction(before => window.fixture.controller.index.get() === before + 1, beforeNext)
  assert.deepEqual(await floating.boundingBox(), beforeNextBox, 'Next never starts a drag')
  assert.equal(await popup.locator('.fluid-mini-title').textContent(), 'Next fixture track')

  for (const width of [1440, 980, 720, 390]) {
    await page.setViewportSize({ width, height: 900 })
    for (const name of ['Browse', 'Library', 'Queue', 'Settings']) {
      await page.locator('.fluid-primary-nav').getByRole('button', { name, exact: true }).click()
      const overflow = await page
        .locator('.fluid-content')
        .evaluate((el) => el.scrollWidth - el.clientWidth)
      assert.ok(overflow <= 2, `${name}@${width} overflow ${overflow}`)
    }
  }
  await page.setViewportSize({ width: 1440, height: 960 })
  await page
    .locator('.fluid-primary-nav')
    .getByRole('button', { name: 'Browse', exact: true })
    .click()
  await page.screenshot({ path: `${review}/desktop.png`, fullPage: true })
  await page.setViewportSize({ width: 390, height: 844 })
  await page.screenshot({ path: `${review}/mobile.png`, fullPage: true })

  await page.setViewportSize({ width: 1440, height: 960 })
  await page
    .locator('.fluid-primary-nav')
    .getByRole('button', { name: 'Library', exact: true })
    .click()
  await page.getByRole('tab', { name: 'Collections', exact: true }).click()
  await page.getByRole('heading', { name: 'Local collections' }).waitFor()
  assert.equal(
    await page.getByRole('button', { name: /After hours/ }).count(),
    1,
    'legacy mix stays readable',
  )
  assert.equal(await page.getByRole('button', { name: 'Edit details' }).count(), 0)

  const report = await new AxeBuilder({ page })
    .include('.fluid-root')
    .include('.fluid-floating-player')
    .withTags(['wcag2a', 'wcag2aa'])
    .analyze()
  await writeFile(`${evidence}/accessibility.json`, JSON.stringify(report.violations, null, 2))
  assert.deepEqual(
    report.violations.map((v) => v.id),
    [],
  )
  assert.deepEqual(errors, [])
  console.log(
    'Verified isolated fixture: inert titlebar portals, floating/docked gestures, held volume, iframe identity across menus/routes, bridge-driven playback icons, header menu destinations, active/empty 160–400px layouts, library navigation, and WCAG checks. Provider responses are fixtures, not live playback proof.',
  )
} catch (error) {
  console.error('UI failure state', await page.evaluate(() => ({ status: window.fixture?.controller.status.get(), youtube: window.fixture?.controller.youtube.get(), message: window.fixture?.controller.message.get(), frames: [...document.querySelectorAll('iframe')].map(f => f.src) })))
  console.error('UI console errors', errors)
  await page.screenshot({ path: `${evidence}/failure.png`, fullPage: true })
  throw error
} finally {
  await browser.close()
  server.close()
}
