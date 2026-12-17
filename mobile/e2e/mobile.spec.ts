import { expect, test } from '@playwright/test'
import type { Page } from '@playwright/test'

const fixture = `<?xml version="1.0"?><gpx version="1.1"><wpt lat="42.01" lon="1.01"><name>Water</name><sym>Drinking Water</sym></wpt><trk><name>Created Track</name><trkseg>${Array.from({ length: 10 }, (_, i) => `<trkpt lat="${42 + i / 100}" lon="${1 + i / 100}"><ele>${400 + i * 10}</ele><time>2026-09-23T08:00:0${i}Z</time></trkpt>`).join('')}</trkseg></trk></gpx>`

async function setup(page: Page) {
  const drafts = new Map<string, Record<string, unknown>>()
  let draft: unknown = null
  const writes: { url: string; body: string | null }[] = []
  const routes: { profile: string; accessPermit: boolean }[] = []
  await page.route('**/*', async (route) => {
    const url = new URL(route.request().url())
    const json = (body: unknown, status = 200) =>
      route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) })
    if (url.pathname === '/config')
      return json({
        offline: {
          enabled: true,
          mode: 'auto',
          routing: '/offline/routing',
          status: '/offline/status',
          packs: '/offline/packs',
          modeControl: '/offline/mode',
        },
        services: { broomRoute: '/routing/broom/route', broomAnnotate: '/routing/broom/annotate', places: '/places/search' },
        maps: { openfreemap: { style: '/test/style.json' } },
      })
    if (url.pathname === '/test/style.json')
      return json({
        version: 8,
        sources: {},
        layers: [
          { id: 'background', type: 'background', paint: { 'background-color': '#dce4d4' } },
        ],
      })
    if (url.pathname === '/mobile/capabilities') return json({ native: false })
    if (url.pathname === '/mobile/draft') {
      if (route.request().method() === 'PUT') {
        draft = route.request().postDataJSON()
        return json({ ok: true })
      }
      return json(draft)
    }
    if (url.pathname === '/files') return json({ files: ['original-filename.gpx'] })
    if (url.pathname === '/drafts')
      return json({ drafts: [...drafts].map(([id, plan]) => ({ id, updatedAt: '2026-05-01T10:00:00Z', plan })) })
    if (url.pathname.startsWith('/drafts/')) {
      const id = url.pathname.split('/').pop()!
      if (route.request().method() === 'PUT') drafts.set(id, route.request().postDataJSON())
      else drafts.delete(id)
      return route.fulfill({ status: 204 })
    }
    if (url.pathname.startsWith('/gpx/') && route.request().method() === 'GET')
      return route.fulfill({ contentType: 'application/gpx+xml', body: fixture })
    if (url.pathname.startsWith('/gpx/') || url.pathname === '/upload') {
      writes.push({ url: url.pathname, body: route.request().postData() })
      return json({ ok: true })
    }
    if (url.pathname === '/offline/routing')
      return json({
        enabled: true,
        ready: true,
        regionId: 'test',
        name: 'Test region',
        generationId: '1',
        cached: [],
        cacheBytes: 0,
      })
    if (url.pathname === '/offline/packs') return json([])
    if (url.pathname === '/offline/mode') return json({ mode: route.request().postDataJSON().mode })
    if (url.pathname === '/routing/broom/route') {
      routes.push(route.request().postDataJSON())
      return json({
        schemaVersion: 1,
        coordinates: [
          { lat: 42, lon: 1 },
          { lat: 42.1, lon: 1.1 },
        ],
        elevations: [
          { meters: 300, interpolated: false },
          { meters: 350, interpolated: true },
        ],
        segments: [],
        distanceMeters: 13000,
        durationSeconds: 900,
      })
    }
    if (url.host !== '127.0.0.1:4174') return route.abort()
    return route.continue()
  })
  return { writes, routes, drafts, draft: () => draft }
}

async function incomingInbox(page: Page) {
  let items: { id: string; filename: string; content: string }[] = []
  let reads = 0
  let failAcknowledgement = false
  await page.route('**/mobile/capabilities', route => route.fulfill({ json: { native: false, incomingGPX: true } }))
  await page.route('**/mobile/incoming**', route => {
    const path = new URL(route.request().url()).pathname
    if (path === '/mobile/incoming') return route.fulfill({ json: items.map(({ id, filename }) => ({ id, filename })) })
    const id = path.split('/').pop()
    if (route.request().method() === 'DELETE') {
      if (failAcknowledgement) return route.fulfill({ status: 503, body: 'Temporary cleanup error' })
      items = items.filter(item => item.id !== id)
      return route.fulfill({ status: 204 })
    }
    const item = items.find(item => item.id === id)
    reads++
    return item ? route.fulfill({ json: item }) : route.fulfill({ status: 404 })
  })
  return {
    add: (filename: string, content = fixture) => items.push({ id: String(items.length + 1), filename, content }),
    count: () => items.length,
    reads: () => reads,
    failAck: (value: boolean) => { failAcknowledgement = value },
  }
}

