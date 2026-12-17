/*
 * Verification harness for the pure logic — parsing, elevation maths and
 * editing — run against whatever GPX files you keep in ./gpx.
 *
 *   npm run verify
 */

import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { JSDOM } from 'jsdom'
// Type-only, so it is erased before the parser needs a DOM.
import type { Track } from '../src/lib/types'

// The parser targets the browser DOM; give it one.
const dom = new JSDOM()
globalThis.DOMParser = dom.window.DOMParser

const { parseGPX, buildGPX, toGpxFilename, fromGpxFilename } = await import('../src/lib/gpx')
const {
  calculateDistance,
  calculateElevationStats,
  cumulativeDistanceKm,
  smoothElevations,
  calculateTimeStats,
  slopePercent,
  longestGapKm,
} = await import('../src/lib/geo')
const { describeJoin, joinTracks, simplifyToMaxPoints, splitTrack, trimTrack, reverseTrack, splitIntoStages, withElevations } = await import('../src/lib/edit')
const { classifySurface, summarizeSurface } = await import('../src/lib/surface')
const { annotateTrack, annotateTrackSurface, segmentSurfaces } = await import('../src/lib/trackSurface')
const { accessReport, classifyAccess, locateSegmentRoads } = await import('../src/lib/access')
const { summarizeRoughness } = await import('../src/lib/roughness')
const { decodePlanDraft, describeRouteChange, draftNameTaken, samePlan } = await import('../src/lib/drafts')
const {
  advanceFollow, followRoute, initialFollow, matchRoute, nextStop, rideSegments, rideTotals, routeAhead,
} = await import('../src/lib/ride')
const { fuelStopsAlong, normalizeFuelRange, planFuelRange } = await import('../src/lib/fuelRange')
const { AroundAreaCache, aroundSearchArea, classifyAround, aroundFacts, routeOffsets, searchAround } = await import('../src/lib/around')
const { boundingBoxSpanKm, boundsAround, MAX_SEARCH_SPAN_KM } = await import('../src/lib/poi')
const {
  parseFuelStations,
  intersectsSpain,
  priceBands,
  fuelBandColors,
  availableFuels,
  FUEL_PRICE_BANDS,
  FUEL_NO_PRICE_COLOR,
  FUEL_PRICE_ENDPOINT,
} = await import('../src/lib/fuel')
const { createRateLimitedFetch } = await import('../src/lib/rateLimit')
const { resolveMapStyleResources } = await import('../src/lib/mapStyle')
const { NOMINATIM_REQUEST_INTERVAL_MS, searchPlaces } = await import('../src/lib/geocoding')
const { calculateRoute } = await import('../src/lib/routing')
const {
  getBaseLayerFrom,
  getThumbnailLayer,
  runtimeHillshadeLayer,
  runtimeTerrainLayers,
  SERVICE_ATTRIBUTIONS,
} = await import('../src/lib/terrain')
const {
  elevationPointCacheKey,
  fetchElevationProfile,
  fetchGroundElevation,
} = await import('../src/lib/elevation')
const { clearedRouteDerivedState, routeSequenceIsCurrent } = await import('../src/lib/planner')
const { parseMcpCommand } = await import('../src/lib/mcp')
const {
  WAYPOINT_MARKERS,
  waypointMarkerDefinition,
  waypointMarkerIdFromSymbol,
} = await import('../src/lib/waypointMarkers')
const {
  bootstrapRuntimeConfig,
  decodePacks,
  decodePackEstimate,
  decodeOfflineStatus,
  decodeRuntimeConfig,
  fetchRuntimeService,
  formatBytes,
  formatCacheContext,
  loadRuntimeConfig,
  normalizePackBounds,
  OfflineCacheMissError,
  parseCacheMetadata,
  resolveApiUrl,
  responseError,
  selectRuntimeTransport,
  setRuntimeOfflineMode,
} = await import('../src/lib/offline')
const {
  areaForRegion,
  areaDownloadState,
  mapsComplete,
  splitArea,
  routingJobView,
  groupStatus,
  partsProgress,
  packGroups,
  gridLabel,
  gridParts,
  tileCount,
  startRegionDownload,
  coversBounds,
  decodeRoutingRegions,
  packAreaName,
  packFailure,
  packWasStopped,
  regionIdName,
  routingDiagnosticsText,
  packIsActive,
  regionalPackRequest,
  routingJobActive,
  savedMapAreas,
} = await import('../src/lib/offlineRegions')

let failures = 0
let checks = 0
let skipped = 0

function check(label: string, condition: boolean, detail = '') {
  checks++
  if (!condition) {
    failures++
    console.log(`  FAIL  ${label}${detail ? ` — ${detail}` : ''}`)
  }
}

/*
 * The library is whatever GPX files you keep in ./gpx — it is gitignored, so
 * a fresh clone has none and the file-backed checks skip themselves rather
 * than failing. Fixtures are chosen by shape (longest track, one carrying
 * waypoints) rather than by filename: the harness must not depend on one
 * person's rides, and those filenames are nobody else's business.
 */
const GPX_DIR = join(process.cwd(), 'gpx')
const files = existsSync(GPX_DIR)
  ? readdirSync(GPX_DIR).filter(f => f.toLowerCase().endsWith('.gpx')).sort()
  : []

interface LibraryEntry {
  file: string
  track: Track
}
const library: LibraryEntry[] = []

/** Longest track matching `predicate`, or null when the library has none. */
function fixture(what: string, predicate: (t: Track) => boolean = () => true): LibraryEntry | null {
  const found = library
    .filter(entry => predicate(entry.track))
    .sort((a, b) => b.track.coordinates.length - a.track.coordinates.length)[0]
  if (!found) {
    skipped++
    console.log(`  SKIP  ${what} — no suitable file in ./gpx`)
    return null
  }
  return found
}

console.log(`\nParsing ${files.length} GPX files\n${'='.repeat(78)}`)

for (const file of files) {
  const content = readFileSync(join(GPX_DIR, file), 'utf-8')
  let tracks
  try {
    tracks = parseGPX(content)
  } catch (err) {
    failures++
    console.log(`  FAIL  ${file} threw: ${(err as Error).message}`)
    continue
  }

  check(`${file} yields at least one track`, tracks.length > 0)
  if (tracks.length === 0) continue

  const track = tracks[0]
  library.push({ file, track })
  const cum = cumulativeDistanceKm(track.coordinates)
  const smoothed = smoothElevations(track.elevations, cum)
  const rawStats = calculateElevationStats(track.elevations, 0)
  const stats = calculateElevationStats(smoothed)
  const time = calculateTimeStats(track.coordinates)

  check(`${file} has coordinates`, track.coordinates.length > 1)
  check(
    `${file} elevations array matches coordinates`,
    track.elevations.length === track.coordinates.length,
  )
  check(`${file} distance is finite`, Number.isFinite(calculateDistance(track.coordinates)))
  check(`${file} gain is finite`, Number.isFinite(stats.gain))

  const withEle = track.elevations.filter(e => e !== null).length
  console.log(
    `  ${file.padEnd(40)} ${String(track.coordinates.length).padStart(6)} pts  ` +
      `${calculateDistance(track.coordinates).toFixed(1).padStart(7)} km  ` +
      `ele ${withEle}/${track.coordinates.length}  ` +
      `wpt ${track.waypoints.length}  ` +
      `gain raw ${rawStats.gain.toFixed(0).padStart(5)}m → filtered ${stats.gain.toFixed(0).padStart(5)}m` +
      (time ? `  moving ${(time.movingSeconds / 3600).toFixed(1)}h @ ${time.movingSpeedKmh.toFixed(0)}km/h` : ''),
  )
}

console.log(`\nRound-trip and edit checks\n${'='.repeat(78)}`)

// Round-trip: everything we parse must survive being written back out. Needs
// a recording, so timestamps and elevation are exercised too.
{
  const entry = fixture('round-trip', t => t.coordinates.some(c => c.time))
  if (entry) {
  const original = entry.track
  const rewritten = buildGPX({
    name: original.name,
    coordinates: original.coordinates,
    waypoints: original.waypoints,
    time: original.time,
  })
  const [reparsed] = parseGPX(rewritten)

  check('round-trip keeps point count', reparsed.coordinates.length === original.coordinates.length,
    `${reparsed.coordinates.length} vs ${original.coordinates.length}`)
  check('round-trip keeps timestamps',
    reparsed.coordinates.filter(c => c.time).length === original.coordinates.filter(c => c.time).length)
  check('round-trip keeps elevation',
    reparsed.elevations.filter(e => e !== null).length === original.elevations.filter(e => e !== null).length)
  check('round-trip keeps the name', reparsed.name === original.name)
  check('output declares the GPX namespace', rewritten.includes('xmlns="http://www.topografix.com/GPX/1/1"'))
  console.log(`  round-trip of ${original.coordinates.length} points, ${original.waypoints.length} waypoints: ok`)
  }
}

// XML escaping — an ampersand in a name used to produce an invalid file.
{
  const gpx = buildGPX({
    name: 'Ruta & "Guara" <test>',
    coordinates: [{ lat: 42.1, lon: -0.4, elevation: 500 }, { lat: 42.2, lon: -0.5, elevation: 600 }],
  })
  const [parsed] = parseGPX(gpx)
  check('special characters survive escaping', parsed.name === 'Ruta & "Guara" <test>', parsed.name)
  console.log(`  escaped name round-trips as: ${parsed.name}`)
}

// Waypoints must survive — they used to be dropped entirely.
{
  const entry = fixture('waypoint round-trip', t => t.waypoints.length > 0)
  if (entry) {
    const { track } = entry
    const rewritten = buildGPX({ name: track.name, coordinates: track.coordinates, waypoints: track.waypoints })
    const [reparsed] = parseGPX(rewritten)
    check('waypoints survive export', reparsed.waypoints.length === track.waypoints.length,
      `${reparsed.waypoints.length} of ${track.waypoints.length}`)
    check('waypoint names survive export',
      reparsed.waypoints.every((w, i) => w.name === track.waypoints[i].name))
    console.log(`  ${track.waypoints.length} waypoints round-tripped`)
  }
}

// Places of interest sit away from the line — a monument near the route, not
// a point on it. They must survive a save with their names, and must not be
// mistaken for track points on the way back in.
{
  const gpx = buildGPX({
    name: 'Ride with places',
    coordinates: [
      { lat: 42.0, lon: -0.5, elevation: 400 },
      { lat: 42.1, lon: -0.6, elevation: 500 },
    ],
    waypoints: [
      { lat: 42.4, lon: -0.9, name: 'Ermita de San Juan' },
      { lat: 41.7, lon: -0.2, name: 'Mirador', desc: 'Worth the detour' },
    ],
  })
  const [reparsed] = parseGPX(gpx)

  check('places of interest survive a save', reparsed.waypoints.length === 2,
    `${reparsed.waypoints.length}`)
  check('their names survive', reparsed.waypoints[0]?.name === 'Ermita de San Juan',
    reparsed.waypoints[0]?.name)
  check('a place description survives', reparsed.waypoints[1]?.desc === 'Worth the detour')
  // The whole point: they are off the line, so the route must be unchanged.
  check('places are not folded into the track', reparsed.coordinates.length === 2,
    `${reparsed.coordinates.length} track points`)
  check('places keep their own position',
    reparsed.waypoints[0].lat === 42.4 && reparsed.waypoints[0].lon === -0.9)
  console.log(`  off-route places: ${reparsed.waypoints.map(w => w.name).join(', ')} — track still ${reparsed.coordinates.length} points`)
}

// A <rte>-only file (planner exports) must load.
{
  const routeOnly = `<?xml version="1.0"?>
<gpx version="1.1" creator="test" xmlns="http://www.topografix.com/GPX/1/1">
  <rte><name>Planned</name>
    <rtept lat="42.0" lon="-0.5"><ele>400</ele></rtept>
    <rtept lat="42.1" lon="-0.6"><ele>500</ele></rtept>
  </rte>
</gpx>`
  const tracks = parseGPX(routeOnly)
  check('<rte>-only file loads', tracks.length === 1 && tracks[0].coordinates.length === 2)
  console.log(`  <rte>-only file: ${tracks.length} track, ${tracks[0]?.coordinates.length} points`)
}

// Attribute order, quoting and self-closing tags vary between exporters.
{
  const awkward = `<?xml version="1.0"?>
<gpx version="1.1" xmlns="http://www.topografix.com/GPX/1/1">
  <trk><trkseg>
    <trkpt lon='-0.5' lat='42.0'><ele>400</ele></trkpt>
    <trkpt   lat="42.1"    lon="-0.6" />
    <trkpt lat="42.2" lon="-0.7"><ele>600</ele></trkpt>
  </trkseg></trk>
</gpx>`
  const [track] = parseGPX(awkward)
  check('lon-before-lat, single quotes and self-closing trkpt all parse',
    track?.coordinates.length === 3, `got ${track?.coordinates.length}`)
  check('missing <ele> becomes null, not a dropped point', track?.elevations[1] === null)
  console.log(`  awkward-formatting file: ${track?.coordinates.length} points parsed`)
}

// Editing operations. The fixture is size-bounded on purpose: simplifying a
// 15k-point track to a 500-point budget is a 30:1 reduction, which drifts well
// past 2% for reasons that are geometry, not a bug. A day-sized recording is
// what the 2% claim is about.
{
  const entry = fixture('editing operations',
    t => t.coordinates.length > 500 && t.coordinates.length <= 6000)
  if (entry) {
  const { track } = entry
  const before = track.coordinates.length

  const trimmed = trimTrack(track, 100, 200)
  check('trim keeps the requested span', trimmed.coordinates.length === 101, `${trimmed.coordinates.length}`)

  const reversed = reverseTrack(track)
  check('reverse preserves length', reversed.coordinates.length === before)
  check('reverse swaps the endpoints',
    reversed.coordinates[0].lat === track.coordinates[before - 1].lat)
  check('reverse preserves distance',
    Math.abs(calculateDistance(reversed.coordinates) - calculateDistance(track.coordinates)) < 1e-6)

  const simplified = simplifyToMaxPoints(track, 500)
  check('simplify respects the point budget', simplified.coordinates.length <= 500,
    `${simplified.coordinates.length}`)
  const distanceDrift = Math.abs(
    calculateDistance(simplified.coordinates) - calculateDistance(track.coordinates),
  )
  check('simplify preserves distance within 2%',
    distanceDrift / calculateDistance(track.coordinates) < 0.02,
    `drift ${distanceDrift.toFixed(2)} km`)

  const stages = splitIntoStages(track, 40)
  const stageTotal = stages.reduce((sum, s) => sum + calculateDistance(s.coordinates), 0)
  check('stages cover the whole track',
    Math.abs(stageTotal - calculateDistance(track.coordinates)) < 0.5,
    `${stageTotal.toFixed(2)} vs ${calculateDistance(track.coordinates).toFixed(2)}`)

  console.log(
    `  ${before} pts → simplified ${simplified.coordinates.length} pts ` +
      `(distance drift ${distanceDrift.toFixed(3)} km), ${stages.length} stages of ~40 km`,
  )
  }
}

