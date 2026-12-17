import { expect, test } from '@playwright/test'
import type { Page } from '@playwright/test'

/** 10 km due north, climbing 200 m. */
const KM = 1 / 111.195
const routeGpx = (name: string, from = 0, times = false) => `<?xml version="1.0"?><gpx version="1.1"><trk><name>${name}</name><trkseg>${Array.from({ length: 101 }, (_, i) =>
  `<trkpt lat="${42 + (from + i / 10) * KM}" lon="1"><ele>${500 + i * 2}</ele>${times ? `<time>2026-05-01T08:${String(Math.floor(i / 60)).padStart(2, '0')}:${String(i % 60).padStart(2, '0')}Z</time>` : ''}</trkpt>`).join('')}</trkseg></trk></gpx>`

interface Upload { filename: string; body: string }

async function setup(page: Page, options: { native?: boolean; journal?: string; uploadStatus?: () => number } = {}) {
  const uploads: Upload[] = []
  const journal = { text: options.journal ?? '' }
  if (options.native) {
    await page.addInitScript(() => {
      const state = { recording: false, error: '', fix: null as unknown }
      Object.assign(window, {
        rideDevice: state,
        rideCalls: [] as string[],
        OverlandRide: {
          state: () => JSON.stringify(state),
          follow: (on: boolean) => (window as never as { rideCalls: string[] }).rideCalls.push(`follow:${on}`),
          startRecording: () => { state.recording = true },
          stopRecording: () => { state.recording = false },
          alert: () => (window as never as { rideCalls: string[] }).rideCalls.push('alert'),
        },
      })
    })
  }
  await page.route('**/*', async route => {
    const request = route.request()
    const url = new URL(request.url())
    const json = (body: unknown, status = 200) => route.fulfill({ status, json: body })
    switch (url.pathname) {
      case '/config':
        return json({
          offline: { enabled: true, mode: 'auto', routing: '/offline/routing', status: '/offline/status', packs: '/offline/packs', modeControl: '/offline/mode' },
          services: { broomRoute: '/routing/broom/route', broomAnnotate: '/routing/broom/annotate', pois: '/pois/search' },
          maps: { openfreemap: { style: '/test/style.json' } },
        })
      case '/test/style.json':
        return json({ version: 8, sources: {}, layers: [{ id: 'background', type: 'background', paint: { 'background-color': '#dce4d4' } }] })
      case '/mobile/capabilities': return json({ native: false })
      case '/mobile/draft': return json(request.method() === 'PUT' ? { ok: true } : null)
      case '/files': return json({ files: ['morning.gpx', 'afternoon.gpx'] })
      case '/gpx/morning.gpx': return route.fulfill({ contentType: 'application/gpx+xml', body: routeGpx('Morning', 0, true) })
      case '/gpx/afternoon.gpx': return route.fulfill({ contentType: 'application/gpx+xml', body: routeGpx('Afternoon', 12) })
      case '/offline/routing': return json({ enabled: true, ready: true, regionId: 'test', name: 'Test', generationId: '1', cached: [], cacheBytes: 0 })
      case '/offline/packs': return json([])
      case '/routing/broom/annotate':
        return json({
          schemaVersion: 1, distanceMeters: 10000, surfaces: [{ surface: 'gravel', distanceMeters: 10000 }],
          spans: [
            { start: { index: 0, fraction: 0 }, end: { index: 60, fraction: 0 }, distanceMeters: 6000, matched: true, surface: 'gravel', tracktype: 'grade3', road: { highway: 'track', smoothness: 'very_bad' } },
            { start: { index: 60, fraction: 0 }, end: { index: 100, fraction: 0 }, distanceMeters: 4000, matched: true, surface: 'gravel', road: { highway: 'track' } },
          ],
        })
      case '/pois/search': {
        const fuel = request.postDataJSON().kind === 'fuel'
        return json({ elements: fuel ? [{ type: 'node', id: 1, lat: 42 + 7 * KM, lon: 1, tags: { name: 'Repsol Norte' } }] : [] })
      }
      case '/upload': {
        const status = options.uploadStatus?.() ?? 200
        const body = request.postData() ?? ''
        if (status === 200) uploads.push({ filename: /filename="([^"]+)"/.exec(body)?.[1] ?? '', body })
        return json(status === 200 ? { ok: true } : { detail: 'A track with that name already exists' }, status)
      }
      case '/mobile/ride': {
        if (request.method() === 'DELETE') {
          if (Number(url.searchParams.get('size')) < journal.text.length) return route.fulfill({ status: 409, body: 'newer points' })
          journal.text = ''
          return route.fulfill({ status: 204 })
        }
        const from = Number(url.searchParams.get('from') ?? 0)
        if (from > journal.text.length) return json({ next: 0, more: false, records: [] })
        return json({
          next: journal.text.length, more: false,
          records: journal.text.slice(from).split('\n').filter(Boolean).map(line => JSON.parse(line)),
        })
      }
    }
    if (url.host !== '127.0.0.1:4174') return route.abort()
    return route.continue()
  })
  return { uploads, journal }
}