test('cold-start shared GPX waits for draft restoration and remains create-only', async ({ page }) => {
  const state = await setup(page)
  const inbox = await incomingInbox(page)
  inbox.add('original-filename.gpx')
  let release!: () => void
  const restored = new Promise<void>(resolve => { release = resolve })
  await page.route('**/mobile/draft', async route => {
    if (route.request().method() !== 'GET') return route.fallback()
    await restored
    await route.fulfill({ json: null })
  })
  await page.goto('/')
  await expect(page.getByRole('navigation')).toBeVisible()
  expect(inbox.reads()).toBe(0)
  release()
  await expect(page.getByRole('heading', { name: 'Original filename', exact: true })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Save to library', exact: true })).toBeVisible()
  await expect.poll(() => inbox.count()).toBe(0)
  await expect.poll(() => state.draft()).toMatchObject({ document: { libraryFilename: null, dirty: true } })
  expect(state.writes).toHaveLength(0)
  await page.reload()
  await expect(page.getByRole('button', { name: 'Open shared GPX', exact: true })).toHaveCount(0)
})

test('warm shared GPX preserves unsaved edits until replacement is confirmed', async ({ page }) => {
  const state = await setup(page)
  const inbox = await incomingInbox(page)
  await page.goto('/')
  await page.getByRole('button', { name: 'Library', exact: true }).click()
  await page.getByRole('button', { name: /Original filename/ }).click()
  await page.getByRole('button', { name: 'Edit track', exact: true }).click()
  await page.getByRole('button', { name: 'Reverse', exact: true }).click()
  inbox.add('received.gpx')
  const banner = page.getByRole('complementary', { name: 'Shared GPX' })
  await expect(banner).toContainText('received.gpx')
  expect(inbox.reads()).toBe(0)
  await banner.getByRole('button', { name: 'Open shared GPX' }).click()
  const dialog = page.getByRole('dialog', { name: 'Open another track?' })
  await dialog.getByRole('button', { name: 'Cancel', exact: true }).click()
  await expect(page.getByRole('heading', { name: 'Original filename', exact: true })).toBeVisible()
  expect(inbox.count()).toBe(1)
  await banner.getByRole('button', { name: 'Open shared GPX' }).click()
  await dialog.getByRole('button', { name: 'Open track', exact: true }).click()
  await expect(page.getByRole('heading', { name: 'Received', exact: true })).toBeVisible()
  await expect.poll(() => inbox.count()).toBe(0)
  expect(state.writes).toHaveLength(0)
})

test('a malformed shared GPX can be dismissed without replacing the current track', async ({ page }) => {
  await setup(page)
  const inbox = await incomingInbox(page)
  await page.goto('/')
  await page.getByRole('button', { name: 'Library', exact: true }).click()
  await page.getByRole('button', { name: /Original filename/ }).click()
  inbox.add('broken.gpx', '<gpx><not-a-track/></gpx>')
  const banner = page.getByRole('complementary', { name: 'Shared GPX' })
  await expect(banner).toContainText('No usable track')
  await expect(page.getByRole('heading', { name: 'Original filename', exact: true })).toBeVisible()
  await banner.getByRole('button', { name: 'Dismiss shared GPX' }).click()
  await expect.poll(() => inbox.count()).toBe(0)
  await expect(banner).toHaveCount(0)
})

test('shared multi-track GPX uses the existing chooser and retries cleanup without reopening', async ({ page }) => {
  const state = await setup(page)
  const inbox = await incomingInbox(page)
  inbox.add('parts.gpx', fixture.replace('</gpx>', '<trk><name>Second part</name><trkseg><trkpt lat="42" lon="1"/><trkpt lat="42.1" lon="1.1"/></trkseg></trk></gpx>'))
  inbox.failAck(true)
  await page.goto('/')
  const chooser = page.getByRole('dialog', { name: 'Choose track' })
  await expect(chooser).toBeVisible()
  await chooser.getByRole('button', { name: /Second part/ }).click()
  await expect(page.getByRole('heading', { name: 'Parts 2', exact: true })).toBeVisible()
  const reads = inbox.reads()
  inbox.failAck(false)
  await expect.poll(() => inbox.count()).toBe(0)
  expect(inbox.reads()).toBe(reads)
  expect(state.writes).toHaveLength(0)
  await expect(chooser).toHaveCount(0)
})

test('app and local GPX editing remain usable while backend startup is pending', async ({ page }) => {
  await setup(page)
  let release!: () => void
  const ready = new Promise<void>(resolve => { release = resolve })
  const providerRequests: string[] = []
  page.on('request', request => {
    const url = new URL(request.url())
    if (url.pathname === '/test/style.json' || url.hostname !== '127.0.0.1') providerRequests.push(url.href)
  })
  await page.route('**/config', async route => {
    await ready
    await route.fulfill({ json: { offline: { enabled: true, mode: 'cache-only' }, maps: { openfreemap: { style: '/test/style.json' } } } })
  })
  await page.goto('/')
  await expect(page.getByText('Opening saved maps and routing…')).toBeVisible()
  await page.getByRole('button', { name: 'Library', exact: true }).click()
  await page.getByLabel('Open GPX file').setInputFiles({ name: 'local.gpx', mimeType: 'application/gpx+xml', buffer: Buffer.from(fixture) })
  await expect(page.getByRole('button', { name: 'Save to library', exact: true })).toBeVisible()
  expect(providerRequests).toEqual([])
  release()
  await expect(page.getByText('Opening saved maps and routing…')).toHaveCount(0)
  await expect.poll(() => providerRequests.some(url => url.endsWith('/test/style.json'))).toBe(true)
  await expect(page.getByRole('button', { name: 'Save to library', exact: true })).toBeVisible()
})

test('startup failures show an in-app error and configuration can be retried', async ({ page }) => {
  await setup(page)
  let failed = true
  await page.route('**/config', route => failed
    ? route.fulfill({ status: 503, body: 'Could not open local maps and routing' })
    : route.fulfill({ json: { maps: { openfreemap: { style: '/test/style.json' } } } }))
  await page.goto('/')
  await expect(page.getByRole('alert')).toContainText('Could not open local maps and routing')
  await page.getByRole('button', { name: 'Library', exact: true }).click()
  await expect(page.getByRole('button', { name: 'Import GPX', exact: true })).toBeVisible()
  failed = false
  await page.getByRole('button', { name: 'Retry', exact: true }).click()
  await expect(page.getByRole('alert')).toHaveCount(0)
})

test('library deletes only the confirmed filename and retains tracks after a failure', async ({ page }) => {
  await setup(page)
  const filename = 'Ruta #1 & río.gpx'
  let files = [filename, 'another-track.gpx']
  let fail = true
  const deleted: string[] = []
  await page.route('**/files', route => route.fulfill({ json: { files } }))
  await page.route('**/gpx/**', async route => {
    expect(route.request().method()).toBe('DELETE')
    const path = new URL(route.request().url()).pathname
    deleted.push(decodeURIComponent(path.slice('/gpx/'.length)))
    if (fail) return route.fulfill({ status: 500, json: { error: 'Could not delete track' } })
    files = files.filter(file => file !== deleted.at(-1))
    return route.fulfill({ json: { message: 'File deleted successfully' } })
  })
  await page.goto('/')
  await page.getByRole('button', { name: 'Library', exact: true }).click()
  const remove = page.getByRole('button', { name: `Delete ${filename}`, exact: true })
  await remove.click()
  const dialog = page.getByRole('dialog', { name: 'Delete track?', exact: true })
  await expect(dialog).toContainText(filename)
  await dialog.getByRole('button', { name: 'Cancel', exact: true }).click()
  expect(deleted).toEqual([])
  await expect(remove).toBeVisible()
  await remove.click()
  await dialog.getByRole('button', { name: 'Delete track', exact: true }).click()
  await expect(page.locator('.toast')).toContainText('Could not delete track')
  await expect(remove).toBeVisible()
  await expect(dialog).toBeVisible()
  fail = false
  await dialog.getByRole('button', { name: 'Delete track', exact: true }).click()
  await expect(dialog).toHaveCount(0)
  await expect(remove).toHaveCount(0)
  expect(deleted).toEqual([filename, filename])
  await expect(page.getByRole('button', { name: 'Delete another-track.gpx', exact: true })).toBeVisible()
  await page.reload()
  await page.getByRole('button', { name: 'Library', exact: true }).click()
  await expect(remove).toHaveCount(0)
  await page.getByRole('button', { name: 'Delete another-track.gpx', exact: true }).click()
  await dialog.getByRole('button', { name: 'Delete track', exact: true }).click()
  await expect(page.getByRole('heading', { name: 'A little inspiration?' })).toBeVisible()
})

test('Explore is a full map and one offline button downloads the complete area', async ({
  page,
}) => {
  await setup(page)
  const preparations: unknown[] = []
  const packRequests: Record<string, unknown>[] = []
  await page.route('**/offline/routing/suggest', (route) =>
    route.fulfill({
      json: { region: { regionId: 'test', name: 'Test region', coversView: true } },
    }),
  )
  await page.route('**/offline/routing/prepare', (route) => {
    preparations.push(route.request().postDataJSON())
    return route.fulfill({ json: { enabled: true, ready: true, regionId: 'test', cached: [] } })
  })
  await page.route('**/offline/packs/estimate', (route) =>
    route.fulfill({ json: { resources: 100, bytes: 4096, blocked: [] } }),
  )
  await page.route('**/offline/packs', (route) => {
    if (route.request().method() === 'POST') {
      packRequests.push(route.request().postDataJSON())
      return route.fulfill({ json: { id: 'area-1', name: 'Map: Test region', state: 'queued' } })
    }
    return route.fulfill({
      json: packRequests.length
        ? [{ id: 'area-1', name: 'Map: Test region', state: 'running', done: 20, total: 100 }]
        : [],
    })
  })
  await page.goto('/')
  await expect(page.getByRole('textbox', { name: 'Search places' })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Fuel', exact: true })).toBeVisible()
  await expect(page.locator('.bottom-sheet')).toHaveCount(0)
  await expect(page.getByText('Find your own way')).toHaveCount(0)
  await page.getByRole('button', { name: 'Offline', exact: true }).click()
  await expect(page.locator('.bottom-sheet')).toHaveCount(0)
  await page.getByRole('button', { name: /^Download this area/ }).click()
  await expect.poll(() => packRequests.length).toBe(1)
  expect(preparations).toEqual([{ regionId: 'test', update: false }])
  expect(packRequests[0]).toMatchObject({
    regional: true,
    coverageKind: 'area',
    name: 'Map: Visible area near Test region',
    layers: ['openfreemap'],
    scopes: ['elevation', 'pois', 'fuel'],
    minZoom: 5,
    maxZoom: 14,
  })
  expect(packRequests[0].bbox).toHaveLength(4)
  await expect(page.getByRole('button', { name: /^Stop downloads/ })).toBeVisible()
})

test('area download refuses incomplete routing coverage before starting jobs', async ({ page }) => {
  await setup(page)
  let started = false
  await page.route('**/offline/routing/suggest', (route) =>
    route.fulfill({ json: { region: { regionId: 'test', name: 'Test', coversView: false } } }),
  )
  await page.route('**/offline/routing/prepare', (route) => {
    started = true
    return route.fulfill({ json: {} })
  })
  await page.goto('/')
  await page.getByRole('button', { name: 'Offline', exact: true }).click()
  await page.getByRole('button', { name: /^Download this area/ }).click()
  await expect(page.getByRole('status')).toContainText('smaller area')
  expect(started).toBe(false)
})

test('region browser clearly lists downloads, browses countries and shows every resource', async ({
  page,
}) => {
  await setup(page)
  const bounds = { south: 40, west: -2, north: 43, east: 1 }
  let pack: Record<string, unknown> | null = null
  await page.route('**/offline/routing', (route) =>
    route.fulfill({
      json: {
        enabled: true,
        ready: true,
        regionId: 'aragon',
        generationId: 'one',
        cached: [{ regionId: 'aragon', generationId: 'one', name: 'Aragón', selected: true }],
        cacheBytes: 1024,
      },
    }),
  )
  await page.route('**/offline/routing/regions', (route) =>
    route.fulfill({
      json: {
        regions: [
          {
            id: 'spain',
            name: 'Spain',
            parent: 'europe',
            kind: 'country',
            installed: false,
            bbox: { south: 36, west: -9, north: 44, east: 4 },
          },
          {
            id: 'aragon',
            name: 'Aragón',
            parent: 'spain',
            kind: 'region',
            installed: true,
            active: true,
            bbox: bounds,
          },
        ],
      },
    }),
  )
  await page.route('**/offline/routing/prepare', (route) =>
    route.fulfill({ json: { enabled: true, ready: true, regionId: 'aragon', cached: [] } }),
  )
  await page.route('**/offline/packs/estimate', (route) =>
    route.fulfill({
      json: {
        resources: 22000,
        bytes: 4096,
        blocked: [{ resource: 'water', reason: 'City-sized searches are required for water' }],
      },
    }),
  )
  await page.route('**/offline/packs', (route) => {
    if (route.request().method() === 'POST')
      pack = {
        id: 'region-pack',
        name: 'Map: Aragón',
        coverageKind: 'region',
        state: 'running',
        batchesTotal: 172,
        batchesDone: 1,
        unavailable: [{ resource: 'water', reason: 'City-sized searches are required for water' }],
        bbox: bounds,
        resources: Object.fromEntries(
          ['vector-map', 'elevation', 'fuel-prices', 'fuel-stations', 'water', 'campsites'].map(
            (key) => [key, { done: key === 'elevation' || key === 'fuel-prices' ? 10 : 3, total: 10, failed: 0, bytes: 1024, ...(key === 'vector-map' ? { reused: 3, downloaded: 0 } : {}) }],
          ),
        ),
      }
    return route.fulfill({ json: route.request().method() === 'POST' ? pack : pack ? [pack] : [] })
  })
  await page.goto('/')
  await page.getByRole('button', { name: 'Offline', exact: true }).click()
  await page.getByRole('button', { name: 'Download region', exact: true }).click()
  const screen = page.getByRole('region', { name: 'Download regions', exact: true })
  await expect(screen.getByRole('heading', { name: 'Downloaded', exact: true })).toBeVisible()
  await expect(screen.getByText('In use').first()).toBeVisible()
  await expect(screen.getByText('Routing downloaded · maps not complete').first()).toBeVisible()
  await screen.getByRole('button', { name: 'Country', exact: true }).click()
  await screen.locator('.region-row-main').filter({ hasText: 'Spain' }).click()
  await expect(screen.getByRole('heading', { name: 'Spain', exact: true })).toBeVisible()
  await screen.locator('.region-row-main').filter({ hasText: 'Aragón' }).click()
  await expect(screen.getByRole('heading', { name: 'Aragón', exact: true })).toBeVisible()
  await expect(screen.locator('.map-coverage')).toContainText('Whole region')
  await expect(screen.locator('.map-coverage')).toContainText('40.000, -2.000 → 43.000, 1.000')
  await screen.getByRole('button', { name: 'Download missing resources' }).click()
  await expect(
    screen.locator('.resource-download').filter({ hasText: 'Vector maps' }),
  ).toContainText('3 / 10')
  const vectors = screen.locator('.resource-download').filter({ hasText: 'Vector maps' })
  await expect(vectors).toContainText('3 cached · 0 downloaded')
  const resources = pack!.resources as Record<string, Record<string, number>>
  resources['vector-map'] = { done: 5, total: 10, failed: 0, bytes: 1024, reused: 3, downloaded: 1, revalidated: 1 }
  await expect(vectors).toContainText('3 cached · 1 downloaded · 1 checked online')
  await expect(vectors).toContainText('added to cache')
  await expect(screen.locator('.resource-download').filter({ hasText: 'Water' })).toContainText(
    'Provider limit',
  )
  await expect(screen.getByText('Batch 2 of 172')).toBeVisible()
  for (const label of ['Elevation', 'Fuel prices']) {
    const resource = screen.locator('.resource-download').filter({ hasText: label })
    await expect(resource).toContainText('Downloaded')
    await expect(resource.getByRole('progressbar')).toHaveCount(0)
  }
  for (const label of [
    'Routing',
    'Vector maps',
    'Elevation',
    'Fuel prices',
    'Fuel stations',
    'Water',
    'Campsites',
  ])
    await expect(screen.getByText(label, { exact: true })).toBeVisible()
  await screen.getByRole('button', { name: 'Back to regions' }).click()
  await expect(screen.getByRole('heading', { name: 'Spain', exact: true })).toBeVisible()
})

test('a country download reads region by region with plain routing progress', async ({ page }) => {
  await setup(page)
  const aragon = { south: 39.8, west: -2.2, north: 42.9, east: 0.8 }
  const cataluna = { south: 40.5, west: 0.1, north: 42.9, east: 3.4 }
  await page.route('**/offline/routing', (route) =>
    route.fulfill({
      json: {
        enabled: true,
        ready: false,
        cached: [],
        job: { id: 'r', regionId: 'spain', state: 'running', phase: 'build', stage: 'partition', elapsedSeconds: 80 },
      },
    }),
  )
  await page.route('**/offline/routing/regions', (route) =>
    route.fulfill({
      json: {
        regions: [
          { id: 'spain', name: 'Spain', parent: 'europe', kind: 'country', installed: false, bbox: { south: 35.9, west: -9.4, north: 43.8, east: 4.4 } },
          { id: 'spain/aragon', name: 'Aragón', parent: 'spain', kind: 'region', installed: false, bbox: aragon },
          { id: 'spain/cataluna', name: 'Cataluña', parent: 'spain', kind: 'region', installed: false, bbox: cataluna },
        ],
      },
    }),
  )
  const mapPack = (id: string, name: string, bbox: typeof aragon, state: string, done: number) => ({
    id, name, state, bbox, done, total: 10,
    resources: { 'vector-map': { done, total: 10, failed: 0, bytes: 0 } },
  })
  await page.route('**/offline/packs', (route) =>
    route.fulfill({ json: [mapPack('a', 'Maps: Aragón', aragon, 'running', 3), mapPack('c', 'Maps: Cataluña', cataluna, 'queued', 0)] }),
  )
  await page.goto('/')
  await page.getByRole('button', { name: 'Offline', exact: true }).click()
  await page.getByRole('button', { name: 'Download region', exact: true }).click()
  const screen = page.getByRole('region', { name: 'Download regions', exact: true })
  await screen.getByRole('button', { name: 'Country', exact: true }).click()
  await screen.locator('.region-row-main').filter({ hasText: 'Spain' }).click()

  // Routing: one country-wide download, current step and plain activity, no guessed bar.
  await expect(screen.getByText('One download for all of Spain', { exact: false })).toBeVisible()
  await expect(screen.getByRole('list', { name: 'Routing steps' }).locator('[aria-current="step"]')).toHaveText('Routing graph')
  await expect(screen.getByText('Partitioning the graph · 1m 20s')).toBeVisible()
  await expect(screen.getByRole('progressbar', { name: 'Current routing step progress' })).toHaveCount(0)

  // Offline data: counted per region, and each region row shows its own progress.
  await expect(screen.locator('.resource-group').filter({ hasText: 'Maps' })).toContainText('0 of 2 regions · 2 in progress')
  await expect(screen.locator('.region-row').filter({ hasText: 'Aragón' })).toContainText('Maps 30%')
  await expect(screen.locator('.region-row').filter({ hasText: 'Cataluña' })).toContainText('Maps queued')
  await expect(screen.locator('.region-row').filter({ hasText: 'Aragón' })).toContainText('Terrain —')
})

test('saved map areas distinguish legacy extents from whole-region coverage', async ({ page }) => {
  await setup(page)
  await page.route('**/offline/routing/regions', route => route.fulfill({ json: { regions: [] } }))
  await page.route('**/offline/packs', route => route.fulfill({ json: [
    { id: 'small', name: 'Map: Cataluña', state: 'complete', bbox: { south: 41.4, west: 2.2, north: 41.6, east: 2.4 }, resources: { 'vector-map': { done: 10, total: 10, failed: 0, bytes: 0 } } },
    { id: 'whole', name: 'Map: Cataluña', state: 'complete', coverageKind: 'region', bbox: { south: 40.2, west: 0.1, north: 42.8, east: 4.1 }, resources: { 'vector-map': { done: 100, total: 100, failed: 0, bytes: 0, reused: 100 } } },
  ] }))
  await page.goto('/')
  await page.getByRole('button', { name: 'Offline', exact: true }).click()
  await page.getByRole('button', { name: 'Download region', exact: true }).click()
  const screen = page.getByRole('region', { name: 'Download regions', exact: true })
  const legacy = screen.getByRole('button').filter({ hasText: 'Saved map extent' })
  await expect(legacy).toContainText('41.400, 2.200 → 41.600, 2.400')
  const whole = screen.getByRole('button').filter({ hasText: 'Whole region' })
  await expect(whole).toContainText('40.200, 0.100 → 42.800, 4.100')
  await legacy.click()
  await expect(screen.locator('.map-coverage')).toContainText('Selected map area')
  await expect(screen.locator('.map-coverage')).not.toContainText('Whole region')
  await screen.getByRole('button', { name: 'Back to regions' }).click()
  await whole.click()
  await expect(screen.locator('.map-coverage')).toContainText('Whole region')
  await expect(screen.locator('.resource-download').filter({ hasText: 'Vector maps' })).toContainText('100 cached · 0 downloaded')
})

test('region browser can select a city boundary from place search', async ({ page }) => {
  await setup(page)
  await page.route('**/offline/routing/regions', (route) =>
    route.fulfill({ json: { regions: [] } }),
  )
  await page.route('**/places/search?*', (route) =>
    route.fulfill({
      json: [
        {
          place_id: 123,
          display_name: 'Zaragoza, Aragón, Spain',
          lat: '41.65',
          lon: '-0.88',
          boundingbox: ['41.5', '41.8', '-1', '-0.7'],
        },
      ],
    }),
  )
  await page.goto('/')
  await page.getByRole('button', { name: 'Offline', exact: true }).click()
  await page.getByRole('button', { name: 'Download region', exact: true }).click()
  await page.getByRole('button', { name: 'City', exact: true }).click()
  await page.getByRole('textbox', { name: 'Search city' }).fill('Zaragoza')
  await page.getByRole('button', { name: 'Find city' }).click()
  await page.getByRole('button', { name: 'Zaragoza, Aragón, Spain' }).click()
  await expect(page.getByRole('heading', { name: 'Zaragoza', exact: true })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Download Zaragoza', exact: true })).toBeVisible()
})

test('phone editor preserves filename, supports undo, and restores its draft', async ({ page }) => {
  const state = await setup(page)
  await page.goto('/')
  await page.getByRole('button', { name: 'Library', exact: true }).click()
  await page.getByRole('button', { name: /Original filename/ }).click()
  await page.getByRole('button', { name: 'Edit track', exact: true }).click()
  await page.getByRole('button', { name: 'Reverse', exact: true }).click()
  await expect(page.getByText('UNSAVED CHANGES')).toBeVisible()
  await page.getByRole('button', { name: 'Undo', exact: true }).click()
  await page.getByRole('button', { name: 'Reverse', exact: true }).click()
  await page.getByRole('button', { name: 'Save edits', exact: true }).click()
  await expect.poll(() => state.writes.length).toBe(1)
  expect(state.writes[0].url).toBe('/gpx/original-filename.gpx')
  expect(state.writes[0].body).toContain('<name>Water</name>')
  await expect
    .poll(() => state.draft())
    .toMatchObject({
      tab: 'library',
      document: { libraryFilename: 'original-filename.gpx', dirty: false },
    })
  await page.reload()
  await expect(page.getByRole('heading', { name: 'Original filename' })).toBeVisible()
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
})

test('planner uses centre controls, riding profiles and explicit permits', async ({ page }) => {
  const state = await setup(page)
  await page.goto('/')
  await page.getByRole('button', { name: 'Plan', exact: true }).click()
  await expect(page.getByRole('region', { name: 'Route points', exact: true })).toHaveCount(0)
  await page.getByRole('button', { name: 'Start route here' }).click()
  await page.getByRole('button', { name: 'Add next point here' }).click()
  await expect.poll(() => state.routes.length).toBeGreaterThan(0)
  expect(state.routes[0]).toMatchObject({ profile: 'mixed', accessPermit: false })
  await expect(page.getByText('Distance', { exact: true })).toHaveCount(0)
  await page.getByRole('button', { name: 'Route details', exact: true }).click()
  await expect(page.getByRole('dialog', { name: 'Route details' })).toBeVisible()
  await expect(page.getByText('Distance', { exact: true })).toBeVisible()
  await page.getByRole('button', { name: 'Close route details' }).click()
  await page.getByRole('button', { name: 'Show route points' }).click()
  await page.getByRole('checkbox', { name: 'Restricted access' }).check()
  await page.getByRole('button', { name: 'Enduro', exact: true }).click()
  await expect
    .poll(() => state.routes[state.routes.length - 1])
    .toMatchObject({ profile: 'enduro', accessPermit: true })
  await page.getByRole('button', { name: 'Save ride', exact: true }).click()
  await page.getByRole('textbox', { name: 'Name your ride' }).fill('Weekend ride')
  await page.getByRole('dialog').getByRole('button', { name: 'Save ride' }).click()
  await expect.poll(() => state.writes.length).toBe(1)
  expect(state.writes[0].url).toBe('/upload')
  expect(state.writes[0].body).not.toContain('<ele>350.00</ele>')
})

test('plans can be kept as named drafts, reopened, renamed and deleted', async ({ page }) => {
  test.slow()
  const state = await setup(page)
  await page.goto('/')
  await page.getByRole('button', { name: 'Plan', exact: true }).click()
  await page.getByRole('button', { name: 'Start route here' }).click()
  await page.getByRole('button', { name: 'Add next point here' }).click()
  await page.getByRole('button', { name: 'Show route points' }).click()
  await page.getByRole('button', { name: 'Enduro', exact: true }).click()
  await page.getByRole('button', { name: 'Save as draft' }).click()
  await page.getByRole('textbox', { name: 'Save as draft' }).fill('Pirineos')
  await page.getByRole('dialog').getByRole('button', { name: 'Save draft' }).click()
  await expect(page.getByRole('button', { name: 'Draft saved', exact: true })).toBeDisabled()
  expect([...state.drafts.values()]).toMatchObject([{ name: 'Pirineos', profile: 'enduro', points: [{}, {}] }])
  expect(state.writes).toHaveLength(0)

  // The draft is updated in place, and survives a restart with its link.
  await page.getByRole('button', { name: 'Trail', exact: true }).click()
  await page.getByRole('button', { name: 'Update draft' }).click()
  await expect(page.getByRole('button', { name: 'Draft saved', exact: true })).toBeVisible()
  expect([...state.drafts.values()]).toMatchObject([{ name: 'Pirineos', profile: 'trail' }])
  await expect.poll(() => (state.draft() as { plan?: { draftId?: string } } | null)?.plan?.draftId).toBe([...state.drafts.keys()][0])
  await page.reload()
  await page.getByRole('button', { name: 'Show route points' }).click()
  await expect(page.getByRole('button', { name: 'Draft saved', exact: true })).toBeVisible()
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)

  await page.getByRole('button', { name: 'New route', exact: true }).click()
  await expect(page.getByRole('dialog')).toContainText('Your draft is kept')
  await page.getByRole('dialog').getByRole('button', { name: 'New route' }).click()
  await expect(page.getByRole('button', { name: 'Remove point 1' })).toHaveCount(0)
  await page.getByRole('button', { name: 'Drafts', exact: true }).click()
  const list = page.getByRole('dialog', { name: 'Drafts' })
  await list.getByRole('button', { name: 'Rename Pirineos' }).click()
  await page.getByRole('textbox', { name: 'Rename draft' }).fill('Pirineos 2')
  await page.getByRole('dialog', { name: 'Rename draft' }).getByRole('button', { name: 'Rename' }).click()
  await list.getByRole('button', { name: /^Pirineos 2/ }).click()
  await expect(list).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'Remove point 2' })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Trail', exact: true })).toHaveClass(/selected/)

  await page.getByRole('button', { name: 'Undo point' }).click()
  await page.getByRole('button', { name: 'Drafts', exact: true }).click()
  await list.getByRole('button', { name: /^Pirineos 2/ }).click()
  await expect(page.getByRole('dialog', { name: 'Replace current route?' })).toBeVisible()
  await page.getByRole('button', { name: 'Cancel' }).click()
  await list.getByRole('button', { name: 'Delete Pirineos 2' }).click()
  await page.getByRole('dialog', { name: 'Delete draft?' }).getByRole('button', { name: 'Delete draft' }).click()
  await expect(list).toContainText('No drafts yet')
  expect(state.drafts.size).toBe(0)
})