// Noise floor behaviour.
{
  // A dead-flat track with ±1 m of jitter must report no gain at all.
  const jittery = Array.from({ length: 400 }, (_, i) => (i % 2 === 0 ? 500 : 501))
  check('jitter under the noise floor contributes no gain',
    calculateElevationStats(jittery).gain === 0,
    `${calculateElevationStats(jittery).gain}`)
  check('the same jitter inflates an unfiltered sum',
    calculateElevationStats(jittery, 0).gain > 190)

  // A genuine steady climb must be counted in full despite the floor.
  const climb = Array.from({ length: 101 }, (_, i) => 500 + i)
  check('a real 100 m climb is fully counted',
    Math.abs(calculateElevationStats(climb).gain - 100) < 1e-6,
    `${calculateElevationStats(climb).gain}`)

  console.log(
    `  flat-with-jitter: unfiltered ${calculateElevationStats(jittery, 0).gain.toFixed(0)}m → ` +
      `filtered ${calculateElevationStats(jittery).gain.toFixed(0)}m; ` +
      `steady 100m climb → ${calculateElevationStats(climb).gain.toFixed(0)}m`,
  )
}

/* -- Slope and fuel gap ---------------------------------------------- */
{
  check('slope over a real run', Math.abs(slopePercent(50, 500) - 10) < 1e-9)
  check('slope is signed', slopePercent(-50, 500) === -10)
  // The denominator guard is the whole point: a zero-length run between two
  // coincident points must not produce Infinity or NaN on the profile.
  check('a zero-length run yields 0, not Infinity', slopePercent(5, 0) === 0)
  check('a non-finite run yields 0', slopePercent(5, NaN) === 0)

  // Stations at 0, 30 and 100 km along a 150 km line: the longest dry stretch
  // is the 50 km between the last one and the end.
  const line = Array.from({ length: 151 }, (_, i) => ({ lat: 42, lon: -1 + i * 0.012 }))
  const cum = cumulativeDistanceKm(line)
  const stations = [0, 30, 100].map(km => {
    const idx = cum.findIndex(c => c >= km)
    return { lat: line[idx].lat, lon: line[idx].lon }
  })
  // The dry stretch is the 70 km between the 30 and 100 km stations, less the
  // 2 km corridor either side that still counts as reachable.
  const { gapKm, atKm } = longestGapKm(line, cum, stations)
  check('longest fuel gap found', Math.abs(gapKm - 66) < 3, `${gapKm.toFixed(1)} km`)
  check('the gap is reported where it starts', Math.abs(atKm - 32) < 3, `${atKm.toFixed(1)} km`)
  check('no stations means one gap the length of the route',
    Math.abs(longestGapKm(line, cum, []).gapKm - cum[cum.length - 1]) < 1e-9)

  console.log(`  fuel gap: stations at 0/30/100 km of ${cum[cum.length - 1].toFixed(0)} km ` +
    `→ longest dry stretch ${gapKm.toFixed(1)} km from km ${atKm.toFixed(0)}`)
}

check('filename slug strips accents and spaces',
  toGpxFilename('Mañaneo por Guara ') === 'mananeo-por-guara.gpx',
  toGpxFilename('Mañaneo por Guara '))

/* -- Library titles -------------------------------------------------- */

{
  // The library titles cards off the filename, so this is what the user reads.
  const titles: [string, string][] = [
    ['north-loop-via-town.gpx', 'North loop via town'],
    ['summer_gravel_route.gpx', 'Summer gravel route'],
    ['Ridge-Traverse.GPX', 'Ridge Traverse'],
    // Hyphens between digits are dates and times, not slug separators.
    ['2020-01-01_09-30_Wed.gpx', '2020-01-01 09-30 Wed'],
    ['track1.gpx', 'Track1'],
  ]
  for (const [file, want] of titles) {
    check(`title of ${file}`, fromGpxFilename(file) === want, fromGpxFilename(file))
  }

  // Distinct files must stay distinct on screen — the whole point of titling
  // off the filename rather than a <name> four files share.
  const shared = ['export1.gpx', 'export2.gpx', 'export3.gpx', 'export4.gpx']
  check('files sharing a GPX <name> still get distinct titles',
    new Set(shared.map(fromGpxFilename)).size === shared.length)
}

/* -- POI search area ------------------------------------------------ */

{
  // The viewport guard is the thing standing between a zoomed-out map and a
  // country-sized Overpass query that returns a capped, misleading answer.
  const zaragozaView = { south: 41.58, west: -0.98, north: 41.72, east: -0.78 }
  const city = boundingBoxSpanKm(zaragozaView)
  check('a city-sized view is a searchable size',
    Math.max(city.widthKm, city.heightKm) < MAX_SEARCH_SPAN_KM,
    `${city.widthKm.toFixed(0)}x${city.heightKm.toFixed(0)} km`)

  const aragonView = { south: 39.8, west: -2.1, north: 42.9, east: 0.8 }
  const region = boundingBoxSpanKm(aragonView)
  check('a region-sized view is refused',
    Math.max(region.widthKm, region.heightKm) > MAX_SEARCH_SPAN_KM,
    `${region.widthKm.toFixed(0)}x${region.heightKm.toFixed(0)} km`)

  // Longitude degrees shrink towards the poles; ignoring that would let a
  // northern view through at well over the limit.
  const equator = boundingBoxSpanKm({ south: -0.5, west: 0, north: 0.5, east: 1 })
  const arctic = boundingBoxSpanKm({ south: 69.5, west: 0, north: 70.5, east: 1 })
  check('east-west span narrows with latitude', arctic.widthKm < equator.widthKm * 0.4,
    `${arctic.widthKm.toFixed(0)} km vs ${equator.widthKm.toFixed(0)} km`)
  check('north-south span does not vary with latitude',
    Math.abs(arctic.heightKm - equator.heightKm) < 1e-9)
  const antimeridian = boundingBoxSpanKm({ south: -0.5, west: 179, north: 0.5, east: -179 })
  check('area dimensions use the short antimeridian span',
    antimeridian.widthKm > 200 && antimeridian.widthKm < 230,
    `${antimeridian.widthKm.toFixed(0)} km`)

  // boundsAround pads outwards; it must never come back inverted.
  const padded = boundsAround([{ lat: 41.6, lon: -0.9 }, { lat: 41.7, lon: -0.8 }], 5)!
  check('padded bounds contain the points',
    padded.south < 41.6 && padded.north > 41.7 && padded.west < -0.9 && padded.east > -0.8)

  console.log(
    `  search guard: city ${city.widthKm.toFixed(0)}x${city.heightKm.toFixed(0)} km ok, ` +
      `region ${region.widthKm.toFixed(0)}x${region.heightKm.toFixed(0)} km refused ` +
      `(limit ${MAX_SEARCH_SPAN_KM} km)`,
  )
}

/* -- Spanish fuel price feed ---------------------------------------- */

{
  // The feed is Spanish-formatted throughout: a decimal comma read as a
  // thousands separator turns 1,819 EUR/L into 1819, and 41,84 degrees of
  // latitude into a coordinate off the planet.
  const raw = {
    'IDEESS': '1375',
    'Rótulo': 'REPSOL',
    'Dirección': 'CARRETERA N-122 KM. 53,5',
    'Municipio': 'Agón',
    'Horario': 'L-D: 06:00-22:00',
    'Latitud': '41,840056',
    'Longitud (WGS84)': '-1,419444',
    'Precio Gasolina 95 E5': '1,819',
    'Precio Gasolina 98 E5': '1,949',
    'Precio Gasoleo A': '1,929',
    'Precio Gasoleo Premium': '',
    'Precio Hidrogeno': '',
  }
  const [station] = parseFuelStations([raw])

  check('latitude parses through the decimal comma',
    Math.abs(station.lat - 41.840056) < 1e-9, `${station.lat}`)
  check('negative longitude parses through the decimal comma',
    Math.abs(station.lon - -1.419444) < 1e-9, `${station.lon}`)
  check('a price is euros per litre, not thousands',
    station.prices.some(p => Math.abs(p.price - 1.819) < 1e-9),
    JSON.stringify(station.prices))
  check('an address containing a comma is left alone',
    station.address === 'CARRETERA N-122 KM. 53,5', station.address)

  // An empty price means the station does not sell that fuel. Reading it as
  // zero would advertise free diesel and poison any "cheapest nearby" answer.
  check('an unsold fuel is omitted, not zero',
    station.prices.every(p => p.price > 0) && !station.prices.some(p => p.label === 'Gasóleo Premium'),
    JSON.stringify(station.prices))
  check('only the fuels worth showing are kept', station.prices.length === 3,
    `${station.prices.length}`)

  // A station with no usable position must be dropped, not placed at 0,0 off
  // the coast of Africa.
  check('a station with no coordinates is dropped',
    parseFuelStations([{ ...raw, 'Latitud': '' }]).length === 0)

  check('Spain is recognised', intersectsSpain({ south: 41.5, west: -1.0, north: 41.8, east: -0.7 }))
  check('the Canaries are recognised',
    intersectsSpain({ south: 28.0, west: -16.0, north: 28.5, east: -15.5 }))
  check('a view far outside Spain is not',
    !intersectsSpain({ south: 52.3, west: 13.2, north: 52.6, east: 13.6 }))

  console.log(
    `  feed parsing: ${station.brand} ${station.town} ` +
      `${station.lat.toFixed(4)},${station.lon.toFixed(4)} — ` +
      station.prices.map(p => `${p.label} ${p.price.toFixed(3)}`).join(', '),
  )
}

{
  // Cheapest green, dearest red — ranked, so one outlier cannot flatten the
  // scale and leave every ordinary station looking like a bargain.
  const spread = [1.60, 1.70, 1.75, 1.80, 1.85, 1.90, 1.95, 2.00, 2.10, 2.40]
  const bands = priceBands(spread)
  check('the cheapest price lands in the cheapest band', bands[0] === 0, `${bands[0]}`)
  check('the dearest price lands in the dearest band',
    bands[bands.length - 1] === FUEL_PRICE_BANDS.length - 1, `${bands[bands.length - 1]}`)
  check('bands never decrease as price rises',
    bands.every((b, i) => i === 0 || b >= bands[i - 1]), bands.join(','))
  check('every band index is in range',
    bands.every(b => b >= 0 && b < FUEL_PRICE_BANDS.length))

  // One absurd outlier must not drag everything else into "cheap".
  const withOutlier = priceBands([1.60, 1.62, 1.64, 1.66, 9.99])
  check('an outlier does not collapse the scale',
    new Set(withOutlier.slice(0, 4)).size > 1, withOutlier.join(','))

  // Equal prices must look equal, or two identical stations get different
  // colours and the map appears to know something it does not.
  const ties = priceBands([1.70, 1.85, 1.70, 1.90, 1.85])
  check('equal prices share a band', ties[0] === ties[2] && ties[1] === ties[4], ties.join(','))

  const middle = Math.floor((FUEL_PRICE_BANDS.length - 1) / 2)
  check('a lone station is neutral, not the cheapest',
    priceBands([1.80])[0] === middle, `${priceBands([1.80])[0]}`)
  check('an all-equal set is neutral, not all cheapest',
    priceBands([1.8, 1.8, 1.8]).every(b => b === middle))
  check('an empty set bands nothing', priceBands([]).length === 0)

  // Colouring only applies to priced stations; OSM fallback keeps its own.
  const osmPois = [{ id: 'node/1', kind: 'fuel' as const, lat: 41, lon: -1 }]
  check('unpriced OSM stations are left their layer colour',
    fuelBandColors(osmPois, 'Gasolina 95').size === 0)

  const mixed = [
    { id: 'a', kind: 'fuel' as const, lat: 41, lon: -1, prices: { 'Gasolina 95': 1.60 } },
    { id: 'b', kind: 'fuel' as const, lat: 41, lon: -1, prices: { 'Gasolina 95': 2.20 } },
    { id: 'c', kind: 'fuel' as const, lat: 41, lon: -1, prices: { 'Gasóleo A': 1.90 } },
  ]
  const colors = fuelBandColors(mixed, 'Gasolina 95')
  check('the cheapest of the fuel being ranked is green',
    colors.get('a') === FUEL_PRICE_BANDS[0].color, colors.get('a'))
  check('the dearest of the fuel being ranked is red',
    colors.get('b') === FUEL_PRICE_BANDS[FUEL_PRICE_BANDS.length - 1].color, colors.get('b'))
  check('a station not selling that fuel is not ranked against it',
    colors.get('c') === FUEL_NO_PRICE_COLOR, colors.get('c'))
  check('only fuels actually on offer are listed',
    availableFuels(mixed).join(',') === 'Gasolina 95,Gasóleo A', availableFuels(mixed).join(','))

  console.log(
    `  price bands: ${spread.map((p, i) => `${p.toFixed(2)}→${bands[i]}`).join('  ')}`,
  )
}

/* -- Public-service policy ------------------------------------------- */

console.log(`\nPublic-service policy checks\n${'='.repeat(78)}`)

{
  let active = 0
  let maxActive = 0
  const starts: number[] = []
  const limitedFetch = createRateLimitedFetch(25, async () => {
    starts.push(Date.now())
    active++
    maxActive = Math.max(maxActive, active)
    await new Promise(resolve => setTimeout(resolve, 5))
    active--
    return new Response(null, { status: 204 })
  })

  await Promise.all([
    limitedFetch('https://example.test/1'),
    limitedFetch('https://example.test/2'),
    limitedFetch('https://example.test/3'),
  ])

  check('rate-limited requests use one connection', maxActive === 1, `${maxActive} active`)
  check('rate-limited request starts are spaced apart',
    starts.slice(1).every((start, i) => start - starts[i] >= 20), starts.join(', '))
  check('Nominatim interval is at least one second', NOMINATIM_REQUEST_INTERVAL_MS >= 1000)
  check('OSM thumbnails use the policy hostname',
    getThumbnailLayer('openfreemap').url === 'https://tile.openstreetmap.org/{z}/{x}/{y}.png')
  {
    // Esri's terms require an ArcGIS subscription for its basemaps outside
    // Esri software; relief is shaded from the open Terrarium set instead.
    const relief = getBaseLayerFrom(runtimeTerrainLayers(), 'relief')
    const hillshade = runtimeHillshadeLayer()
    check('relief base map is shaded from the Terrarium DEM, not Esri',
      relief.kind === 'relief' && relief.dem.encoding === 'terrarium' && !relief.dem.url.includes('arcgis'))
    check('hillshade overlay is shaded from the Terrarium DEM, not Esri',
      hillshade?.encoding === 'terrarium' && !hillshade.url.includes('arcgis'))
    check('relief thumbnails fall back to an image-tile layer',
      getThumbnailLayer('relief').url === 'https://tile.openstreetmap.org/{z}/{x}/{y}.png')
  }
  check('service attribution links to fix-the-map',
    SERVICE_ATTRIBUTIONS.some(credit => credit.includes('openstreetmap.org/fixthemap')))
  check('service attribution names elevation sources',
    SERVICE_ATTRIBUTIONS.some(credit => credit.includes('tilezen/joerd')) &&
      SERVICE_ATTRIBUTIONS.some(credit => credit.includes('open-meteo.com')))
  check('fuel prices use the ministry current host',
    FUEL_PRICE_ENDPOINT.startsWith('https://energia.serviciosmin.gob.es/'))
}

