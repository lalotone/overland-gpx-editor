import { expect, test } from '@playwright/test'
import type { Page } from '@playwright/test'

interface Plan { name: string; points: unknown[]; places: unknown[]; profile: string; permit: boolean; distanceKm?: number }

async function setup(page: Page, options: { backend?: boolean; routeKm?: () => number } = {}) {
  const drafts = new Map<string, Plan>()
  const saved: { path: string; body: string }[] = []
  await page.route(url => url.hostname !== '127.0.0.1', route => route.abort())
  await page.route(url => /^\/(config|files|gpx|drafts|upload|offline|routing|elevation|fuel|places|pois|mcp|auth)(\/|$)/.test(url.pathname), async route => {
    const request = route.request()
    const path = new URL(request.url()).pathname
    if (options.backend === false) return route.abort()
    if (path === '/config') return route.fulfill({ json: { services: { broomRoute: '/routing/broom/route' }, offline: { enabled: true, mode: 'auto', routing: '/offline/routing' } } })
    if (path === '/offline/routing') return route.fulfill({ json: { enabled: true, ready: true, regionId: 'test', name: 'Test', generationId: '1', cached: [], cacheBytes: 0 } })
    if (path === '/files') return route.fulfill({ json: { files: [] } })
    if (path === '/drafts') return route.fulfill({ json: { drafts: [...drafts].map(([id, plan]) => ({ id, updatedAt: '2026-05-01T10:00:00Z', plan })) } })
    if (path.startsWith('/drafts/')) {
      const id = path.split('/').pop()!
      if (request.method() === 'PUT') drafts.set(id, request.postDataJSON() as Plan)
      else drafts.delete(id)
      return route.fulfill({ status: 204 })
    }
    if (path === '/routing/broom/route') {
      const km = options.routeKm?.() ?? 10
      return route.fulfill({ json: {
        schemaVersion: 1,
        coordinates: [{ lat: 41.6, lon: -0.9 }, { lat: 41.6 + km / 111.195, lon: -0.9 }],
        elevations: [null, null], segments: [], durationSeconds: 600,
      } })
    }
    if (path.startsWith('/gpx/') && request.method() === 'POST') {
      saved.push({ path, body: request.postData() ?? '' })
      return route.fulfill({ json: { ok: true } })
    }
    return route.fulfill({ status: 404, json: { detail: 'not in this test' } })
  })
  return { drafts, saved, named: () => [...drafts].filter(([id]) => id !== 'current').map(([, plan]) => plan) }
}

async function placePoints(page: Page) {
  const map = (await page.locator('.map-container').boundingBox())!
  for (const x of [0.4, 0.6]) {
    await page.mouse.click(map.x + map.width * x, map.y + map.height * 0.5)
    await page.waitForTimeout(350)
  }
  await expect(page.locator('.route-stat-value').first()).toContainText('km')
}

test.beforeEach(() => test.slow())

test('Save asks for the name in a dialog and only then saves', async ({ page }) => {
  const state = await setup(page)
  await page.goto('/')
  await page.getByRole('button', { name: 'Plan a route' }).click()
  const save = page.getByRole('button', { name: 'Save', exact: true })
  await expect(save).toBeDisabled()
  await expect(page.getByPlaceholder('Track name')).toHaveCount(0)
  await placePoints(page)
  await save.click()
  const dialog = page.getByRole('dialog', { name: 'Save track' })
  await expect(dialog.getByLabel('Track name')).toBeFocused()
  await expect(dialog.getByRole('button', { name: 'Save', exact: true })).toBeDisabled()
  await page.keyboard.press('Escape')
  await expect(dialog).toHaveCount(0)
  expect(state.saved).toHaveLength(0)
  await save.click()
  await dialog.getByLabel('Track name').fill('Monegros Loop')
  await dialog.getByRole('button', { name: 'Save', exact: true }).click()
  await expect(dialog).toHaveCount(0)
  expect(state.saved.map(s => s.path)).toEqual(['/gpx/monegros-loop.gpx'])
  expect(state.saved[0].body).toContain('<name>Monegros Loop</name>')
  // The finished plan is not offered again.
  await expect(page.getByRole('button', { name: 'Plan a route' })).toBeVisible()
  await expect.poll(() => state.drafts.size).toBe(0)
})