test('route details show distance-weighted surfaces including unknown sections', async ({ page }) => {
  await setup(page)
  await page.route('**/routing/broom/route', route => route.fulfill({ json: {
    schemaVersion: 1,
    coordinates: [0, 0.06, 0.07, 0.08, 0.09, 0.1].map(lon => ({ lat: 0, lon })),
    elevations: [null, null, null, null, null, null],
    segments: ['asphalt', 'gravel', 'dirt', 'sand', ''].map((surface, i) => ({
      geometryStart: i, geometryEnd: i + 1, surface,
    })),
    durationSeconds: 600,
  } }))
  await page.goto('/')
  await page.getByRole('button', { name: 'Plan', exact: true }).click()
  await page.getByRole('button', { name: 'Start route here' }).click()
  await page.getByRole('button', { name: 'Add next point here' }).click()
  await page.getByRole('button', { name: 'Route details', exact: true }).click()
  const info = page.getByRole('dialog', { name: 'Route details' })
  for (const [label, percent] of [['Sealed road', '60%'], ['Gravel / compacted', '10%'], ['Dirt track', '10%'], ['Path / rough', '10%'], ['Unknown', '10%']]) {
    await expect(info.getByRole('listitem').filter({ hasText: label })).toContainText(percent)
  }
  await expect(info.getByText('Unknown', { exact: true })).toBeVisible()
  const bounds = await info.boundingBox()
  expect(bounds!.y + bounds!.height).toBeLessThan(page.viewportSize()!.height - 68)
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
})

