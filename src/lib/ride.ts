/*
 * Following a route with live positions, and turning a recording into tracks.
 * Pure functions: where positions come from and what is drawn live elsewhere.
 */

import {
  calculateDistance,
  calculateElevationStats,
  calculateTimeStats,
  cumulativeDistanceKm,
  haversineDistance,
  smoothElevations,
} from './geo'
import type { Position } from './geo'
import type { Coordinate } from './types'

const EARTH_RADIUS_M = 6371008.8
const RAD = Math.PI / 180

export interface Fix {
  lat: number
  lon: number
  accuracyM: number
  /** Epoch milliseconds. */
  time: number
  speedKmh?: number
  /** Direction of travel in degrees, only meaningful while moving. */
  bearing?: number
}

/* -- Route ------------------------------------------------------------- */

export interface FollowRoute {
  coordinates: Coordinate[]
  cumKm: number[]
  /** Distance-smoothed, as everywhere else climbing is summed. */
  elevations: (number | null)[]
  totalKm: number
}

export function followRoute(coordinates: Coordinate[]): FollowRoute | null {
  if (coordinates.length < 2) return null
  const cumKm = cumulativeDistanceKm(coordinates)
  const totalKm = cumKm[cumKm.length - 1]
  if (!(totalKm > 0)) return null
  return {
    coordinates,
    cumKm,
    elevations: smoothElevations(coordinates.map(c => c.elevation ?? null), cumKm),
    totalKm,
  }
}

/* -- Matching a position to the route ---------------------------------- */

/** Passes this close to the nearest one could equally be where you are. */
const SAME_PLACE_M = 25
/** Riding against a pass costs as much as this much distance along the route. */
const WRONG_WAY_KM = 2
/** Going back along the route is possible, but less likely than going on. */
const BACKWARDS_FACTOR = 3

export interface RouteMatch {
  km: number
  offsetM: number
}

function bearingBetween(a: Position, b: Position): number {
  const x = (b.lon - a.lon) * Math.cos(((a.lat + b.lat) / 2) * RAD)
  return (Math.atan2(x, b.lat - a.lat) / RAD + 360) % 360
}

function opposed(a: number, b: number): boolean {
  const diff = Math.abs(a - b) % 360
  return Math.min(diff, 360 - diff) > 120
}

/**
 * Nearest point of the route to a position. Where the route passes the same
 * place more than once — an out and back, a figure of eight — the nearest
 * line is a coin toss, so progress so far and the direction of travel decide.
 */
export function matchRoute(
  route: FollowRoute,
  fix: Pick<Fix, 'lat' | 'lon' | 'accuracyM'>,
  previousKm: number | null,
  heading?: number,
): RouteMatch {
  const { coordinates, cumKm } = route
  // Planar around the position: exact where it matters, next to the rider.
  const kx = Math.cos(fix.lat * RAD) * RAD * EARTH_RADIUS_M
  const ky = RAD * EARTH_RADIUS_M
  const count = coordinates.length - 1
  const offsets = new Float64Array(count)
  const kms = new Float64Array(count)
  let nearest = Infinity
  let x0 = (coordinates[0].lon - fix.lon) * kx
  let y0 = (coordinates[0].lat - fix.lat) * ky
  for (let i = 0; i < count; i++) {
    const x1 = (coordinates[i + 1].lon - fix.lon) * kx
    const y1 = (coordinates[i + 1].lat - fix.lat) * ky
    const dx = x1 - x0
    const dy = y1 - y0
    const lengthSq = dx * dx + dy * dy
    const t = lengthSq > 0 ? Math.max(0, Math.min(1, -(x0 * dx + y0 * dy) / lengthSq)) : 0
    offsets[i] = Math.hypot(x0 + t * dx, y0 + t * dy)
    kms[i] = cumKm[i] + (cumKm[i + 1] - cumKm[i]) * t
    if (offsets[i] < nearest) nearest = offsets[i]
    x0 = x1
    y0 = y1
  }

  const limit = nearest + Math.max(SAME_PLACE_M, Math.min(50, fix.accuracyM || 0))
  let best: RouteMatch = { km: 0, offsetM: Infinity }
  let bestCost = Infinity
  const consider = (i: number) => {
    const ahead = kms[i] - (previousKm ?? 0)
    let cost = ahead >= 0 ? ahead : -ahead * BACKWARDS_FACTOR
    if (heading !== undefined && opposed(heading, bearingBetween(coordinates[i], coordinates[i + 1]))) cost += WRONG_WAY_KM
    if (cost < bestCost) {
      bestCost = cost
      best = { km: kms[i], offsetM: offsets[i] }
    }
  }
  // One candidate per pass, its closest point. Out and back along the same
  // road is one unbroken run near the turn, so a local minimum starts a pass.
  let low = -1
  for (let i = 0; i < count; i++) {
    if (offsets[i] > limit) {
      if (low >= 0) consider(low)
      low = -1
      continue
    }
    if (low < 0 || offsets[i] < offsets[low]) low = i
    else if (heading !== undefined && i > 0 && turnsBack(coordinates, i)) {
      consider(low)
      low = i
    }
  }
  if (low >= 0) consider(low)
  return best
}