/* -- Runtime offline policy ------------------------------------------ */

console.log(`\nRuntime offline checks\n${'='.repeat(78)}`)

{
  const resolved = resolveMapStyleResources({
    version: 8,
    sprite: '/map/openfreemap/sprite',
    glyphs: '/map/openfreemap/glyphs/{fontstack}/{range}.pbf',
    sources: {
      roads: { type: 'vector', url: './source.json', tiles: ['/tiles/{z}/{x}/{y}.pbf'] },
      places: { type: 'geojson', data: './places.geojson' },
    },
    layers: [],
  } as Parameters<typeof resolveMapStyleResources>[0], 'https://maps.example.test/styles/liberty.json')
  const value = resolved as unknown as {
    sprite: string
    glyphs: string
    sources: Record<string, { url?: string; tiles?: string[]; data?: string }>
  }
  check('fetched map styles resolve root-relative sprites and glyph templates',
    value.sprite === 'https://maps.example.test/map/openfreemap/sprite' &&
      value.glyphs === 'https://maps.example.test/map/openfreemap/glyphs/{fontstack}/{range}.pbf')
  check('fetched map styles resolve source, tile, and GeoJSON resource URLs',
    value.sources.roads.url === 'https://maps.example.test/styles/source.json' &&
      value.sources.roads.tiles?.[0] === 'https://maps.example.test/tiles/{z}/{x}/{y}.pbf' &&
      value.sources.places.data === 'https://maps.example.test/styles/places.geojson')
}

{
  const cleared = clearedRouteDerivedState()
  check('route reset removes geometry and route information',
    cleared.coordinates.length === 0 && cleared.durationSeconds === null &&
      cleared.engine === null)
  check('route reset removes surface results', cleared.surfaceSegments === null)
  check('route reset removes elevation provenance and prior error state',
    !cleared.elevationInterpolated && !cleared.elevationApiError)
  check('route reset removes request status and loading state',
    cleared.routeStatus === '' && !cleared.routedLoading)
  check('only the current non-aborted route sequence may update state',
    routeSequenceIsCurrent(7, 7, false) &&
      !routeSequenceIsCurrent(6, 7, false) &&
      !routeSequenceIsCurrent(7, 7, true))
}

{
  const route = parseMcpCommand({
    id: 'command-1',
    name: 'plan_route',
    arguments: { points: [{ lat: 42.8467, lon: -2.6726 }, { lat: 42.9, lon: -2.5 }], profile: 'mixed' },
  })
  check('MCP route commands preserve points and apply safe defaults',
    route.name === 'plan_route' && route.arguments.points.length === 2 &&
      route.arguments.mode === 'replace' && route.arguments.fitView)
  const noFit = parseMcpCommand({
    id: 'command-no-fit', name: 'plan_route', arguments: { points: [], fitView: false },
  })
  check('MCP preserves an explicit fitView=false',
    noFit.name === 'plan_route' && !noFit.arguments.fitView)

  const waypoints = parseMcpCommand({
    id: 'command-2',
    name: 'set_waypoints',
    arguments: { target: 'track', mode: 'append', waypoints: [{ lat: 42.85, lon: -2.67, name: 'Fuel' }] },
  })
  check('MCP GPX waypoints remain separate from route controls',
    waypoints.name === 'set_waypoints' && waypoints.arguments.target === 'track' &&
      waypoints.arguments.waypoints[0].name === 'Fuel')

  const typedWaypoints = parseMcpCommand({
    id: 'command-marker',
    name: 'set_waypoints',
    arguments: { target: 'planner', waypoints: [{ lat: 42.85, lon: -2.67, marker: 'fuel' }] },
  })
  check('MCP catalog markers map to stable GPX symbols',
    typedWaypoints.name === 'set_waypoints' &&
      typedWaypoints.arguments.waypoints[0].sym === waypointMarkerDefinition('fuel').gpxSymbol)

  const mapMarkers = parseMcpCommand({
    id: 'command-map-markers',
    name: 'set_map_markers',
    arguments: { markers: [{ lat: 42.85, lon: -2.67, marker: 'camp', name: 'Tonight' }], fitView: false },
  })
  const mapTrack = parseMcpCommand({
    id: 'command-map-track', name: 'draw_map_track', arguments: { points: [] },
  })
  const switchMode = parseMcpCommand({
    id: 'command-switch-mode', name: 'switch_mode', arguments: { mode: 'explore' },
  })
  check('MCP session markers preserve catalog IDs without becoming GPX waypoints',
    mapMarkers.name === 'set_map_markers' && mapMarkers.arguments.markers[0].marker === 'camp' &&
      !mapMarkers.arguments.fitView)
  check('MCP session tracks accept an empty replacement for clearing',
    mapTrack.name === 'draw_map_track' && mapTrack.arguments.points.length === 0)
  check('MCP mode switching uses public map-mode names',
    switchMode.name === 'switch_mode' && switchMode.arguments.mode === 'explore')
  check('waypoint marker catalog exposes the expected stable set',
    WAYPOINT_MARKERS.map(marker => marker.id).join(',') ===
      'generic,fuel,water,camp,food,lodging,parking,repair,medical,viewpoint,hazard,roadblock,ferry,border,restroom,information,picnic' &&
      waypointMarkerIdFromSymbol('Gas Station') === 'fuel' &&
      waypointMarkerIdFromSymbol('unrecognised device symbol') === undefined)

  const mapView = parseMcpCommand({
    id: 'command-map', name: 'set_map_view', arguments: { lat: 42.85, lon: -2.67, zoom: 12 },
  })
  const mapViewWithoutZoom = parseMcpCommand({
    id: 'command-map-no-zoom', name: 'set_map_view', arguments: { lat: 42.85, lon: -2.67 },
  })
  check('MCP map commands preserve valid coordinates and zoom',
    mapView.name === 'set_map_view' && mapView.arguments.zoom === 12)
  check('MCP map commands leave an omitted zoom unchanged',
    mapViewWithoutZoom.name === 'set_map_view' && mapViewWithoutZoom.arguments.zoom === undefined)

  let rejectedCoordinate = false
  let rejectedFilename = false
  let rejectedZoom = false
  let rejectedMarker = false
  let rejectedMarkerAndSymbol = false
  try {
    parseMcpCommand({ id: 'bad-1', name: 'draw_track', arguments: { points: [{ lat: 142, lon: 0 }] } })
  } catch { rejectedCoordinate = true }
  try {
    parseMcpCommand({ id: 'bad-2', name: 'open_track', arguments: { filename: '../private.gpx' } })
  } catch { rejectedFilename = true }
  try {
    parseMcpCommand({ id: 'bad-3', name: 'set_map_view', arguments: { lat: 42, lon: -2, zoom: 21 } })
  } catch { rejectedZoom = true }
  try {
    parseMcpCommand({ id: 'bad-4', name: 'set_map_markers', arguments: { markers: [{ lat: 42, lon: -2, marker: '<svg>' }] } })
  } catch { rejectedMarker = true }
  try {
    parseMcpCommand({
      id: 'bad-5', name: 'set_waypoints',
      arguments: { target: 'track', waypoints: [{ lat: 42, lon: -2, marker: 'fuel', sym: 'Custom' }] },
    })
  } catch { rejectedMarkerAndSymbol = true }
  check('MCP rejects out-of-range coordinates before editing', rejectedCoordinate)
  check('MCP rejects filenames with directory components', rejectedFilename)
  check('MCP rejects out-of-range map zoom', rejectedZoom)
  check('MCP rejects marker values outside the fixed catalog', rejectedMarker)
  check('MCP rejects ambiguous waypoint marker and symbol input', rejectedMarkerAndSymbol)
}

{
  const runtime = decodeRuntimeConfig({
    nominatimUrl: 'https://search.example.test',
    offline: {
      enabled: true,
      mode: 'cache-only',
      status: '/offline/status',
      packs: '/offline/packs',
      modeControl: '/offline/mode',
      routing: '/offline/routing',
    },
    services: {
      fuel: '/fuel',
      places: '/places/search',
      pois: 42,
      broomRoute: '/routing/broom/route',
    },
    maps: {
      raster: {
        osm: '/map/raster/osm/{z}/{x}/{y}.png',
        opentopo: '/map/raster/opentopo/{z}/{x}/{y}.png',
        cyclosm: null,
      },
      openfreemap: { style: '/map/openfreemap/style.json', allowBulk: true },
    },
  }, 'https://backend.example.test/api')

  check('relative API routes are resolved against VITE_API_BASE',
    resolveApiUrl('/places/search', 'https://backend.example.test/api/') ===
      'https://backend.example.test/api/places/search')
  check('absolute advertised routes stay absolute',
    resolveApiUrl('https://tiles.example.test/style.json', 'https://backend.example.test/api') ===
      'https://tiles.example.test/style.json')
  check('config decoding keeps valid optional service routes',
    runtime.services.fuel === 'https://backend.example.test/api/fuel' &&
      runtime.services.places === 'https://backend.example.test/api/places/search' &&
      runtime.services.broomRoute === 'https://backend.example.test/api/routing/broom/route' &&
      runtime.services.pois === undefined)
  check('config decoding keeps cache-only mode', runtime.offline?.mode === 'cache-only')
  check('config decoding resolves management routes',
    runtime.offline?.packs === 'https://backend.example.test/api/offline/packs' &&
      runtime.offline.modeControl === 'https://backend.example.test/api/offline/mode' &&
      runtime.offline.routing === 'https://backend.example.test/api/offline/routing')
  let modeRequest: { url?: string; method?: string; body?: string } = {}
  const changedMode = await setRuntimeOfflineMode(runtime, 'auto', async (input, init) => {
    modeRequest = { url: String(input), method: init?.method, body: String(init?.body) }
    return new Response('{"mode":"auto","changed":true}', {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    })
  })
  check('runtime offline changes use the protected advertised endpoint',
    changedMode === 'auto' && modeRequest.url === 'https://backend.example.test/api/offline/mode' &&
      modeRequest.method === 'PUT' && modeRequest.body === '{"mode":"auto"}')

  const standalone = decodeRuntimeConfig(null, '')
  const direct = selectRuntimeTransport(standalone, 'places', 'https://public.example.test/search')
  check('missing backend preserves direct provider fallback',
    direct.kind === 'direct' && direct.url === 'https://public.example.test/search')
  const remoteBootstrap = bootstrapRuntimeConfig('https://backend.example.test/api')
  check('a separately hosted frontend fails closed until backend config loads',
    remoteBootstrap.offline?.mode === 'cache-only' &&
      selectRuntimeTransport(remoteBootstrap, 'places', 'https://public.example.test/search').kind === 'unavailable' &&
      runtimeTerrainLayers(remoteBootstrap).length === 0)

  const unreachable = await loadRuntimeConfig('/api', undefined, async () => {
    throw new TypeError('backend down')
  })
  check('unreachable config decodes as standalone behavior',
    unreachable.offline === undefined &&
      selectRuntimeTransport(unreachable, 'places', 'https://public.example.test/search').kind === 'direct')

  const embeddedCacheOnly = decodeRuntimeConfig({ offline: { enabled: true, mode: 'cache-only' } }, '/api')
  const unavailableManaged = await loadRuntimeConfig('/api', undefined, async () => {
    throw new TypeError('backend config unavailable')
  }, embeddedCacheOnly)
  check('server-rendered cache-only policy survives config failure',
    unavailableManaged.offline?.mode === 'cache-only' &&
      selectRuntimeTransport(unavailableManaged, 'places', 'https://public.example.test/search').kind === 'unavailable' &&
      runtimeTerrainLayers(unavailableManaged).length === 0)

  const backend = selectRuntimeTransport(runtime, 'fuel', 'https://public.example.test/fuel')
  check('an advertised backend endpoint is selected first',
    backend.kind === 'backend' && backend.url === 'https://backend.example.test/api/fuel')
  check('Broom routing selects only its advertised backend endpoint',
    selectRuntimeTransport(runtime, 'broomRoute', '').kind === 'backend')

  const layers = runtimeTerrainLayers(runtime)
  const vector = layers.find(layer => layer.id === 'openfreemap')
  const osm = layers.find(layer => layer.id === 'osm')
  const topo = layers.find(layer => layer.id === 'topo')
  const trails = layers.find(layer => layer.id === 'cyclosm')
  check('runtime OpenFreeMap style uses the advertised backend URL',
    vector?.kind === 'vector' && vector.styleUrl === 'https://backend.example.test/api/map/openfreemap/style.json')
  check('runtime config preserves explicit OpenFreeMap bulk permission',
    runtime.maps.openfreemap?.allowBulk === true)
  check('runtime OSM is an explicit manual raster layer',
    osm?.kind === 'raster' && osm.url === 'https://backend.example.test/api/map/raster/osm/{z}/{x}/{y}.png' &&
      vector?.kind === 'vector' && vector.fallback.url === 'https://backend.example.test/api/map/raster/osm/{z}/{x}/{y}.png')
  check('cache-only omits unadvertised raster maps',
    topo?.kind === 'raster' && topo.url.includes('backend.example.test/api/map/raster/opentopo/') &&
      trails === undefined && !layers.some(layer => layer.id === 'satellite' || layer.id === 'relief'))
  const selectedUrls = layers.flatMap(layer => layer.kind === 'vector'
    ? [layer.styleUrl, layer.fallback.url]
    : layer.kind === 'relief'
      ? [layer.dem.url, layer.fallback.url]
      : [layer.url])
  check('cache-only terrain selects no direct public URL',
    selectedUrls.every(url => url.startsWith('https://backend.example.test/api/') || url.startsWith('data:')),
    selectedUrls.join(', '))
  check('cache-only disables unadvertised hillshade', runtimeHillshadeLayer(runtime) === undefined)

  const osmOnly = runtimeTerrainLayers(decodeRuntimeConfig({
    offline: { enabled: true, mode: 'cache-only' },
    maps: { raster: { osm: '/map/osm/{z}/{x}/{y}.png' } },
  }, 'https://backend.example.test'))
  check('cache-only offers advertised OSM without impersonating OpenFreeMap',
    osmOnly[0]?.id === 'osm' && osmOnly[0].kind === 'raster' &&
      osmOnly[0].url.startsWith('https://backend.example.test/'))
  check('an unavailable selected vector layer never silently resolves to raster',
    getBaseLayerFrom(osmOnly, 'openfreemap').id === 'unavailable')

  const noMaps = runtimeTerrainLayers(decodeRuntimeConfig({
    offline: { enabled: true, mode: 'cache-only' },
  }))
  check('cache-only with no advertised maps exposes no network layer', noMaps.length === 0)
  check('an empty cache-only layer set has a non-network thumbnail fallback',
    getThumbnailLayer('openfreemap', noMaps).url.startsWith('data:'))
}