test('imported track details annotate original geometry and refresh after edits', async ({ page }) => {
  const state = await setup(page)
  const requests: { coordinates: { lat: number; lon: number }[] }[] = []
  await page.route('**/routing/broom/annotate', route => {
    requests.push(route.request().postDataJSON())
    return route.fulfill({ json: { schemaVersion: 1, distanceMeters: 1000, surfaces: [
      { surface: route.request().postDataJSON().coordinates[0].lon === 1 ? 'asphalt' : 'dirt', distanceMeters: 600 },
      { surface: 'gravel', distanceMeters: 100 },
      { surface: '', distanceMeters: 300 },
    ] } })
  })
  await page.goto('/')
  await page.getByRole('button', { name: 'Library', exact: true }).click()
  await page.getByRole('button', { name: /Original filename/ }).click()
  await page.getByRole('button', { name: 'Route details', exact: true }).click()
  const info = page.getByRole('dialog', { name: 'Route details' })
  await expect(info.getByRole('listitem').filter({ hasText: 'Sealed road' })).toContainText('60%')
  await expect(info.getByRole('listitem').filter({ hasText: 'Unknown' })).toContainText('30%')
  expect(requests[0].coordinates).toEqual(Array.from({ length: 10 }, (_, i) => ({ lat: 42 + i / 100, lon: 1 + i / 100 })))
  await expect.poll(() => state.draft()).toMatchObject({ document: { dirty: false } })
  expect(state.writes).toHaveLength(0)
  await page.getByRole('button', { name: 'Close route details' }).click()
  await page.getByRole('button', { name: 'Edit track', exact: true }).click()
  await page.getByRole('button', { name: 'Reverse', exact: true }).click()
  await page.getByRole('button', { name: 'Route details', exact: true }).click()
  await expect(info.getByRole('listitem').filter({ hasText: 'Dirt track' })).toContainText('60%')
  await expect(info.getByRole('listitem').filter({ hasText: 'Sealed road' })).toHaveCount(0)
  expect(requests[requests.length - 1].coordinates).toEqual([...requests[0].coordinates].reverse())
  expect(state.writes).toHaveLength(0)
})