const points = (start: number, count: number, lat = 42) =>
  Array.from({ length: count }, (_, i) => JSON.stringify({ t: start + i * 10_000, lat: lat + i * 0.1 * KM, lon: 1, acc: 4 }) + '\n').join('')
const segment = (start: number, count: number, lat?: number) => `{"seg":${start}}\n${points(start, count, lat)}`
const START = Date.parse('2026-05-01T10:00:00Z')

async function openTrack(page: Page) {
  await page.goto('/')
  await page.getByRole('button', { name: 'Library', exact: true }).click()
  await page.getByRole('button', { name: /^Morning/ }).click()
  await expect(page.getByRole('heading', { name: 'Morning', exact: true })).toBeVisible()
}

/** Offset east in metres, at 42° north. */
const east = (metres: number) => 1 + metres / (111195 * Math.cos((42 * Math.PI) / 180))

test('follows a route: progress, climb, next fuel, off route and back', async ({ page, context }) => {
  test.slow()
  await context.grantPermissions(['geolocation'])
  await context.setGeolocation({ latitude: 42 + 2 * KM, longitude: 1, accuracy: 5 })
  await setup(page)
  await openTrack(page)
  await page.getByRole('button', { name: 'Ride mode', exact: true }).click()
  const panel = page.getByRole('region', { name: 'Ride mode' })
  await expect(panel).toContainText('On route')
  await expect(panel).toContainText('8.0 km')
  await expect(panel.getByText('Climb left')).toBeVisible()
  await expect(panel).toContainText('Repsol Norte')
  await expect(panel).toContainText('5.0 km')
  await expect(panel).toContainText('No mapped water ahead')
  await expect(panel).toContainText('Recording needs the Android app')
  await expect(page.getByRole('navigation')).toHaveCount(0)

  for (const offset of [200, 260, 320, 380]) {
    await context.setGeolocation({ latitude: 42 + 2 * KM, longitude: east(offset), accuracy: 5 })
    await page.waitForTimeout(250)
  }
  await expect(panel.getByRole('alert')).toContainText('Off route · 380 m away')
  await expect(panel).toContainText('8.0 km')
  await context.setGeolocation({ latitude: 42 + 4 * KM, longitude: 1, accuracy: 5 })
  await expect(panel).toContainText('On route')
  await expect(panel).toContainText('6.0 km')

  await page.getByRole('button', { name: 'Close ride mode' }).click()
  await expect(page.getByRole('navigation')).toBeVisible()
})

test('dragging the map stops it recentring until asked', async ({ page, context }) => {
  await context.grantPermissions(['geolocation'])
  await context.setGeolocation({ latitude: 42, longitude: 1, accuracy: 5 })
  await setup(page)
  await page.goto('/')
  await page.getByRole('button', { name: 'Ride mode', exact: true }).click()
  await expect(page.getByRole('region', { name: 'Ride mode' })).toContainText('Riding without a route')
  const centre = page.getByRole('button', { name: 'Centre on my position' })
  await expect(centre).toHaveAttribute('aria-pressed', 'true')
  await page.mouse.move(150, 200)
  await page.mouse.down()
  await page.mouse.move(220, 260, { steps: 6 })
  await page.mouse.up()
  await expect(centre).toHaveAttribute('aria-pressed', 'false')
  await centre.click()
  await expect(centre).toHaveAttribute('aria-pressed', 'true')
})

test('records in the background, then saves the ride and clears it', async ({ page }) => {
  test.slow()
  let status = 409
  const state = await setup(page, { native: true, uploadStatus: () => status })
  await page.goto('/')
  await page.getByRole('button', { name: 'Ride mode', exact: true }).click()
  const panel = page.getByRole('region', { name: 'Ride mode' })
  await expect(panel).toContainText('Waiting for GPS')
  await panel.getByRole('button', { name: 'Record this ride' }).click()
  state.journal.text = segment(START, 31)
  await expect(panel).toContainText('3.0 km')
  await expect(panel).toContainText('0:05 moving')

  // Leaving ride mode does not stop it.
  await page.getByRole('button', { name: 'Close ride mode' }).click()
  state.journal.text += points(START + 310_000, 10, 42 + 3.1 * KM)
  await page.getByRole('button', { name: 'Ride mode, recording' }).click()
  await expect(panel).toContainText('4.0 km')
  await panel.getByRole('button', { name: 'Stop and save' }).click()

  const dialog = page.getByRole('dialog', { name: 'Save your ride' })
  await dialog.getByLabel('Save your ride').fill('Monegros')
  await dialog.getByRole('button', { name: 'Save ride' }).click()
  await expect(page.getByText('already exists')).toBeVisible()
  expect(state.journal.text).not.toBe('')
  status = 200
  await dialog.getByRole('button', { name: 'Save ride' }).click()
  await expect(dialog).toHaveCount(0)
  expect(state.uploads.map(u => u.filename)).toEqual(['monegros.gpx'])
  expect(state.uploads[0].body.match(/<trkpt/g)).toHaveLength(41)
  expect(state.uploads[0].body).toContain('2026-05-01T10:00:00')
  expect(state.uploads[0].body).not.toContain('<ele>')
  expect(state.journal.text).toBe('')
  await expect(page.getByRole('complementary', { name: 'Unsaved ride' })).toHaveCount(0)
})