function turnsBack(coordinates: Coordinate[], i: number): boolean {
  return opposed(bearingBetween(coordinates[i - 1], coordinates[i]), bearingBetween(coordinates[i], coordinates[i + 1]))
}

/* -- Following --------------------------------------------------------- */

/** Further than this from the line, plus what the fix itself may be out by. */
export const OFF_ROUTE_M = 50
/** Consecutive fixes needed before saying so: one bad fix is not a wrong turn. */
export const OFF_ROUTE_FIXES = 3
/** Vaguer than this and a position says nothing about which road you are on. */
const USABLE_ACCURACY_M = 100
/** GPS direction is noise at walking pace. */
const HEADING_MIN_KMH = 5

export interface FollowState {
  /** Progress along the route; kept where you left it while off route. */
  km: number
  /** Distance to the route, metres. Null before the first usable position. */
  offsetM: number | null
  /** Has been on the route at least once. Getting to the start is no error. */
  joined: boolean
  offRoute: boolean
  strikes: number
  last: Fix | null
}

export const initialFollow = (): FollowState => ({
  km: 0, offsetM: null, joined: false, offRoute: false, strikes: 0, last: null,
})

export function advanceFollow(state: FollowState, route: FollowRoute, fix: Fix): FollowState {
  if (state.last && fix.time <= state.last.time) return state
  if (!(fix.accuracyM <= USABLE_ACCURACY_M)) return state

  let heading = (fix.speedKmh ?? 0) >= HEADING_MIN_KMH ? fix.bearing : undefined
  if (heading === undefined && state.last) {
    const moved = haversineDistance(state.last, fix)
    if (moved > Math.max(10, fix.accuracyM)) heading = bearingBetween(state.last, fix)
  }
  const match = matchRoute(route, fix, state.joined ? state.km : null, heading)
  const slack = Math.min(50, fix.accuracyM)
  const near = match.offsetM <= OFF_ROUTE_M + slack
  // Coming back needs a clearly closer fix, so the edge does not flicker.
  if (near && (!state.offRoute || match.offsetM <= OFF_ROUTE_M * 0.7 + slack)) {
    return { km: match.km, offsetM: match.offsetM, joined: true, offRoute: false, strikes: 0, last: fix }
  }
  const strikes = state.joined ? state.strikes + 1 : 0
  return {
    ...state,
    offsetM: match.offsetM,
    strikes,
    offRoute: state.offRoute || strikes >= OFF_ROUTE_FIXES,
    last: fix,
  }
}

export interface Ahead {
  remainingKm: number
  /** Climbing left; null when the route carries no elevation from here on. */
  climbM: number | null
  /** Some of the way ahead has no elevation, so `climbM` is a minimum. */
  climbPartial: boolean
}

export function routeAhead(route: FollowRoute, km: number): Ahead {
  let from = 0
  while (from < route.cumKm.length - 1 && route.cumKm[from + 1] <= km) from++
  const elevations = route.elevations.slice(from)
  const known = elevations.filter(e => e !== null).length
  return {
    remainingKm: Math.max(0, route.totalKm - km),
    climbM: known > 1 ? calculateElevationStats(elevations).gain : null,
    climbPartial: known < elevations.length,
  }
}

/** First stop still ahead; one just passed stays for a moment at the door. */
export function nextStop<T extends { km: number }>(stops: T[], km: number): T | null {
  return stops.find(stop => stop.km >= km - 0.05) ?? null
}

/* -- Recording --------------------------------------------------------- */

/** A line of the native journal: a segment start, or an accepted position. */
export type RideRecord = { seg: number } | { t: number; lat: number; lon: number; acc?: number; ele?: number }

/**
 * Recorded points per unbroken segment. The ground between two segments was
 * not recorded, so they are never joined here. Segments under two points
 * have no distance and are left out.
 */
export function rideSegments(records: RideRecord[]): Coordinate[][] {
  const segments: Coordinate[][] = [[]]
  for (const record of records) {
    if (!record || typeof record !== 'object') continue
    if ('seg' in record) {
      segments.push([])
      continue
    }
    const { t, lat, lon, ele } = record
    if (!Number.isFinite(t) || !Number.isFinite(lat) || !Number.isFinite(lon)) continue
    segments[segments.length - 1].push({
      lat,
      lon,
      time: new Date(t).toISOString(),
      ...(Number.isFinite(ele) ? { elevation: ele } : {}),
    })
  }
  return segments.filter(segment => segment.length > 1)
}

export function rideTotals(segments: Coordinate[][]): { km: number; movingSeconds: number } {
  let km = 0
  let movingSeconds = 0
  for (const segment of segments) {
    km += calculateDistance(segment)
    movingSeconds += calculateTimeStats(segment)?.movingSeconds ?? 0
  }
  return { km, movingSeconds }
}