{
  const runtime = decodeRuntimeConfig({
    offline: { enabled: true, mode: 'auto' },
    services: { places: '/places/search' },
  }, 'https://backend.example.test')
  const backendRequests: string[] = []
  let replayedMetadata = ''
  const backendFetch: typeof fetch = async input => {
    backendRequests.push(String(input))
    return new Response(JSON.stringify([
      {
        place_id: 987654,
        display_name: 'Verification Place, Aragón, España',
        lat: '41.654',
        lon: '-0.877',
        boundingbox: ['41.60', '41.70', '-0.95', '-0.80'],
        class: 'place',
        type: 'town',
      },
      { place_id: 2, display_name: 'Malformed result', lat: 'not-a-coordinate', lon: '-0.8' },
    ]), {
      headers: {
        'Content-Type': 'application/json',
        'X-GPX-Cache': 'hit',
      },
    })
  }
  const managed = await searchPlaces('Verification Place 987654', undefined, 'https://public.example.test', {
    runtime,
    fetcher: backendFetch,
  })
  const managedURL = new URL(backendRequests[0])
  check('place search uses the advertised managed endpoint',
    backendRequests.length === 1 && managedURL.origin === 'https://backend.example.test' &&
      managedURL.pathname === '/places/search' && managedURL.searchParams.get('q') === 'Verification Place 987654')
  check('place search validates coordinates and preserves useful result bounds',
    managed.length === 1 && managed[0].lat === 41.654 && managed[0].lon === -0.877 &&
      managed[0].bounds?.south === 41.6 && managed[0].bounds?.east === -0.8 &&
      managed[0].category === 'place' && managed[0].type === 'town')

  const cached = await searchPlaces('  verification   place 987654 ', undefined, 'https://public.example.test', {
    runtime,
    fetcher: backendFetch,
    onCacheMetadata: metadata => { replayedMetadata = metadata.state },
  })
  check('equivalent place queries reuse their browser cache and cache metadata',
    backendRequests.length === 1 && cached === managed && replayedMetadata === 'hit')

  const directRequests: string[] = []
  await searchPlaces('Verification Place 987654', undefined, 'https://public.example.test', {
    runtime: decodeRuntimeConfig(null),
    fetcher: async input => {
      directRequests.push(String(input))
      return new Response('[]', { headers: { 'Content-Type': 'application/json' } })
    },
  })
  const directURL = new URL(directRequests[0])
  check('managed and direct place transports never share browser cache entries',
    directRequests.length === 1 && directURL.origin === 'https://public.example.test' &&
      directURL.pathname === '/search' && directURL.searchParams.get('format') === 'jsonv2')

  let overlongError = ''
  try {
    await searchPlaces('é'.repeat(101), undefined, 'https://public.example.test', {
      runtime: decodeRuntimeConfig(null),
      fetcher: backendFetch,
    })
  } catch (error) {
    overlongError = (error as Error).message
  }
  check('place search applies the backend UTF-8 query limit before fetching',
    overlongError.includes('200 bytes') && backendRequests.length === 1)
}

{
  const runtime = decodeRuntimeConfig({
    offline: { enabled: true, mode: 'cache-only', routing: '/offline/routing' },
    services: { broomRoute: '/routing/broom/route' },
  }, 'https://backend.example.test')
  const waypoints = [{ lat: 41.6, lon: -0.9 }, { lat: 41.7, lon: -0.8 }]
  const calls: { url: string; profile?: string }[] = []
  const route = await calculateRoute(waypoints, 'mixed', undefined, {
    runtime,
    fetcher: async (input, init) => {
      const request = JSON.parse(String(init?.body)) as { profile?: string }
      calls.push({ url: String(input), profile: request.profile })
      return new Response(JSON.stringify({
        schemaVersion: 1,
        engine: 'Broom',
        engineVersion: '0.4.0',
        regionId: 'spain/aragon',
        generationId: 'abc123',
        coordinates: [{ lat: 41.6, lon: -0.9 }, { lat: 41.65, lon: -0.85 }, { lat: 41.7, lon: -0.8 }],
        elevations: [{ meters: 100, interpolated: false }, { meters: 110, interpolated: true }, null],
        segments: [
          { geometryStart: 0, geometryEnd: 1, surface: 'asphalt', road: { highway: 'tertiary', bicycle: 'no' } },
          { geometryStart: 1, geometryEnd: 2, surface: 'fine_gravel', road: { highway: 'track', motor_vehicle: 'forestry', ignored: 7 } },
        ],
        distanceMeters: 1200,
        durationSeconds: 90,
      }), { headers: { 'Content-Type': 'application/json' } })
    },
  })
  check('managed routes use Broom exactly once',
    calls.length === 1 && calls[0].url === 'https://backend.example.test/routing/broom/route' && calls[0].profile === 'mixed')
  check('Broom route geometry keeps aligned elevation provenance',
    route.coordinates.length === 3 && route.coordinates[0].elevation === 100 &&
      route.coordinates[1].elevationInterpolated === true && route.coordinates[2].elevation === undefined)
  check('Broom annotation spans become exact per-segment surface classes',
    route.surface.segments.join(',') === 'paved,compacted')
  check('Broom road tags are kept per segment for access checks',
    route.roads.length === 2 && route.roads[0]?.highway === 'tertiary' &&
      route.roads[1]?.motor_vehicle === 'forestry' && !('ignored' in (route.roads[1] ?? {})))
  check('Broom duration, distance and generation identity are retained',
    route.durationSeconds === 90 && route.distanceKm === 1.2 && route.regionId === 'spain/aragon' && route.generationId === 'abc123')

  let failure: unknown
  let failedCalls = 0
  try {
    await calculateRoute(waypoints, 'road', undefined, {
      runtime,
      fetcher: async () => {
        failedCalls++
        return new Response(JSON.stringify({ detail: 'prepare routing data' }), {
          status: 409,
          headers: { 'Content-Type': 'application/json' },
        })
      },
    })
  } catch (error) {
    failure = error
  }
  check('Broom backend failures never fall through to another router',
    failedCalls === 1 && (failure as Error)?.message === 'prepare routing data')

  let unavailable: unknown
  let standaloneCalls = 0
  try {
    await calculateRoute(waypoints, 'road', undefined, {
      runtime: decodeRuntimeConfig(null),
      fetcher: async () => { standaloneCalls++; return new Response(null) },
    })
  } catch (error) {
    unavailable = error
  }
  check('a frontend without Broom makes no public routing request',
    standaloneCalls === 0 && (unavailable as Error)?.message.includes('Broom'))
}

{
  const runtime = decodeRuntimeConfig({
    offline: { enabled: true, mode: 'auto' },
  }, 'https://backend.example.test')
  const requests: string[] = []
  let failure: unknown
  try {
    await fetchElevationProfile(
      [{ lat: 41.6, lon: -0.9 }],
      runtime.apiBase,
      'https://direct-dem.example.test',
      {
        runtime,
        fetcher: async input => {
          requests.push(String(input))
          return new Response(JSON.stringify({ detail: 'DEM backend failed' }), {
            status: 503,
            headers: { 'Content-Type': 'application/json' },
          })
        },
      },
    )
  } catch (error) {
    failure = error
  }
  check('advertised elevation backend 5xx never bypasses to a direct DEM',
    requests.length === 1 && requests[0] === 'https://backend.example.test/elevation/batch')
  check('advertised elevation backend errors reach the caller',
    (failure as Error)?.message === 'DEM backend failed')

  const standalone = decodeRuntimeConfig(null, 'https://backend.example.test')
  const cacheOnly = decodeRuntimeConfig({
    offline: { enabled: true, mode: 'cache-only' },
  }, 'https://backend.example.test')
  const key = elevationPointCacheKey(
    41.6,
    -0.9,
    runtime.apiBase,
    'https://direct-dem.example.test/',
    'srtm30m',
    { runtime },
  )
  check('elevation point keys change with runtime mode and pre-config standalone identity',
    key !== elevationPointCacheKey(
      41.6, -0.9, standalone.apiBase, 'https://direct-dem.example.test/', 'srtm30m', { runtime: standalone },
    ) && key !== elevationPointCacheKey(
      41.6, -0.9, cacheOnly.apiBase, 'https://direct-dem.example.test/', 'srtm30m', { runtime: cacheOnly },
    ))
  check('elevation point keys change with backend, direct provider, and dataset',
    key !== elevationPointCacheKey(
      41.6, -0.9, 'https://other-backend.example.test', 'https://direct-dem.example.test/', 'srtm30m', { runtime },
    ) && key !== elevationPointCacheKey(
      41.6, -0.9, runtime.apiBase, 'https://other-dem.example.test/', 'srtm30m', { runtime },
    ) && key !== elevationPointCacheKey(
      41.6, -0.9, runtime.apiBase, 'https://direct-dem.example.test/', 'copernicus90m', { runtime },
    ))
  check('equivalent elevation source identities produce stable point keys',
    key === elevationPointCacheKey(
      41.6, -0.9, runtime.apiBase, 'https://direct-dem.example.test', 'srtm30m', { runtime },
    ))

  let memoRequests = 0
  const memoFetch: typeof fetch = async () => {
    memoRequests++
    return new Response(JSON.stringify({ results: [{ elevation: memoRequests === 1 ? 111 : 222 }] }), {
      headers: { 'Content-Type': 'application/json' },
    })
  }
  const standaloneElevation = await fetchGroundElevation(
    12.3456,
    -6.789,
    standalone.apiBase,
    'https://direct-dem.example.test',
    'memo-source-test',
    undefined,
    { runtime: standalone, fetcher: memoFetch },
  )
  const managedElevation = await fetchGroundElevation(
    12.3456,
    -6.789,
    runtime.apiBase,
    'https://direct-dem.example.test',
    'memo-source-test',
    undefined,
    { runtime, fetcher: memoFetch },
  )
  check('pre-config elevation memo values cannot bypass the managed runtime transport',
    memoRequests === 2 && standaloneElevation === 111 && managedElevation === 222)
}

{
  const metadata = parseCacheMetadata(new Headers({
    'X-GPX-Cache': 'stale',
    'X-GPX-Cached-At': 'Wed, 26 Aug 2026 10:00:00 GMT',
    Age: '7200',
  }))
  check('cache response metadata is parsed',
    metadata?.state === 'stale' && metadata.stale && metadata.ageSeconds === 7200)
  check('cache timestamps are preserved in a stable form',
    metadata?.cachedAt === '2026-08-26T10:00:00.000Z', metadata?.cachedAt)

  const compactLabels = [
    formatCacheContext({ state: 'hit', stale: false }, true),
    formatCacheContext({ state: 'stale', stale: true }, true),
    formatCacheContext({ state: 'miss', stale: false }, true),
    formatCacheContext({ state: 'revalidated', stale: false }, true),
    formatCacheContext({ state: 'bypass', stale: false }, true),
  ]
  check('compact cache labels distinguish every backend cache state',
    new Set(compactLabels).size === compactLabels.length, compactLabels.join(', '))
  check('a cache miss is labelled fresh rather than cached',
    compactLabels[2] === 'fresh' && compactLabels[2] !== compactLabels[0])
  check('compact cache labels identify hit, stale, revalidated, and bypass responses',
    compactLabels.join(',') === 'cached,stale,fresh,refreshed,live')

  const runtime = decodeRuntimeConfig({
    offline: { enabled: true, mode: 'auto' },
    services: { fuel: '/fuel' },
  }, 'https://backend.example.test')
  let requests = 0
  let callbackMetadata = metadata
  const fakeFetch: typeof fetch = async input => {
    requests++
    check('advertised fetch calls only the backend URL', String(input) === 'https://backend.example.test/fuel')
    return new Response(JSON.stringify({ value: 17 }), {
      status: 503,
      headers: {
        'Content-Type': 'application/json',
        'X-GPX-Cache': 'stale',
        'X-GPX-Cached-At': 'Wed, 26 Aug 2026 10:00:00 GMT',
      },
    })
  }
  const result = await fetchRuntimeService({
    runtime,
    service: 'fuel',
    directUrl: 'https://public.example.test/fuel',
    fetcher: fakeFetch,
    onCacheMetadata: value => { callbackMetadata = value },
  })
  check('an arbitrary backend 5xx never retries the direct provider',
    requests === 1 && result.response.status === 503)
  check('stale metadata reaches the callback and normalized result',
    callbackMetadata?.stale === true && result.cache?.cachedAt === '2026-08-26T10:00:00.000Z')
  check('cache metadata does not alter the provider body',
    (await result.response.json() as { value: number }).value === 17)

  const miss = await responseError(new Response(JSON.stringify({
    detail: 'not cached',
    code: 'offline_cache_miss',
    scope: 'fuel',
  }), { status: 504, headers: { 'Content-Type': 'application/json' } }), 'fallback')
  check('offline cache misses retain their typed scope',
    miss instanceof OfflineCacheMissError && miss.scope === 'fuel' && miss.message === 'not cached')

  let abortRequests = 0
  const abortFetch: typeof fetch = async () => {
    abortRequests++
    throw new DOMException('Aborted', 'AbortError')
  }
  let abortName = ''
  try {
    await fetchRuntimeService({
      runtime,
      service: 'fuel',
      directUrl: 'https://public.example.test/fuel',
      fetcher: abortFetch,
    })
  } catch (error) {
    abortName = (error as Error).name
  }
  check('an aborted backend request never falls back', abortName === 'AbortError' && abortRequests === 1)
}

{
  const status = decodeOfflineStatus({
    mode: 'cache-only',
    writable: false,
    bytes: 1536,
    maxBytes: 1_048_576,
    entries: 12,
    scopes: {
      pois: { bytes: 512, entries: 2, durableBytes: 256 },
      malformed: 'nope',
    },
    elevationTiles: { bytes: 2048, entries: 4 },
    providers: {
      nominatim: { healthy: false, state: 'offline', lastError: 'network down' },
    },
    jobs: [
      { id: 'pack-1', name: 'Pyrenees', status: 'running', done: 4, total: 10 },
      { status: 'missing id' },
    ],
  })
  check('offline status decoding keeps mode and writable state',
    status.mode === 'cache-only' && status.writable === false)
  check('offline status decoding keeps valid scope and legacy elevation values',
    status.scopes.pois?.bytes === 512 && status.elevationTiles?.entries === 4 &&
      status.scopes.malformed === undefined)
  check('offline status decoding tolerates malformed jobs',
    status.jobs.length === 1 && status.jobs[0].done === 4)
  check('offline status decoding preserves provider health',
    status.providers.nominatim?.healthy === false && status.providers.nominatim?.state === 'offline')
  check('storage byte formatting is compact and binary',
    formatBytes(1536) === '1.50 KiB' && formatBytes(undefined) === 'Unknown')
}