test('surface lookup failure is advisory and can be retried', async ({ page }) => {
  await setup(page)
  let recovered = false
  await page.route('**/routing/broom/annotate', route => {
    if (!recovered) return route.fulfill({ status: 422, json: { detail: 'Split the track to fit the annotation limit' } })
    return route.fulfill({ json: { schemaVersion: 1, distanceMeters: 1000, surfaces: [{ surface: '', distanceMeters: 1000 }] } })
  })
  await page.goto('/')
  await page.getByRole('button', { name: 'Library', exact: true }).click()
  await page.getByRole('button', { name: /Original filename/ }).click()
  await page.getByRole('button', { name: 'Route details', exact: true }).click()
  const info = page.getByRole('dialog', { name: 'Route details' })
  await expect(info.getByRole('status')).toContainText('Split the track')
  await expect(info.getByText('Distance', { exact: true })).toBeVisible()
  recovered = true
  await info.getByRole('button', { name: 'Retry surface lookup' }).click()
  await expect(info.getByRole('listitem').filter({ hasText: 'Unknown' })).toContainText('100%')
})

test('surface lookup ignores an old result after switching routing regions', async ({ page }) => {
  await setup(page)
  let generation = 'old'
  let oldRequests = 0
  let release!: () => void
  const pending = new Promise<void>(resolve => { release = resolve })
  await page.route('**/offline/routing', route => route.fulfill({ json: {
    enabled: true, ready: true, regionId: 'test', generationId: generation, cached: [],
  } }))
  await page.route('**/routing/broom/annotate', async route => {
    const current = generation
    if (current === 'old') { oldRequests++; await pending }
    await route.fulfill({ json: { schemaVersion: 1, distanceMeters: 1000, surfaces: [
      { surface: current === 'old' ? 'asphalt' : 'gravel', distanceMeters: 1000 },
    ] } })
  })
  await page.goto('/')
  await page.getByRole('button', { name: 'Library', exact: true }).click()
  await page.getByRole('button', { name: /Original filename/ }).click()
  await page.getByRole('button', { name: 'Route details', exact: true }).click()
  const info = page.getByRole('dialog', { name: 'Route details' })
  try {
    await expect.poll(() => oldRequests).toBeGreaterThan(0)
    await expect(info.getByRole('status')).toContainText('Looking up')
    generation = 'new'
    await expect(info.getByRole('listitem').filter({ hasText: 'Gravel / compacted' })).toContainText('100%')
  } finally { release() }
  await expect(info.getByRole('listitem').filter({ hasText: 'Sealed road' })).toHaveCount(0)
})

