import { expect, test } from '@playwright/test'

const KM = 1 / 111.195
const gpx = (name: string, from: number, parts = 1) => `<?xml version="1.0"?><gpx version="1.1">${Array.from({ length: parts }, (_, part) =>
  `<trk><name>${name} ${part + 1}</name><trkseg>${Array.from({ length: 11 }, (_, i) =>
    `<trkpt lat="${42 + (from + part * 2 + i / 10) * KM}" lon="1"><ele>${500 + i}</ele></trkpt>`).join('')}</trkseg></trk>`).join('')}</gpx>`

test('joins a track from the same file and one from the library, with undo', async ({ page }) => {
  test.slow() // four map redraws, rendered in software
  await page.route(url => ['/config', '/files', '/upload'].includes(url.pathname) || /^\/(gpx|offline|routing|elevation)\//.test(url.pathname), route => {
    const path = new URL(route.request().url()).pathname
    if (path === '/files') return route.fulfill({ json: { files: ['trip.gpx', 'extra.gpx'] } })
    if (path === '/gpx/trip.gpx') return route.fulfill({ contentType: 'application/gpx+xml', body: gpx('Trip', 0, 2) })
    if (path === '/gpx/extra.gpx') return route.fulfill({ contentType: 'application/gpx+xml', body: gpx('Extra', 6) })
    return route.fulfill({ status: 404, json: { detail: 'not in this test' } })
  })
  await page.route(url => url.hostname !== '127.0.0.1', route => route.abort())
  await page.goto('/')
  await page.getByText('Trip', { exact: true }).first().click()
  await page.getByRole('button', { name: 'Tools', exact: true }).click()
  const source = page.getByLabel('Track to add at the end')
  const join = page.getByRole('button', { name: 'Join', exact: true })
  await expect(join).toBeDisabled()

  await source.selectOption({ label: 'Trip 2' })
  await join.click()
  await expect(page.getByText('A 1.0 km gap is now a straight line.')).toBeVisible()
  await expect(page.getByTitle('Select track')).toHaveCount(0)

  await source.selectOption({ value: 'file:extra.gpx' })
  await join.click()
  await expect(page.getByText('A 3.0 km gap is now a straight line.')).toBeVisible()
  await page.getByRole('button', { name: /^Undo/ }).click()
  await page.getByRole('button', { name: /^Undo/ }).click()
  await expect(page.getByTitle('Select track')).toBeVisible()
})