{
  const ordinaryBounds = normalizePackBounds(
    { lat: 42.2, lon: 1.4 },
    { lat: 41.8, lon: -0.7 },
  )
  const crossingBounds = normalizePackBounds(
    { lat: 10, lon: 170 },
    { lat: 11, lon: 190 },
  )
  check('drawn map bounds are ordered and preserved in Web Mercator range',
    ordinaryBounds?.south === 41.8 && Math.abs((ordinaryBounds?.west ?? 0) + 0.7) < 1e-10 &&
      ordinaryBounds.north === 42.2 && Math.abs((ordinaryBounds?.east ?? 0) - 1.4) < 1e-10)
  check('in-range region bounds survive normalisation exactly',
    normalizePackBounds({ lat: 39.8, lon: -2.2 }, { lat: 42.9, lon: 0.8 })?.west === -2.2 &&
      normalizePackBounds({ lat: 39.8, lon: -2.2 }, { lat: 42.9, lon: 0.8 })?.east === 0.8)
  check('drawn map bounds preserve a short antimeridian crossing',
    crossingBounds?.west === 170 && crossingBounds.east === -170)
  check('degenerate and world-spanning map selections are rejected',
    normalizePackBounds({ lat: 1, lon: 2 }, { lat: 1, lon: 3 }) === null &&
      normalizePackBounds({ lat: -10, lon: -180 }, { lat: 10, lon: 180 }) === null)

  const region = { id: 'spain/aragon', name: 'Aragón', kind: 'region' as const, bounds: { south: 39.8, west: -2.2, north: 42.9, east: 0.8 }, regionId: 'spain/aragon' }
  const regionalRequest = regionalPackRequest(region)
  check('region packs cover the whole region with maps, elevation, POIs and fuel',
    regionalRequest.regional === true && regionalRequest.coverageKind === 'region' &&
      regionalRequest.name === 'Map: Aragón' && regionalRequest.bbox?.join(',') === '39.8,-2.2,42.9,0.8' &&
      regionalRequest.paddingKm === 0 && regionalRequest.minZoom === 5 && regionalRequest.maxZoom === 14 &&
      regionalRequest.scopes.join(',') === 'elevation,pois,fuel')

  const catalogue = decodeRoutingRegions({
    cachedOnly: false,
    regions: [
      { id: 'spain', name: 'Spain', kind: 'country', bbox: { south: 35, west: -10, north: 44, east: 5 }, installed: false, active: false },
      { id: 'spain/aragon', name: 'Aragón', parent: 'spain', kind: 'region', bbox: region.bounds, installed: true, active: true },
      { id: 'broken', name: 42 },
      { id: 'no-bounds', name: 'No bounds', kind: 'mystery', bbox: { south: 'x' } },
    ],
  })
  check('region catalogue decoding drops malformed entries and unknown kinds',
    catalogue.regions.length === 3 && catalogue.regions[2].kind === 'region' &&
      catalogue.regions[2].bbox === undefined && catalogue.regions[1].parent === 'spain' &&
      catalogue.regions[1].active && !catalogue.cachedOnly)
  check('regions without bounds cannot become download areas',
    areaForRegion(catalogue.regions[2]) === null &&
      areaForRegion(catalogue.regions[0])?.kind === 'country' &&
      areaForRegion(catalogue.regions[1])?.regionId === 'spain/aragon')
  check('coverage requires the pack to contain the whole area',
    coversBounds(catalogue.regions[0].bbox, region.bounds) &&
      !coversBounds(region.bounds, catalogue.regions[0].bbox!) && !coversBounds(undefined, region.bounds))

  const mapProgress = (done: number, failed = 0) => ({ done, total: 10, failed, bytes: 0, items: 0 })
  const regionPacks = decodePacks([
    { id: 'a', name: 'Map: Aragón', state: 'complete', bbox: region.bounds, resources: { 'vector-map': mapProgress(10) } },
    { id: 'b', name: 'Map: Aragón', state: 'incomplete', detail: 'interrupted', bbox: region.bounds, resources: { 'vector-map': mapProgress(4) } },
    { id: 'c', name: 'Route: Old trip', state: 'complete', bbox: region.bounds, resources: {} },
    { id: 'd', name: 'Map: Teruel', state: 'running', bbox: region.bounds, resources: { 'vector-map': mapProgress(2) } },
  ])
  check('a complete map pack is recognised for a covered region',
    mapsComplete(regionPacks, region) && !mapsComplete(regionPacks.slice(1), region))
  check('saved map areas keep one entry per name and extent and skip route packs',
    savedMapAreas(regionPacks).map(pack => pack.id).join(',') === 'a')
  check('pack activity and names are derived consistently',
    packIsActive(regionPacks[3]) && !packIsActive(regionPacks[0]) && packAreaName(regionPacks[2]) === 'Old trip')
  check('interrupted packs explain how to resume',
    /Download again to resume/.test(packFailure(regionPacks[1])))
  const country = areaForRegion(catalogue.regions[0], [
    ...catalogue.regions,
    { id: 'spain/cataluna', name: 'Cataluña', parent: 'spain', kind: 'region', bbox: { south: 40.5, west: 0.1, north: 42.9, east: 3.4 }, installed: false, active: false },
  ])
  check('a country lists its catalogue regions as download parts',
    country?.parts?.map(part => part.id).join(',') === 'spain/aragon,spain/cataluna' && country.parts[0].kind === 'region')
  const halves = splitArea({ id: 'wide', name: 'Wide', kind: 'region', bounds: { south: 40, west: -4, north: 41, east: 4 } })
  check('areas without sub-regions split across their longer side',
    halves.map(half => half.name).join(',') === 'Wide · west,Wide · east' &&
      halves[0].bounds.east === 0 && halves[1].bounds.west === 0 && halves[1].bounds.east === 4)
  const across = splitArea({ id: 'am', name: 'Across', kind: 'area', bounds: { south: 0, west: 170, north: 1, east: -170 } })
  check('splitting keeps antimeridian halves in range',
    across[0].bounds.east === 180 || across[0].bounds.east === -180 ? across[1].bounds.west === -180 || across[1].bounds.west === 180 : false)

  const morocco = { id: 'morocco', name: 'Morocco', kind: 'country' as const, bounds: { south: 20.7, west: -17.1, north: 35.95, east: -1.0 }, regionId: 'morocco' }
  const grid = gridParts(morocco)
  check('an area without sub-regions becomes a grid of parts that each fit one pack',
    grid.length > 1 && grid.every(part => tileCount(part.bounds) <= 75_000 && tileCount(part.bounds, 13, 13) <= 14_000),
    `${grid.length} parts`)
  check('grid parts keep the routing region and cover the whole area edge to edge',
    grid.every(part => part.regionId === 'morocco') && grid[0].bounds.north === 35.95 && grid[0].bounds.west === -17.1 &&
      grid[grid.length - 1].bounds.south === 20.7 && grid[grid.length - 1].bounds.east === -1)
  check('grid parts are deterministic, so later visits recognise them',
    JSON.stringify(gridParts(morocco)) === JSON.stringify(grid))
  check('an area that fits one pack is not split', gridParts({ ...morocco, bounds: region.bounds }).length === 0)
  const fiji = gridParts({ id: 'fiji', name: 'Fiji', kind: 'country', bounds: { south: -21, west: 176, north: -12, east: -178 } })
  check('grid parts across the antimeridian stay in longitude range',
    fiji.length > 1 && fiji.every(part => part.bounds.west >= -180 && part.bounds.west < 180 && part.bounds.east >= -180 && part.bounds.east <= 180))
  check('grid parts have readable compass names when the grid is small',
    gridParts({ ...morocco, bounds: { south: 30, west: -9, north: 34, east: -4 } }).every(part => !/row/.test(part.name)))

  const partPack = (id: string, name: string, bbox: { south: number; west: number; north: number; east: number }, state: string, done: number) => ({
    id, name, state, bbox, resources: { 'vector-map': mapProgress(done), elevation: mapProgress(done) },
  })
  const countryPacks = decodePacks([
    partPack('p1', 'Map: Aragón', region.bounds, 'complete', 10),
    partPack('p2', 'Map: Cataluña', { south: 40.5, west: 0.1, north: 42.9, east: 3.4 }, 'running', 4),
  ])
  const countryState = areaDownloadState(countryPacks, country!)
  check('a country made of region packs aggregates their progress',
    countryState.covers && countryState.active && !countryState.complete && countryState.packs.length === 2 &&
      countryState.resources['vector-map'].done === 14 && countryState.resources['vector-map'].total === 20)
  check('a country is complete only once every region pack is',
    mapsComplete(decodePacks([
      partPack('p1', 'Map: Aragón', region.bounds, 'complete', 10),
      partPack('p2', 'Map: Cataluña', { south: 40.5, west: 0.1, north: 42.9, east: 3.4 }, 'complete', 10),
    ]), country!) && !areaDownloadState(countryPacks.slice(0, 1), country!).covers)
  const halvedState = areaDownloadState(decodePacks([
    partPack('h1', 'Map: Wide · west', halves[0].bounds, 'complete', 10),
    partPack('h2', 'Map: Wide · east', halves[1].bounds, 'complete', 10),
  ]), { id: 'wide', name: 'Wide', kind: 'region', bounds: { south: 40, west: -4, north: 41, east: 4 } })
  check('a region downloaded in halves is recognised as complete', halvedState.complete && halvedState.packs.length === 2)

  {
    // Whole country too large: expect one queued pack per region, one routing prepare.
    const calls: string[] = []
    const started: string[] = []
    const originalFetch = globalThis.fetch
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input)
      const body = init?.body ? JSON.parse(String(init.body)) as { name?: string; regionId?: string } : {}
      calls.push(url.replace(/^.*\/offline/, ''))
      const reply = (value: unknown, status = 200) => new Response(JSON.stringify(value), { status, headers: { 'Content-Type': 'application/json' } })
      if (url.endsWith('/packs/estimate')) {
        return body.name === 'Map: Spain'
          ? reply({ detail: 'pack exceeds 100000 resources', code: 'pack_too_large' }, 400)
          : reply({ resources: 10, counts: {}, blocked: [], scopes: {} })
      }
      if (url.endsWith('/routing/prepare')) return reply({ enabled: true, ready: false, cached: [], regionId: body.regionId }, 202)
      if (url.endsWith('/packs')) {
        started.push(String(body.name))
        return reply({ id: `${started.length}`.padStart(32, '0'), name: body.name, state: 'queued', resources: {} }, 202)
      }
      return reply({}, 404)
    }) as typeof fetch
    try {
      const runtime = decodeRuntimeConfig({ offline: { enabled: true, routing: '/offline/routing' } })
      const result = await startRegionDownload(runtime, country!)
      check('an oversized country queues one map pack per region',
        started.join(',') === 'Map: Aragón,Map: Cataluña' && result.packs.length === 2 && result.skipped.length === 0, started.join(','))
      check('an oversized country still prepares its single routing extract',
        calls.filter(call => call.endsWith('/routing/prepare')).length === 1 && result.regionId === 'spain')
    } finally {
      globalThis.fetch = originalFetch
    }
  }
  {
    // Storage decisions happen before the routing build starts.
    const run = async (bytesPerPart: number, available: number, refuse = '') => {
      const prepared: string[] = []
      const started: string[] = []
      const originalFetch = globalThis.fetch
      globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input)
        const body = init?.body ? JSON.parse(String(init.body)) as { name?: string; regionId?: string } : {}
        const reply = (value: unknown, status = 200) => new Response(JSON.stringify(value), { status, headers: { 'Content-Type': 'application/json' } })
        if (url.endsWith('/packs/estimate')) {
          return body.name === 'Map: Spain'
            ? reply({ detail: 'pack exceeds 100000 resources', code: 'pack_too_large' }, 400)
            : reply({ resources: 10, genericBytes: bytesPerPart, remainingQuota: available, counts: {}, blocked: [], scopes: {} })
        }
        if (url.endsWith('/routing/prepare')) {
          prepared.push(String(body.regionId))
          return reply({ enabled: true, ready: false, cached: [] }, 202)
        }
        if (url.endsWith('/packs')) {
          if (body.name === refuse) return reply({ detail: 'download would leave less than 64 MiB of free disk space' }, 400)
          started.push(String(body.name))
          return reply({ id: `${started.length}`.padStart(32, '0'), name: body.name, state: 'queued', resources: {} }, 202)
        }
        return reply({}, 404)
      }) as typeof fetch
      try {
        const runtime = decodeRuntimeConfig({ offline: { enabled: true, routing: '/offline/routing' } })
        const result = await startRegionDownload(runtime, country!).catch((reason: Error) => reason)
        return { result, prepared, started }
      } finally {
        globalThis.fetch = originalFetch
      }
    }
    const tooBig = await run(5 * 2 ** 30, 4 * 2 ** 30)
    check('a part that can never fit is refused before routing starts',
      tooBig.result instanceof Error && /largest download/.test(tooBig.result.message) && tooBig.prepared.length === 0 && tooBig.started.length === 0)
    const tight = await run(3 * 2 ** 30, 4 * 2 ** 30)
    check('an overlapping total above free space warns but still downloads',
      !(tight.result instanceof Error) && /may need up to/.test(tight.result.warning ?? '') && tight.started.length === 2)
    const refused = await run(2 ** 20, 4 * 2 ** 30, 'Map: Aragón')
    check('one part refused by the server does not strand the others',
      !(refused.result instanceof Error) && refused.started.join(',') === 'Map: Cataluña' &&
        refused.result.skipped.some(item => item.startsWith('Aragón:')))
  }

  {
    // Morocco: no catalogue regions, so a grid; a second area joins the routing
    // preparation the first one started.
    const estimated: string[] = []
    const started: string[] = []
    let routingRunning = false
    const originalFetch = globalThis.fetch
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input)
      const body = init?.body ? JSON.parse(String(init.body)) as { name?: string; regionId?: string } : {}
      const reply = (value: unknown, status = 200) => new Response(JSON.stringify(value), { status, headers: { 'Content-Type': 'application/json' } })
      if (url.endsWith('/packs/estimate')) {
        estimated.push(String(body.name))
        return reply({ resources: 10, counts: {}, blocked: [], scopes: {} })
      }
      if (url.endsWith('/routing/prepare')) {
        if (routingRunning) return reply({ detail: 'routing data preparation is already running' }, 409)
        routingRunning = true
        return reply({ enabled: true, ready: false, cached: [] }, 202)
      }
      if (url.endsWith('/offline/routing')) {
        return reply({ enabled: true, ready: false, cached: [], ...(routingRunning ? { job: { id: 'r', regionId: 'morocco', state: 'running' } } : {}) })
      }
      if (url.endsWith('/packs')) {
        started.push(String(body.name))
        return reply({ id: `${started.length}`.padStart(32, '0'), name: body.name, state: 'queued', resources: {} }, 202)
      }
      return reply({}, 404)
    }) as typeof fetch
    try {
      const runtime = decodeRuntimeConfig({ offline: { enabled: true, routing: '/offline/routing' } })
      const whole = await startRegionDownload(runtime, morocco)
      check('a country without regions downloads as its grid without trying the whole first',
        !estimated.includes('Map: Morocco') && whole.packs.length === grid.length && started.length === grid.length)
      const one = await startRegionDownload(runtime, grid[0]).catch((reason: Error) => reason)
      check('one area can be downloaded while its region is still preparing routing',
        !(one instanceof Error) && started[started.length - 1] === `Map: ${grid[0].name}`, one instanceof Error ? one.message : '')
    } finally {
      globalThis.fetch = originalFetch
    }
  }

  {
    // Resources download separately; everything together keeps the old request.
    const all = regionalPackRequest(region)
    const mapsOnly = regionalPackRequest(region, ['maps'])
    const terrainAndPlaces = regionalPackRequest(region, ['places', 'terrain'])
    check('all resource groups together keep the original pack request',
      all.name === 'Map: Aragón' && all.layers.join(',') === 'openfreemap' && all.scopes.join(',') === 'elevation,pois,fuel')
    const utrecht = { id: 'utrecht', name: 'Utrecht', kind: 'region' as const, bounds: { south: 51.856, west: 4.791, north: 52.305, east: 5.628 } }
    check('the Spanish fuel snapshot is only requested for areas touching Spain',
      regionalPackRequest(utrecht, ['places']).scopes.join(',') === 'pois' && regionalPackRequest(region, ['places']).scopes.join(',') === 'pois,fuel')
    check('a single resource group asks only for its own layers and scopes',
      mapsOnly.name === 'Maps: Aragón' && mapsOnly.layers.join(',') === 'openfreemap' && mapsOnly.scopes.length === 0 &&
        terrainAndPlaces.name === 'Terrain + Points of interest: Aragón' && terrainAndPlaces.layers.length === 0 &&
        terrainAndPlaces.scopes.join(',') === 'elevation,pois,fuel')
    const groupPacks = decodePacks([
      { id: 'm', name: 'Maps: Aragón', state: 'complete', bbox: region.bounds, resources: { 'vector-map': mapProgress(10) } },
      { id: 't', name: 'Terrain: Aragón', state: 'running', bbox: region.bounds, resources: { elevation: mapProgress(4) } },
      { id: 'p', name: 'Points of interest: Aragón', state: 'complete', detail: 'provider_limits', bbox: region.bounds,
        unavailable: [{ resource: 'water', reason: 'City-sized searches are required' }],
        resources: { 'fuel-stations': { done: 1, total: 1, failed: 0, bytes: 0, items: 3 } } },
    ])
    check('a pack\'s resource groups are read from what it reports',
      packGroups(groupPacks[0]).join(',') === 'maps' && packGroups(groupPacks[1]).join(',') === 'terrain' &&
        packGroups(groupPacks[2]).join(',') === 'places' && packAreaName(groupPacks[2]) === 'Aragón')
    check('each resource group is judged by its own packs',
      areaDownloadState(groupPacks, region, 'maps').complete && !areaDownloadState(groupPacks, region, 'terrain').complete &&
        areaDownloadState(groupPacks, region, 'terrain').active && areaDownloadState(groupPacks, region, 'places').complete &&
        mapsComplete(groupPacks, region))
    check('a terrain-only pack does not make an area\'s maps count as downloaded',
      !mapsComplete(groupPacks.slice(1), region))
    check('finished single-group downloads appear as saved areas, running ones do not',
      savedMapAreas(groupPacks).map(pack => pack.id).join(',') === 'm,p')

    const calls: string[] = []
    const originalFetch = globalThis.fetch
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input)
      calls.push(`${init?.method ?? 'GET'} ${url.replace(/^.*\/offline/, '')}`)
      const body = init?.body ? JSON.parse(String(init.body)) as { name?: string } : {}
      const reply = (value: unknown, status = 200) => new Response(JSON.stringify(value), { status, headers: { 'Content-Type': 'application/json' } })
      if (url.endsWith('/packs/estimate')) return reply({ resources: 10, counts: {}, blocked: [], scopes: {} })
      if (url.endsWith('/routing/prepare')) return reply({ enabled: true, ready: false, cached: [] }, 202)
      if (url.endsWith('/packs')) return reply({ id: '0'.repeat(32), name: body.name, state: 'queued', resources: {} }, 202)
      return reply({}, 404)
    }) as typeof fetch
    try {
      const runtime = decodeRuntimeConfig({ offline: { enabled: true, routing: '/offline/routing' } })
      const city = { id: 'city:1', name: 'Zaragoza', kind: 'city' as const, bounds: { south: 41.6, west: -0.95, north: 41.7, east: -0.8 } }
      const mapsResult = await startRegionDownload(runtime, city, {}, ['maps'])
      check('maps alone need no routing region and prepare no routing',
        !calls.some(call => call.includes('/routing/')) && mapsResult.packs.length === 1 && mapsResult.regionId === undefined, calls.join(' | '))
      calls.length = 0
      const routingResult = await startRegionDownload(runtime, region, {}, ['routing'])
      check('routing alone prepares routing and starts no packs',
        calls.join(' | ') === 'POST /routing/prepare' && routingResult.packs.length === 0, calls.join(' | '))
      // A signed-in user who is not an operator downloads maps for the
      // region but never chooses the server's routing region.
      calls.length = 0
      const user = decodeRuntimeConfig({ offline: { enabled: true, routing: '/offline/routing', operator: false } })
      const userResult = await startRegionDownload(user, region)
      check('a non-operator gets maps and a note, and routing is never prepared',
        !calls.some(call => call.includes('/routing/prepare')) && userResult.packs.length === 1 &&
          userResult.skipped.some(item => item.includes('operator')), calls.join(' | ') + ' ' + userResult.skipped.join(' | '))
      const refused = await startRegionDownload(user, region, {}, ['routing']).catch((reason: Error) => reason)
      check('a non-operator asking for routing alone is told why', refused instanceof Error && refused.message.includes('operator'))
      check('the operator flag defaults to true', runtime.offline?.operator === true && user.offline?.operator === false)
    } finally {
      globalThis.fetch = originalFetch
    }
  }

  {
    const job = (phase: string, extra: Record<string, number>) => ({ id: 'j', regionId: 'morocco', state: 'running', phase, ...extra })
    const view = (phase: string, extra: Record<string, unknown> = {}) => routingJobView(job(phase, extra as Record<string, number>))
    check('every Broom phase maps to one of the four routing steps',
      ['region', 'index', 'pbf'].every(phase => view(phase).step === 0) && ['planning', 'elevation'].every(phase => view(phase).step === 1) &&
        view('build').step === 2 && view('warmup').step === 3 && routingJobView(undefined).step === -1)
    check('road data shows bytes and is measured',
      view('pbf', { done: 512 * 1024 * 1024, total: 1024 * 1024 * 1024 }).detail === 'Downloading road data · 512 MiB of 1.00 GiB' &&
        view('pbf', { done: 1, total: 2 }).fraction === 0.5)
    check('terrain counts tiles, not the current file',
      view('elevation', { done: 999, total: 1000, completedItems: 20, itemsTotal: 40, itemsDownloaded: 15, itemsReused: 5 }).fraction === 0.5 &&
        /20 of 40 tiles \(15 new, 5 reused\)/.test(view('elevation', { completedItems: 20, itemsTotal: 40, itemsDownloaded: 15, itemsReused: 5 }).detail))
    check('unmeasured build stages show liveness in plain words, never a bar',
      view('build', { stage: 'partition', elapsedSeconds: 80 }).fraction === null &&
        view('build', { stage: 'partition', elapsedSeconds: 80 }).detail === 'Partitioning the graph · 1m 20s' &&
        view('build', { stage: 'pbf-node-index', done: 3, total: 4 }).detail === 'Indexing road nodes · 75%' &&
        view('build', { stage: 'something-new' }).detail === 'Building the routing graph')
    check('retries are explained, not shown as progress',
      view('pbf', { retrying: true, retrySeconds: 4.2, attempt: 2 } as never).detail === 'Connection problem · retrying in 5s (attempt 2)')
  }
  {
    const parts = gridParts(morocco)
    const pack = (id: string, name: string, bounds: typeof morocco.bounds, state: string, done: number, resources = ['vector-map']) => ({
      id, name, state, bbox: bounds, resources: Object.fromEntries(resources.map(kind => [kind, { done, total: 10, failed: 0, bytes: 0, items: 0 }])),
    })
    const morePacks = decodePacks([
      pack('a', `Maps: ${parts[0].name}`, parts[0].bounds, 'complete', 10),
      pack('b', `Maps: ${parts[1].name}`, parts[1].bounds, 'running', 4),
      pack('c', `Maps: ${parts[2].name}`, parts[2].bounds, 'queued', 0),
      pack('d', `Terrain: ${parts[0].name}`, parts[0].bounds, 'complete', 10, ['elevation']),
    ])
    check('each part reports its own state per resource',
      groupStatus(morePacks, parts[0], 'maps').state === 'done' && groupStatus(morePacks, parts[1], 'maps').state === 'running' &&
        groupStatus(morePacks, parts[1], 'maps').fraction === 0.4 && groupStatus(morePacks, parts[2], 'maps').state === 'queued' &&
        groupStatus(morePacks, parts[3], 'maps').state === 'none' && groupStatus(morePacks, parts[0], 'terrain').state === 'done' &&
        groupStatus(morePacks, parts[1], 'terrain').state === 'none')
    const running = groupStatus(morePacks, parts[1], 'maps')
    check('a running group says what its percentage is made of',
      running.done === 4 && running.total === 10 && running.bytes === 0)
    const stoppedPacks = decodePacks([
      { ...pack('s', `Maps: ${parts[0].name}`, parts[0].bounds, 'incomplete', 6), detail: 'cancelled', done: 6, total: 10 },
      { ...pack('f', `Maps: ${parts[1].name}`, parts[1].bounds, 'incomplete', 10), detail: 'resource_failures',
        resources: { 'vector-map': { done: 10, total: 10, failed: 2, bytes: 0, items: 0, error: 'upstream temporarily unavailable' } } },
    ])
    check('a stopped download is reported as stopped, not failed',
      groupStatus(stoppedPacks, parts[0], 'maps').state === 'stopped' && packWasStopped(stoppedPacks[0]) &&
        /^Stopped at 6 of 10 resources/.test(packFailure(stoppedPacks[0])) && !/Could not/.test(packFailure(stoppedPacks[0])))
    check('a failed resource carries its reason',
      groupStatus(stoppedPacks, parts[1], 'maps').state === 'failed' &&
        packFailure(stoppedPacks[1]) === 'Could not finish vector maps (upstream temporarily unavailable). Download again to retry the missing resources.')
    const retried = decodePacks([
      { ...pack('old', `Map: ${parts[0].name}`, parts[0].bounds, 'incomplete', 10, ['vector-map', 'campsites']), detail: 'resource_failures',
        resources: { 'vector-map': { done: 10, total: 10, failed: 0, bytes: 0, items: 0 }, campsites: { done: 1, total: 1, failed: 1, bytes: 0, items: 0 } } },
      { ...pack('new', `Points of interest: ${parts[0].name}`, parts[0].bounds, 'complete', 1, ['campsites']),
        resources: { campsites: { done: 1, total: 1, failed: 0, bytes: 869, items: 0 } } },
    ])
    check('a retried group is done, and the old pack no longer blames the groups that finished',
      groupStatus(retried, parts[0], 'places').state === 'done' && groupStatus(retried, parts[0], 'maps').state === 'done' &&
        areaDownloadState(retried, parts[0], 'maps').failed === undefined && areaDownloadState(retried, parts[0], 'places').failed === undefined)
    check('grid parts get compass names up to five rows and columns',
      gridLabel(0, 3, 0, 5) === 'north-far west' && gridLabel(1, 3, 2, 5) === 'centre' && gridLabel(1, 2, 1, 2) === 'south-east' &&
        gridLabel(1, 3, 0, 1) === 'central' && gridLabel(0, 6, 0, 6) === 'row 1 of 6, column 1 of 6')
    check('catalogue ids read as names when the catalogue has none',
      regionIdName('us/district-of-columbia') === 'District of Columbia' && regionIdName('castilla-y-leon') === 'Castilla y Leon')
    check('routing build notes are explained, not hidden',
      /Skipped 11 restrictions/.test(routingDiagnosticsText({ id: 'j', regionId: 'r', state: 'complete', diagnostics: [{ Code: 'malformed-restrictions', Count: 9 }, { Code: 'unmapped-restrictions', Count: 2 }] }) ?? '') &&
        routingDiagnosticsText({ id: 'j', regionId: 'r', state: 'complete' }) === null)
    const mapsProgress = partsProgress(morePacks, parts, 'maps')
    check('a country counts its parts per resource',
      mapsProgress.done === 1 && mapsProgress.active === 2 && mapsProgress.total === parts.length &&
        partsProgress(morePacks, parts, 'terrain').done === 1)
  }

  check('routing jobs count as active only while queued or running',
    routingJobActive({ job: { id: 'j', regionId: 'r', state: 'running' } } as never) &&
      !routingJobActive({ job: { id: 'j', regionId: 'r', state: 'failed' } } as never) && !routingJobActive(null))

  const estimate = decodePackEstimate({
    estimatedBytes: 2048,
    remainingQuota: 4096,
    counts: { elevation: 12 },
    blocked: [{ layer: 'satellite', resource: 'vector-map', reason: 'provider unavailable' }],
  })
  check('pack estimate decoder accepts backend byte and quota field names',
    estimate.bytes === 2048 && estimate.quotaRemaining === 4096)
  check('pack estimate decoder preserves blocked-provider details',
    estimate.blocked[0]?.layer === 'satellite' && estimate.blocked[0]?.resource === 'vector-map' &&
      estimate.blocked[0]?.reason === 'provider unavailable' && estimate.counts.elevation === 12)

  const packs = decodePacks([{
    id: 'pack-1', state: 'complete', done: 1, total: 1,
    bbox: { south: 41, west: 179, north: 42, east: -179 },
    resources: { water: { done: 1, total: 1, failed: 0, bytes: 42, items: 3 } },
  }])
  check('pack summaries preserve per-resource progress and item counts',
    packs[0]?.resources.water?.done === 1 && packs[0]?.resources.water?.bytes === 42 &&
      packs[0]?.resources.water?.items === 3)
  check('legacy pack summaries do not invent transfer counts or whole-region coverage',
    packs[0]?.resources.water?.reused === undefined && packs[0]?.resources.water?.downloaded === undefined && packs[0]?.coverageKind === undefined)
  const transferPack = decodePacks([{
    id: 'transfer', state: 'running', coverageKind: 'region',
    resources: { 'vector-map': { done: 5, total: 10, failed: 0, bytes: 0, reused: 3, downloaded: 1, revalidated: 1 } },
  }])[0]
  check('pack decoding distinguishes cached tiles, downloaded bodies and online revalidation independently of bytes',
    transferPack?.coverageKind === 'region' && transferPack.resources['vector-map']?.reused === 3 &&
    transferPack.resources['vector-map']?.downloaded === 1 && transferPack.resources['vector-map']?.revalidated === 1)
  check('pack summaries preserve validated antimeridian area bounds',
    (packs[0] as { bbox?: { south: number; west: number; north: number; east: number } })?.bbox?.west === 179 &&
      (packs[0] as { bbox?: { south: number; west: number; north: number; east: number } })?.bbox?.east === -179)
  const malformedPack = decodePacks([{
    id: 'pack-2', state: 'complete', bbox: { south: -90, west: -1, north: 42, east: 0 }, resources: {},
  }])[0] as { bbox?: unknown }
  check('pack summaries discard malformed area bounds', malformedPack.bbox === undefined)
}