test('track details remain available without a prepared routing region', async ({ page }) => {
  await setup(page)
  await page.route('**/offline/routing', route => route.fulfill({ json: { enabled: true, ready: false, cached: [] } }))
  let requested = false
  await page.route('**/routing/broom/annotate', route => { requested = true; return route.abort() })
  await page.goto('/')
  await page.getByRole('button', { name: 'Library', exact: true }).click()
  await page.getByRole('button', { name: /Original filename/ }).click()
  await page.getByRole('button', { name: 'Route details', exact: true }).click()
  const info = page.getByRole('dialog', { name: 'Route details' })
  await expect(info.getByText('Open or download a routing region', { exact: false })).toBeVisible()
  await expect(info.getByText('Distance', { exact: true })).toBeVisible()
  expect(requested).toBe(false)
})

test('Plan pins its profiles and actions while points scroll, and supports pulling up', async ({
  page,
}) => {
  await setup(page)
  await page.goto('/')
  await page.getByRole('button', { name: 'Plan', exact: true }).click()
  await page.getByRole('button', { name: 'Start route here' }).click()
  for (let i = 0; i < 11; i++)
    await page.getByRole('button', { name: 'Add next point here' }).click()
  const handle = page.getByRole('button', { name: 'Show route points' })
  const box = await handle.boundingBox()
  await page.mouse.move(box!.x + box!.width / 2, box!.y + box!.height / 2)
  await page.mouse.down()
  await page.mouse.move(box!.x + box!.width / 2, box!.y - 80, { steps: 8 })
  await page.mouse.up()
  const profiles = page.locator('.profile-selector')
  await expect(profiles).toBeVisible()
  const before = await profiles.boundingBox()
  const save = page.getByRole('button', { name: 'Save ride', exact: true })
  const saveBefore = await save.boundingBox()
  await page.locator('.route-controls-list').evaluate((element) => {
    element.scrollTop = element.scrollHeight
  })
  await expect(page.getByRole('button', { name: 'Remove point 12' })).toBeVisible()
  expect((await profiles.boundingBox())!.y).toBeCloseTo(before!.y, 0)
  expect((await save.boundingBox())!.y).toBeCloseTo(saveBefore!.y, 0)
  await page.getByRole('button', { name: 'Hide route points' }).click()
  await expect(page.getByRole('region', { name: 'Route points', exact: true })).toHaveCount(0)
  await expect(handle).toBeVisible()
})