test('an interrupted ride is offered at launch and its parts are never joined up', async ({ page }) => {
  const state = await setup(page, {
    native: true,
    journal: segment(START, 11) + segment(START + 3_600_000, 21, 42.5),
  })
  await page.goto('/')
  const card = page.getByRole('complementary', { name: 'Unsaved ride' })
  await expect(card).toContainText('3.0 km recorded')
  await card.getByRole('button', { name: 'Save ride' }).click()
  const dialog = page.getByRole('dialog', { name: 'Save your ride' })
  await expect(dialog).toContainText('saved as 2 tracks')
  await dialog.getByLabel('Save your ride').fill('Teruel')
  await dialog.getByRole('button', { name: 'Save ride' }).click()
  await expect(card).toHaveCount(0)
  await expect(dialog).toHaveCount(0)
  expect(state.uploads.map(u => u.filename)).toEqual(['teruel-part-1.gpx', 'teruel-part-2.gpx'])
})

test('discarding a ride asks first', async ({ page }) => {
  const state = await setup(page, { native: true, journal: segment(START, 11) })
  await page.goto('/')
  const card = page.getByRole('complementary', { name: 'Unsaved ride' })
  await card.getByRole('button', { name: 'Discard ride' }).click()
  await page.getByRole('dialog').getByRole('button', { name: 'Cancel' }).click()
  expect(state.journal.text).not.toBe('')
  await card.getByRole('button', { name: 'Discard ride' }).click()
  await page.getByRole('dialog').getByRole('button', { name: 'Discard ride' }).click()
  await expect(card).toHaveCount(0)
  expect(state.journal.text).toBe('')
  expect(state.uploads).toHaveLength(0)
})

test('the native alert sounds once per wrong turn, and a refusal is explained', async ({ page }) => {
  await setup(page, { native: true })
  await openTrack(page)
  await page.getByRole('button', { name: 'Ride mode', exact: true }).click()
  const fix = (lon: number, time: number) => page.evaluate(([lat, lon, time]) => {
    (window as never as { rideDevice: { fix: unknown } }).rideDevice.fix = { lat, lon, accuracyM: 5, time }
  }, [42 + 2 * KM, lon, time])
  const panel = page.getByRole('region', { name: 'Ride mode' })
  await fix(1, 1000)
  await expect(panel).toContainText('On route')
  for (let i = 1; i <= 5; i++) {
    await fix(east(300 + i), 1000 + i * 1000)
    await page.waitForTimeout(1050)
  }
  await expect(panel.getByRole('alert')).toContainText('Off route')
  expect(await page.evaluate(() => (window as never as { rideCalls: string[] }).rideCalls)).toEqual(['follow:true', 'alert'])
  await page.evaluate(() => { (window as never as { rideDevice: { error: string } }).rideDevice.error = 'permission' })
  await expect(panel).toContainText('Precise location is off')
})

test('joins a library track, names the gap and can be undone', async ({ page }) => {
  await setup(page)
  await openTrack(page)
  await page.getByRole('button', { name: 'Edit track', exact: true }).click()
  await page.getByRole('button', { name: 'Join track', exact: true }).click()
  const dialog = page.getByRole('dialog', { name: 'Join track' })
  await expect(dialog.getByRole('button', { name: 'Morning' })).toHaveCount(0)
  await dialog.getByRole('button', { name: 'Afternoon' }).click()
  await expect(page.getByText('A 2.0 km gap is now a straight line. Times were removed')).toBeVisible()
  await expect(page.locator('.track-meta')).toContainText('202 points')
  await page.getByRole('button', { name: 'Undo', exact: true }).click()
  await expect(page.locator('.track-meta')).toContainText('101 points')
})

test('route details show roughness and firmness from their own tags', async ({ page }) => {
  await setup(page)
  await openTrack(page)
  await page.getByRole('button', { name: 'Route details', exact: true }).click()
  const details = page.getByRole('dialog', { name: 'Route details' })
  const roughness = details.getByRole('list', { name: 'Roughness' })
  await expect(roughness).toContainText('Rough6.0 km60%')
  await expect(roughness).toContainText('Not tagged4.0 km40%')
  await expect(details.getByRole('list', { name: /Track firmness/ })).toContainText('Grade 3')
})

test('ride mode docks beside the map in landscape', async ({ page, context }) => {
  await page.setViewportSize({ width: 915, height: 412 })
  await context.grantPermissions(['geolocation'])
  await context.setGeolocation({ latitude: 42 + 2 * KM, longitude: 1, accuracy: 5 })
  await setup(page)
  await openTrack(page)
  await page.getByRole('button', { name: 'Ride mode', exact: true }).click()
  const panel = page.getByRole('region', { name: 'Ride mode' })
  await expect(panel).toContainText('On route')
  const box = (await panel.boundingBox())!
  const map = (await page.locator('.map-stage').boundingBox())!
  expect(map.x).toBeGreaterThanOrEqual(box.x + box.width - 1)
})