/* -- Access, track spans and fuel range ------------------------------ */

console.log(`\nAccess and fuel range checks\n${'='.repeat(78)}`)

{
  check('motorcycle tag beats a general access=no',
    classifyAccess({ highway: 'track', access: 'no', motorcycle: 'yes' }).id === 'open')
  check('motor_vehicle=forestry is restricted and names its tag',
    classifyAccess({ highway: 'track', motor_vehicle: 'forestry' }).tag === 'motor_vehicle=forestry' &&
      classifyAccess({ highway: 'track', motor_vehicle: 'forestry' }).id === 'restricted')
  check('access=private is private', classifyAccess({ highway: 'service', access: 'private' }).id === 'private')
  check('vehicle=no closes the way to motorcycles', classifyAccess({ highway: 'track', vehicle: 'no' }).id === 'closed')
  check('an untagged track is untagged, never open', classifyAccess({ highway: 'track' }).id === 'untagged')
  check('an untagged path is flagged for its motor-vehicle default', classifyAccess({ highway: 'path' }).id === 'path')
  check('access=yes on a path is not motor permission', classifyAccess({ highway: 'footway', access: 'yes' }).id === 'path')
  check('motor_vehicle=yes on a path is permission', classifyAccess({ highway: 'path', motor_vehicle: 'yes' }).id === 'open')
  check('an unmatched stretch is unknown', classifyAccess(null).id === 'unknown')
  check('an unrecognised lookup value is unknown, not open', classifyAccess({ highway: 'track', access: 'unknown' }).id === 'unknown')

  const cum = [0, 1, 2, 3, 4]
  const report = accessReport(locateSegmentRoads([
    { highway: 'tertiary' },
    { highway: 'track', motor_vehicle: 'forestry' },
    { highway: 'track', motor_vehicle: 'forestry' },
    null,
  ]), cum)
  check('adjacent restricted segments merge into one stretch',
    report.stretches.length === 1 && report.stretches[0].startKm === 1 && report.stretches[0].endKm === 3 &&
      report.stretches[0].startIndex === 1 && report.stretches[0].endIndex === 3)
  check('access km split covers the whole track without assuming legality',
    report.totalKm === 4 && report.km.untagged === 1 && report.km.restricted === 2 && report.km.unknown === 1 && report.km.open === undefined)

  const fractional = accessReport([
    { startIndex: 0, startFraction: 0.5, endIndex: 2, endFraction: 0.25, road: { highway: 'service', access: 'private' } },
  ], cum)
  check('track-span fractions place warnings between points',
    fractional.stretches[0].startKm === 0.5 && fractional.stretches[0].endKm === 2.25 && fractional.stretches[0].endIndex === 3)
}