test('local import remains create-only and offline mode is accessible', async ({ page }) => {
  const state = await setup(page)
  await page.goto('/')
  await page.getByLabel('Open GPX file').setInputFiles({
    name: 'local.gpx',
    mimeType: 'application/gpx+xml',
    buffer: Buffer.from(fixture),
  })
  await page.getByRole('button', { name: 'Save to library' }).click()
  await page.getByRole('textbox', { name: 'Save track' }).fill('Local adventure')
  await page.getByRole('dialog').getByRole('button', { name: 'Save track' }).click()
  await expect.poll(() => state.writes.length).toBe(1)
  expect(state.writes[0].url).toBe('/upload')
  await page.getByRole('button', { name: 'Offline', exact: true }).click()
  await page.getByRole('button', { name: 'Online', exact: true }).click()
  await expect(page.locator('.connection-pill')).toHaveText('Offline')
})

test('the launch splash gives way to an interactive app and leaves the page', async ({ page }) => {
  await setup(page)
  await page.goto('/')
  await expect(page.locator('#splash')).toHaveCount(0, { timeout: 10_000 })
  await page.getByRole('button', { name: 'Plan', exact: true }).click()
  await expect(page.getByRole('button', { name: 'Start route here' })).toBeVisible()
})

test('a track outside the routing data is never reported as legally open', async ({ page }) => {
  await setup(page)
  await page.route('**/routing/broom/annotate', route => route.fulfill({ json: {
    schemaVersion: 1, distanceMeters: 1000, surfaces: [{ surface: '', distanceMeters: 1000 }],
    spans: [{ start: { index: 0, fraction: 0 }, end: { index: 9, fraction: 0 }, distanceMeters: 1000, matched: false }],
  } }))
  await page.goto('/')
  await page.getByRole('button', { name: 'Library', exact: true }).click()
  await page.getByRole('button', { name: /Original filename/ }).click()
  await page.getByRole('button', { name: 'Route details', exact: true }).click()
  const info = page.getByRole('dialog', { name: 'Route details' })
  await expect(info.getByText('No road data for this track')).toBeVisible()
  await expect(info.getByText('Outside the routing data')).toBeVisible()
  await expect(info.getByText('Every way is tagged open.')).toHaveCount(0)
})