test('named drafts are saved, updated, reopened, renamed and deleted', async ({ page }) => {
  let km = 10
  const state = await setup(page, { routeKm: () => km })
  page.on('dialog', dialog => void dialog.accept())
  await page.goto('/')
  await page.getByRole('button', { name: 'Plan a route' }).click()
  await placePoints(page)
  await expect(page.locator('.route-stat-value').first()).toHaveText('10.00 km')
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= screen.width)).toBe(true)
  await page.getByRole('button', { name: 'Save as draft' }).click()
  const dialog = page.getByRole('dialog', { name: 'Save as draft' })
  await dialog.getByLabel('Draft name').fill('Teruel')
  await dialog.getByRole('button', { name: 'Save draft' }).click()
  await expect(page.getByRole('button', { name: 'Draft saved', exact: true })).toBeDisabled()
  expect(state.named()).toMatchObject([{ name: 'Teruel', profile: 'mixed', points: [{}, {}] }])
  expect(state.named()[0].distanceKm).toBeCloseTo(10, 1)

  const rerouted = page.waitForResponse('**/routing/broom/route')
  await page.getByRole('button', { name: 'Trail', exact: true }).click()
  await rerouted
  await expect(page.locator('.route-stat-value').first()).toHaveText('10.00 km')
  await page.getByRole('button', { name: 'Update draft' }).click()
  await expect(page.getByRole('button', { name: 'Draft saved', exact: true })).toBeVisible()
  expect(state.named()).toMatchObject([{ name: 'Teruel', profile: 'trail' }])

  await page.getByRole('button', { name: 'Close', exact: true }).click()
  km = 14
  await page.getByRole('button', { name: /^Drafts/ }).click()
  const list = page.getByRole('dialog', { name: 'Drafts' })
  await list.getByRole('button', { name: 'Rename Teruel' }).click()
  await page.getByRole('dialog', { name: 'Rename draft' }).getByLabel('Draft name').fill('Albarracín')
  await page.getByRole('dialog', { name: 'Rename draft' }).getByRole('button', { name: 'Rename' }).click()
  await list.getByRole('button', { name: /^Albarracín/ }).click()
  await expect(page.getByRole('button', { name: 'Trail', exact: true })).toHaveClass(/active/)
  await expect(page.getByText('This route is now 14.0 km. It was 10.0 km when you saved the draft.')).toBeVisible()

  await page.getByRole('button', { name: /^Drafts/ }).click()
  await list.getByRole('button', { name: 'Delete Albarracín' }).click()
  await expect(list).toContainText('No drafts yet')
  expect(state.named()).toHaveLength(0)
})

for (const backend of [true, false]) {
  test(`an unsaved plan survives a reload ${backend ? 'in the account' : 'in the browser without a backend'}`, async ({ page }) => {
    const state = await setup(page, { backend })
    const local = () => page.evaluate(() => localStorage.getItem('gpx-unsaved-plan'))
    await page.goto('/')
    await page.getByRole('button', { name: 'Plan a route' }).click()
    const map = (await page.locator('.map-container').boundingBox())!
    await page.mouse.click(map.x + map.width * 0.4, map.y + map.height * 0.5)
    if (backend) {
      await expect.poll(() => state.drafts.get('current')?.points.length).toBe(1)
      expect(await local()).toBeNull()
    } else {
      await expect.poll(local).toContain('"points":[{')
      await expect(page.getByRole('button', { name: 'Save as draft' })).toHaveCount(0)
    }
    await page.reload()
    await page.getByRole('button', { name: 'Continue planning' }).click()
    await expect(page.getByRole('button', { name: 'Clear', exact: true })).toBeEnabled()
    await page.getByRole('button', { name: 'Discard', exact: true }).click()
    await expect(page.getByRole('button', { name: 'Plan a route' })).toBeVisible()
    if (backend) await expect.poll(() => state.drafts.size).toBe(0)
    else await expect.poll(local).toBeNull()
  })
}