{
  const runtime = decodeRuntimeConfig({ services: { broomAnnotate: '/routing/broom/annotate' } }, 'https://backend.example.test')
  const coordinates = [{ lat: 42, lon: 1 }, { lat: 42, lon: 1.001 }, { lat: 42, lon: 1.002 }, { lat: 42, lon: 1.003 }]
  const result = await annotateTrack(coordinates, undefined, {
    runtime,
    fetcher: async () => new Response(JSON.stringify({ schemaVersion: 1, distanceMeters: 300, surfaces: [
      { surface: 'asphalt', distanceMeters: 150 }, { surface: '', distanceMeters: 150 },
    ], spans: [
      { start: { index: 0, fraction: 0 }, end: { index: 1, fraction: 0.4 }, distanceMeters: 150, matched: true, surface: 'asphalt', road: { highway: 'service', access: 'private' } },
      { start: { index: 1, fraction: 0.4 }, end: { index: 3, fraction: 0 }, distanceMeters: 150, matched: false, surface: 'gravel', road: { access: 'no' } },
    ] })),
  })
  check('unmatched spans carry neither surface nor tags', result.spans[1].surface === 'unknown' && result.spans[1].road === null)
  check('loaded-track segments take the surface covering most of them',
    segmentSurfaces(result.spans, coordinates.length).join(',') === 'paved,unknown,unknown')
  const legacy = await annotateTrack(coordinates, undefined, {
    runtime,
    fetcher: async () => new Response(JSON.stringify({ schemaVersion: 1, distanceMeters: 300, surfaces: [{ surface: 'asphalt', distanceMeters: 300 }] })),
  })
  check('a backend without spans still yields the surface summary', legacy.spans.length === 0 && legacy.summary.totalKm > 0)
  let rejected = false
  try {
    await annotateTrack(coordinates, undefined, {
      runtime,
      fetcher: async () => new Response(JSON.stringify({ schemaVersion: 1, distanceMeters: 300, surfaces: [{ surface: '', distanceMeters: 300 }],
        spans: [{ start: { index: 9, fraction: 0 }, end: { index: 10, fraction: 0 }, matched: false }] })),
    })
  } catch { rejected = true }
  check('spans outside the track are rejected', rejected)
}

{
  const settings = { rangeKm: 200, reservePct: 25 }
  const at = (km: number, id: string) => ({ km, offsetM: 0, station: { id, lat: 0, lon: 0 } })
  const plan = planFuelRange(500, [at(100, 'a'), at(260, 'b')], settings)
  check('usable range subtracts the reserve', plan.usableKm === 150)
  check('a leg beyond usable range but within the tank is a reserve warning',
    plan.warnings[0]?.status === 'reserve' && plan.warnings[0].fromKm === 100 && plan.warnings[0].atKm === 250)
  check('a leg beyond the full tank runs dry after the last station',
    plan.warnings[1]?.status === 'dry' && plan.warnings[1].from?.station.id === 'b' && plan.warnings[1].to === null &&
      plan.warnings[1].atKm === 460)
  check('legs within usable range raise no warning', plan.warnings.length === 2 && plan.longestLegKm === 240)
  check('the start is assumed full: a first station inside range is fine',
    planFuelRange(120, [at(90, 'a')], settings).warnings.length === 0)
  check('nonsense settings fall back to defaults',
    normalizeFuelRange({ rangeKm: -5, reservePct: Number.NaN }).rangeKm === 250 && normalizeFuelRange({ reservePct: 200 }).reservePct === 90)

  const line = [0, 1, 2, 3, 4, 5, 6].map(i => ({ lat: 42, lon: 1 + i * 0.01 }))
  const lineKm = cumulativeDistanceKm(line)
  const station = { id: 's', lat: 42.001, lon: 1.02 }
  const outAndBack = [...line, ...[...line].reverse().slice(1)]
  const stops = fuelStopsAlong(line, lineKm, [station, { id: 'far', lat: 43, lon: 1 }], 500)
  check('stations are placed at their closest track point inside the corridor',
    stops.length === 1 && stops[0].km === lineKm[2] && stops[0].offsetM < 200)
  check('an out-and-back passes a station twice',
    fuelStopsAlong(outAndBack, cumulativeDistanceKm(outAndBack), [station], 500).length === 2)
}

/* -- What's around a route point -------------------------------------- */

console.log(`\nNearby search checks\n${'='.repeat(78)}`)

{
  const a = aroundSearchArea({ lat: 42.571, lon: -0.551 }, 10)
  const b = aroundSearchArea({ lat: 42.574, lon: -0.548 }, 10)
  check('nearby points snap to the identical search area, so the backend cache answers',
    JSON.stringify(a) === JSON.stringify(b))
  const r = 10 / 111.195
  check('the snapped area still contains the whole circle',
    a.south <= 42.571 - r && a.north >= 42.571 + r && a.west < -0.551 - r && a.east > -0.551 + r)
  const big = aroundSearchArea({ lat: 42.57, lon: -0.55 }, 30)
  check('a 30 km search stays inside the backend around limit',
    (big.north - big.south) * 111.195 < 80 && (big.east - big.west) * 111.195 * Math.cos(42.57 * Math.PI / 180) < 80)

  check('springs, water points and fountains are water', classifyAround({ natural: 'spring' }) === 'water' &&
    classifyAround({ amenity: 'water_point' }) === 'water' && classifyAround({ amenity: 'drinking_water' }) === 'water')
  check('bus shelters are not huts', classifyAround({ amenity: 'shelter', shelter_type: 'public_transport' }) === null &&
    classifyAround({ amenity: 'shelter', shelter_type: 'basic_hut' }) === 'hut')
  check('a spring is not called drinkable unless tagged',
    aroundFacts({ natural: 'spring' }, 'water').find(f => f.label === 'Drinkable')?.value === 'not stated' &&
      aroundFacts({ natural: 'spring', drinking_water: 'no' }, 'water').find(f => f.label === 'Drinkable')?.value === 'no')
  check('hut access and season are surfaced',
    aroundFacts({ tourism: 'wilderness_hut', access: 'private', seasonal: 'summer' }, 'hut').map(f => f.label).join(',') === 'Access,Seasonal')

  const runtime = decodeRuntimeConfig({ services: { pois: '/pois/search' } }, 'https://backend.example.test')
  const bodies: string[] = []
  const element = (id: number, lat: number, lon: number, tags: Record<string, string>) => ({ type: 'node', id, lat, lon, tags })
  const fetcher = async (_url: RequestInfo | URL, init?: RequestInit) => {
    bodies.push(String(init?.body))
    return new Response(JSON.stringify({ elements: [
      element(1, 42.571, -0.551, { natural: 'spring', name: 'Fuente' }),
      element(2, 42.62, -0.551, { tourism: 'alpine_hut' }),
      element(3, 42.70, -0.551, { amenity: 'fuel' }),
      element(4, 42.572, -0.551, { amenity: 'bench' }),
    ] }), { headers: { 'Content-Type': 'application/json' } })
  }
  const cache = new AroundAreaCache()
  const first = await searchAround({ lat: 42.57, lon: -0.551 }, 10, cache, undefined, { runtime, fetcher })
  check('one union request goes to the backend as kind "around"',
    bodies.length === 1 && JSON.parse(bodies[0]).kind === 'around')
  check('results are filtered to the radius, classified and sorted by distance',
    first.pois.map(p => p.id).join(',') === 'node/1,node/2' && first.pois[0].category === 'water')
  const smaller = await searchAround({ lat: 42.57, lon: -0.551 }, 5, cache, undefined, { runtime, fetcher })
  check('a smaller radius is answered from the session without a request',
    bodies.length === 1 && smaller.reused && smaller.pois.map(p => p.id).join(',') === 'node/1')
  await searchAround({ lat: 42.574, lon: -0.548 }, 10, cache, undefined, { runtime, fetcher })
  check('a nearby point reuses the same area without a request', bodies.length === 1)
  await searchAround({ lat: 42.57, lon: -0.551 }, 30, cache, undefined, { runtime, fetcher })
  check('a larger radius fetches its larger area once', bodies.length === 2)

  const truncatedCache = new AroundAreaCache()
  let calls = 0
  const full = async () => {
    calls++
    return new Response(JSON.stringify({ elements: Array.from({ length: 1500 }, (_, i) => element(i, 42.57, -0.551, { amenity: 'drinking_water' })) }))
  }
  const capped = await searchAround({ lat: 42.57, lon: -0.551 }, 30, truncatedCache, undefined, { runtime, fetcher: full })
  await searchAround({ lat: 42.57, lon: -0.551 }, 5, truncatedCache, undefined, { runtime, fetcher: full })
  check('a capped reply is flagged and never stands in for a smaller search', capped.truncated && calls === 2)

  const route = [{ lat: 42, lon: 1 }, { lat: 42, lon: 1.02 }, { lat: 42.02, lon: 1.02 }]
  const routeKm = cumulativeDistanceKm(route)
  const offsets = routeOffsets([
    { id: 'verge', lat: 42.0009, lon: 1.01 },
    { id: 'corner', lat: 42.01, lon: 1.03 },
  ], route, routeKm)
  const verge = offsets.get('verge')!
  const corner = offsets.get('corner')!
  check('a place beside the first leg is ~100 m off route halfway along it',
    Math.abs(verge.offsetM - 100) < 2 && Math.abs(verge.atKm - routeKm[1] / 2) < 0.01)
  check('a place beside the second leg is placed on that leg',
    Math.abs(corner.offsetM - 826) < 5 && Math.abs(corner.atKm - (routeKm[1] + (routeKm[2] - routeKm[1]) / 2)) < 0.01)
  check('no route means no offsets', routeOffsets([{ id: 'x', lat: 42, lon: 1 }], [], []).size === 0)
}

/* -- Surface classification and chunking ---------------------------- */

console.log(`\nSurface checks\n${'='.repeat(78)}`)

{
  const runtime = decodeRuntimeConfig({ services: { broomAnnotate: '/routing/broom/annotate' } }, 'https://backend.example.test')
  const coordinates = [{ lat: 42, lon: 1, elevation: 99 }, { lat: 42, lon: 1.001, elevation: 100 }]
  const original = JSON.stringify(coordinates)
  let requestBody = ''
  const summary = await annotateTrackSurface(coordinates, undefined, {
    runtime,
    fetcher: async (url, init) => {
      check('track annotation uses the authoritative backend', String(url) === 'https://backend.example.test/routing/broom/annotate')
      requestBody = String(init?.body)
      return new Response(JSON.stringify({ schemaVersion: 1, distanceMeters: 1000, surfaces: [
        { surface: 'asphalt', distanceMeters: 200 },
        { surface: 'gravel', distanceMeters: 300 },
        { surface: 'fine_gravel', distanceMeters: 100 },
        { surface: '', distanceMeters: 300 },
        { surface: 'unsupported', distanceMeters: 100 },
      ] }))
    },
  })
  check('annotation does not edit coordinates or upload elevation', JSON.stringify(coordinates) === original && !requestBody.includes('elevation'))
  check('track spans aggregate by surface class and original distance', Math.abs(summary.totalKm - 1) < 1e-9 && Math.abs(summary.unpavedFraction - 0.4) < 1e-9)
  check('uncertain and unsupported surfaces stay in the denominator', Math.abs(summary.unknownKm - 0.4) < 1e-9)
  for (const payload of [
    { schemaVersion: 1, distanceMeters: 1000, surfaces: [{ surface: 'gravel', distanceMeters: 500 }] },
    { schemaVersion: 1, distanceMeters: 1000, surfaces: [{ surface: 'gravel', distanceMeters: -1000 }] },
    { schemaVersion: 1, distanceMeters: 1000, surfaces: [null] },
  ]) {
    let rejected = false
    try {
      await annotateTrackSurface(coordinates, undefined, { runtime, fetcher: async () => new Response(JSON.stringify(payload)) })
    } catch { rejected = true }
    check('invalid or incomplete track surface distances are rejected', rejected)
  }
}