test('the appearance setting is saved with the draft, not in browser storage', async ({ page }) => {
  const state = await setup(page)
  await page.goto('/')
  await page.getByRole('button', { name: 'Map layers' }).click()
  await page.getByRole('group', { name: 'Appearance' }).getByRole('button', { name: 'Dark' }).click()
  await expect(page.locator('html')).toHaveClass(/theme-dark/)
  await expect.poll(() => state.draft()).toMatchObject({ settings: { theme: 'dark' } })
  expect(await page.evaluate(() => Object.keys(localStorage))).not.toContain('gpx-theme')
  await page.evaluate(() => localStorage.clear())
  await page.reload()
  await expect(page.locator('html')).toHaveClass(/theme-dark/)
})

test('landscape uses the whole width and docks the track sheet beside the map', async ({ page }) => {
  await setup(page)
  await page.setViewportSize({ width: 860, height: 390 })
  await page.goto('/')
  const app = await page.locator('.mobile-app').boundingBox()
  expect(app!.width).toBe(860)
  await page.getByRole('button', { name: 'Library', exact: true }).click()
  await page.getByRole('button', { name: /Original filename/ }).click()
  const sheet = await page.locator('.bottom-sheet').boundingBox()
  expect(sheet!.x).toBeLessThan(10)
  expect(sheet!.width).toBeLessThan(860 * 0.5)
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
})