{
  check('asphalt is sealed road', classifySurface('asphalt') === 'paved')
  check('legacy provider enums are not guessed as OSM tags', classifySurface('paved_rough') === 'unknown')
  check('gravel groups with compacted', classifySurface('gravel') === 'compacted')
  check('dirt stays its own class', classifySurface('dirt') === 'dirt')
  check('an untagged edge is unknown, not paved', classifySurface(undefined) === 'unknown')
  check('an unrecognised value is unknown', classifySurface('cobblestone_ish') === 'unknown')

  // Distance weighting: two long sealed segments against six short dirt ones.
  // Counting segments would call this route mostly dirt; it is not.
  const line: { lat: number; lon: number }[] = [{ lat: 41.6, lon: -0.9 }]
  const push = (dLat: number) => line.push({ lat: line[line.length - 1].lat + dLat, lon: -0.9 })
  push(0.09); push(0.09)                                   // two long paved
  for (let i = 0; i < 6; i++) push(0.003)                   // six short dirt
  const cum = cumulativeDistanceKm(line)
  const segs = ['paved', 'paved', 'dirt', 'dirt', 'dirt', 'dirt', 'dirt', 'dirt'] as const
  const summary = summarizeSurface([...segs], cum)

  const pavedKm = summary.shares.find(s => s.id === 'paved')?.km ?? 0
  const dirtKm = summary.shares.find(s => s.id === 'dirt')?.km ?? 0
  check('surface shares are weighted by distance, not segment count',
    pavedKm > dirtKm * 5, `paved ${pavedKm.toFixed(2)} km vs dirt ${dirtKm.toFixed(2)} km`)
  check('shares are ordered longest first', summary.shares[0].id === 'paved')
  check('fractions sum to 1',
    Math.abs(summary.shares.reduce((s, x) => s + x.fraction, 0) - 1) < 1e-9)
  check('unpaved distance counts dirt only',
    Math.abs(summary.unpavedKm - dirtKm) < 1e-9)
  check('summary total matches the route length',
    Math.abs(summary.totalKm - cum[cum.length - 1]) < 1e-9)

  // Unknown must not be laundered into either side of the paved split.
  const unknownSummary = summarizeSurface(['paved', 'unknown'], cumulativeDistanceKm(line.slice(0, 3)))
  check('unknown distance is reported separately', unknownSummary.unknownKm > 0)
  check('unknown is not counted as unpaved', unknownSummary.unpavedKm === 0)
  check('unknown is not counted as paved either',
    (unknownSummary.shares.find(s => s.id === 'paved')?.fraction ?? 0) < 0.9)

  console.log(
    `  distance weighting: paved ${pavedKm.toFixed(1)} km / dirt ${dirtKm.toFixed(1)} km ` +
      `→ ${(summary.unpavedFraction * 100).toFixed(0)}% unpaved`,
  )
}

{
  const exported = buildGPX({
    name: 'Elevation provenance',
    coordinates: [
      { lat: 41, lon: -1, elevation: 100 },
      { lat: 41.1, lon: -1, elevation: 110, elevationInterpolated: true },
      { lat: 41.2, lon: -1 },
    ],
    time: '2026-09-11T00:00:00Z',
  })
  check('GPX export omits interpolated route heights',
    (exported.match(/<ele>/g) ?? []).length === 1 && exported.includes('<ele>100.00</ele>') && !exported.includes('110.00'))

  const refreshed = withElevations({
    name: 'Elevation refresh',
    filename: 'elevation-refresh.gpx',
    coordinates: [{ lat: 41, lon: -1 }, { lat: 41.1, lon: -1 }, { lat: 41.2, lon: -1 }],
    elevations: [null, null, null],
    waypoints: [],
  }, [100, 110, null], [false, true, undefined])
  check('terrain refresh preserves per-point interpolation provenance',
    refreshed.coordinates[0].elevationInterpolated === false &&
      refreshed.coordinates[1].elevationInterpolated === true &&
      refreshed.coordinates[2].elevationInterpolated === undefined)
}

/* -- Joining tracks ---------------------------------------------------- */

{
  console.log('\nJoining tracks')
  const stamp = (hour: number, i: number) => `2026-05-01T${String(hour).padStart(2, '0')}:00:${String(i).padStart(2, '0')}Z`
  const line = (name: string, lat: number, hour: number | null, elevation?: number): Track => {
    const coordinates = Array.from({ length: 10 }, (_, i) => ({
      lat: lat + i / 1000, lon: 1, elevation, time: hour === null ? undefined : stamp(hour, i),
    }))
    return {
      name, filename: `${name}.gpx`, coordinates, elevations: coordinates.map(c => c.elevation ?? null),
      waypoints: [{ lat, lon: 1, name: 'Start' }], time: coordinates[0].time,
    }
  }
  const whole = line('whole', 42, 8, 500)
  const [head, tail] = splitTrack(whole, 4)
  const rejoined = joinTracks(head, { ...tail, waypoints: head.waypoints })
  check('splitting then joining restores the track exactly',
    JSON.stringify(rejoined.track.coordinates) === JSON.stringify(whole.coordinates) && rejoined.gapKm === 0 && !rejoined.timesDropped)
  check('waypoints shared by both parts are kept once', rejoined.track.waypoints.length === 1)

  const a = line('a', 42, 8, 500)
  const b = line('b', 42.02, 10)
  const joined = joinTracks(a, b)
  const expected = calculateDistance(a.coordinates) + calculateDistance(b.coordinates) + joined.gapKm
  check('a gap is measured and is part of the distance',
    joined.gapKm > 1.2 && joined.gapKm < 1.25 && Math.abs(calculateDistance(joined.track.coordinates) - expected) < 1e-9)
  check('a join keeps the first file and stays in step with its elevations',
    joined.track.filename === 'a.gpx' && joined.track.elevations.length === 20 && joined.track.elevations[10] === null)
  check('consecutive recordings keep their times', !joined.timesDropped && joined.track.coordinates[19].time === stamp(10, 9))
  for (const [label, first, second] of [
    ['backwards', b, a], ['half-timed', a, line('c', 42.02, null)], ['half-timed, untimed first', line('c', 42.02, null), a],
  ] as const) {
    const result = joinTracks(first, second)
    check(`${label} times are removed, not turned into nonsense speeds`,
      result.timesDropped && calculateTimeStats(result.track.coordinates) === null && result.track.time === undefined)
  }
  check('the join message names the gap', describeJoin(joined).includes('1.2 km') && !describeJoin(rejoined).includes('gap'))
}

/* -- Roughness --------------------------------------------------------- */

{
  console.log('\nRoughness')
  const summary = summarizeRoughness(locateSegmentRoads([
    { highway: 'track', smoothness: 'very_horrible', tracktype: 'grade4' },
    { highway: 'track', tracktype: 'grade2' },
    { highway: 'residential', smoothness: 'good' },
    { highway: 'track', smoothness: 'invented' },
    null,
  ]), [0, 1, 3, 6, 10, 15])
  const km = (id: string) => summary.smoothness.find(s => s.id === id)?.km ?? 0
  check('smoothness is distance-weighted', km('horrible') === 1 && km('smooth') === 3 && summary.totalKm === 15)
  check('a track grade never becomes a smoothness, nor an unknown value a guess',
    km('unknown') === 11 && summary.smoothnessKm === 4)
  check('track grades are totalled on their own', summary.gradedKm === 3 && summary.grades.map(g => g.id).join() === 'grade2,grade4')
  const partial = summarizeRoughness([
    { startIndex: 0, startFraction: 0.5, endIndex: 1, endFraction: 0.25, road: { smoothness: 'bad' } },
  ], [0, 2, 6])
  check('roughness spans use partial segments', partial.totalKm === 2)
}

/* -- Ride mode --------------------------------------------------------- */

{
  console.log('\nFollowing a route')
  const KM = 1 / 111.195
  const fix = (lat: number, lon: number, time: number, extra = {}) => ({ lat, lon, time, accuracyM: 5, ...extra })
  const north = Array.from({ length: 101 }, (_, i) => ({ lat: 42 + (i / 10) * KM, lon: 1, elevation: 500 + i * 2 }))
  const straight = followRoute(north)!
  const lonM = (m: number) => m / (111195 * Math.cos((42 * Math.PI) / 180))

  let state = initialFollow()
  let worst = 0
  for (let i = 0; i <= 500; i++) {
    // 20 m steps with ±8 m of sideways noise.
    state = advanceFollow(state, straight, fix(42 + i * 0.02 * KM, 1 + lonM(i % 2 ? 8 : -8), i * 1000 + 1))
    worst = Math.max(worst, Math.abs(state.km - i * 0.02))
  }
  check('progress tracks the position within metres', worst < 0.005, `worst ${(worst * 1000).toFixed(1)} m`)
  check('noise alone never leaves the route', state.joined && !state.offRoute)

  const ahead = routeAhead(straight, 4)
  check('remaining distance and climb are measured from here',
    Math.abs(ahead.remainingKm - 6) < 0.01 && Math.abs(ahead.climbM! - 120) < 3 && !ahead.climbPartial, `${ahead.climbM}`)
  check('missing elevation gives no climb figure, not zero',
    routeAhead(followRoute(north.map(({ lat, lon }) => ({ lat, lon })))!, 4).climbM === null)
  check('partly missing elevation is marked as partial',
    routeAhead(followRoute(north.map((p, i) => i > 80 ? { lat: p.lat, lon: p.lon } : p))!, 4).climbPartial)

  let turn = advanceFollow(initialFollow(), straight, fix(42 + 3 * KM, 1, 1))
  const seen: boolean[] = []
  for (let i = 1; i <= 5; i++) {
    turn = advanceFollow(turn, straight, fix(42 + 3 * KM, 1 + lonM(i * 60), 1 + i * 1000))
    seen.push(turn.offRoute)
  }
  check('a wrong turn is reported after three fixes, not one', seen.join() === 'false,false,true,true,true', seen.join())
  check('progress holds where the route was left', Math.abs(turn.km - 3) < 0.01 && Math.abs(turn.offsetM! - 300) < 3)
  turn = advanceFollow(turn, straight, fix(42 + 5 * KM, 1 + lonM(10), 99_000))
  check('rejoining further on picks up there at once', !turn.offRoute && Math.abs(turn.km - 5) < 0.01)
  const spike = advanceFollow(advanceFollow(turn, straight, fix(42 + 5 * KM, 1 + lonM(400), 100_000)), straight, fix(42 + 5.02 * KM, 1, 101_000))
  check('one bad fix raises nothing', !spike.offRoute && spike.strikes === 0)
  check('a vague fix is ignored', advanceFollow(turn, straight, fix(43, 1, 200_000, { accuracyM: 400 })) === turn)

  let approach = initialFollow()
  for (let i = 0; i < 6; i++) approach = advanceFollow(approach, straight, fix(41.9 + i * 0.001, 1, 1 + i * 1000))
  check('riding to the start is not off route', !approach.joined && !approach.offRoute && approach.offsetM! > 10_000)

  // 5 km out and back along the same road.
  const out = north.slice(0, 51)
  const back = followRoute([...out, ...out.slice(0, -1).reverse()])!
  let there = initialFollow()
  let outWorst = 0
  for (let i = 0; i <= 500; i++) {
    const km = i * 0.02
    const heading = km < 5 ? 0 : 180
    there = advanceFollow(there, back, fix(42 + (km <= 5 ? km : 10 - km) * KM, 1 + lonM(i % 3), i * 1000 + 1, { speedKmh: 40, bearing: heading }))
    outWorst = Math.max(outWorst, Math.abs(there.km - km))
  }
  check('an out and back keeps its direction through the turn', outWorst < 0.06, `worst ${(outWorst * 1000).toFixed(0)} m`)
  let silent = initialFollow()
  for (let i = 0; i <= 500; i++) {
    const km = i * 0.02
    silent = advanceFollow(silent, back, fix(42 + (km <= 5 ? km : 10 - km) * KM, 1, i * 1000 + 1))
  }
  check('the same holds when the phone reports no bearing', Math.abs(silent.km - 10) < 0.06, `${silent.km}`)

  const ring = Array.from({ length: 201 }, (_, i) => ({
    lat: 42 + 2 * KM * Math.sin((i / 100) * Math.PI), lon: 1 + (2 * KM / Math.cos(42 * Math.PI / 180)) * (1 - Math.cos((i / 100) * Math.PI)),
  }))
  const loop = followRoute(ring)!
  check('a loop starts at its start, not its end', matchRoute(loop, fix(42, 1, 1), null).km < 0.05)
  check('a loop finishes at its end', matchRoute(loop, fix(42, 1, 1), loop.totalKm - 0.1).km > loop.totalKm - 0.05)

  const stops = [{ km: 2 }, { km: 7 }]
  check('the next stop is the next one ahead',
    nextStop(stops, 1)?.km === 2 && nextStop(stops, 2.5)?.km === 7 && nextStop(stops, 8) === null)

  console.log('\nRecorded rides')
  const point = (t: number, lat: number, ele?: number) => ({ t, lat, lon: 1, acc: 4, ...(ele === undefined ? {} : { ele }) })
  const segments = rideSegments([
    { seg: 1 }, point(1_000_000, 42, 500), point(1_060_000, 42 + KM), point(1_120_000, 42 + 2 * KM),
    { seg: 2 }, point(5_000_000, 43),
    { seg: 3 }, point(9_000_000, 44), point(9_060_000, 44 + KM),
  ])
  const totals = rideTotals(segments)
  check('unrecorded ground between segments is never counted',
    segments.length === 2 && Math.abs(totals.km - 3) < 0.001 && totals.movingSeconds === 180, JSON.stringify(totals))
  check('a recorded point without a sea-level height has no elevation',
    segments[0][0].elevation === 500 && !('elevation' in segments[0][1]))
  const [parsed] = parseGPX(buildGPX({ name: 'Ride', coordinates: segments[0], waypoints: [] }))
  check('a recording survives GPX with its times',
    parsed.coordinates.length === 3 && Date.parse(parsed.coordinates[2].time!) === 1_120_000 && parsed.elevations[1] === null)

  console.log('\nPlanner drafts')
  const plan = decodePlanDraft({
    name: 'Teruel', points: [{ lat: 40, lon: -1, elevation: 900 }, { lat: 41, lon: -1 }],
    places: [{ lat: 40.5, lon: -1, name: 'Fuente', sym: 'Drinking Water', extra: 1 }],
    profile: 'trail', permit: true, distanceKm: 120,
  })!
  check('a draft keeps the plan and none of the calculated route',
    JSON.stringify(plan.points) === '[{"lat":40,"lon":-1},{"lat":41,"lon":-1}]' &&
    JSON.stringify(plan.places) === '[{"lat":40.5,"lon":-1,"name":"Fuente","sym":"Drinking Water"}]' && plan.permit)
  check('a draft with one bad point is refused whole',
    decodePlanDraft({ points: [{ lat: 40, lon: -1 }, { lat: 91, lon: 0 }] }) === null &&
    decodePlanDraft({ points: 'x' }) === null && decodePlanDraft(null) === null)
  check('an unknown profile falls back, and access is never assumed',
    decodePlanDraft({ points: [], profile: 'hover' })?.profile === 'mixed' && decodePlanDraft({ points: [], permit: 1 })?.permit === false)
  check('renaming is not a change of plan; moving a point is',
    samePlan(plan, JSON.parse(JSON.stringify({ ...plan, name: 'Other', distanceKm: 1 }))) &&
    !samePlan(plan, { ...plan, points: [{ lat: 40, lon: -1 }, { lat: 41, lon: -1.1 }] }))
  check('only a real change of length is mentioned',
    describeRouteChange(120, 121) === null && describeRouteChange(undefined, 5) === null && describeRouteChange(120, 124) !== null)
  const stored = [{ id: 'a', updatedAt: '', plan }]
  check('draft names are unique, ignoring case, except for the draft itself',
    draftNameTaken(stored, ' teruel ') && !draftNameTaken(stored, 'Teruel', 'a'))
}

console.log(`\n${'='.repeat(78)}`)
const skipNote = skipped > 0 ? ` (${skipped} file-backed group${skipped === 1 ? '' : 's'} skipped — ./gpx is empty)` : ''
console.log(failures === 0
  ? `All ${checks} checks passed.${skipNote}\n`
  : `${failures} of ${checks} checks FAILED.${skipNote}\n`)
process.exit(failures === 0 ? 0 : 1)
