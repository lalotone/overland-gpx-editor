/*
 * How rough the going is, from two separate OSM tags.
 *
 * `smoothness` is a mapper's judgement of which wheels can use a way.
 * `tracktype` grades how firm a track is. They answer different questions and
 * are often tagged alone, so they are totalled separately and never converted
 * into one another, nor guessed from surface or road class. Distance without
 * the tag is counted on its own.
 */

import { kmAt } from './access'
import type { LocatedRoad } from './access'

export interface RoughnessClass {
  id: string
  label: string
  color: string
  hint: string
}

export const SMOOTHNESS_CLASSES: RoughnessClass[] = [
  { id: 'smooth', label: 'Smooth', color: '#4c8c5a', hint: 'smoothness=excellent or good' },
  { id: 'intermediate', label: 'Slightly worn', color: '#9aa83a', hint: 'smoothness=intermediate — potholes or ripples, fine for any road bike' },
  { id: 'bad', label: 'Bumpy', color: '#d3a02a', hint: 'smoothness=bad — rutted or potholed, passable by an ordinary car' },
  { id: 'very_bad', label: 'Rough', color: '#cf6f2b', hint: 'smoothness=very_bad — needs ground clearance' },
  { id: 'horrible', label: 'Very rough', color: '#a8322a', hint: 'smoothness=horrible or very_horrible — deep ruts or rocks, offroad vehicles only' },
  { id: 'impassable', label: 'Impassable', color: '#4a1410', hint: 'smoothness=impassable — tagged as unusable by any wheeled vehicle' },
  { id: 'unknown', label: 'Not tagged', color: '#94a3b8', hint: 'No smoothness tag in OSM here — could be anything' },
]

export const TRACK_GRADES: RoughnessClass[] = [
  { id: 'grade1', label: 'Grade 1 · solid', color: '#4c8c5a', hint: 'tracktype=grade1 — paved or heavily compacted' },
  { id: 'grade2', label: 'Grade 2 · mostly solid', color: '#9aa83a', hint: 'tracktype=grade2 — gravel mixed with some soft material' },
  { id: 'grade3', label: 'Grade 3 · mixed', color: '#d3a02a', hint: 'tracktype=grade3 — an even mix of hard and soft' },
  { id: 'grade4', label: 'Grade 4 · mostly soft', color: '#cf6f2b', hint: 'tracktype=grade4 — soil, sand or grass with some hard material' },
  { id: 'grade5', label: 'Grade 5 · soft', color: '#a8322a', hint: 'tracktype=grade5 — unimproved, hard going when wet' },
]

export function classifySmoothness(value: string | undefined): string {
  switch (value) {
    case 'excellent':
    case 'good':
      return 'smooth'
    case 'horrible':
    case 'very_horrible':
      return 'horrible'
    case 'intermediate':
    case 'bad':
    case 'very_bad':
    case 'impassable':
      return value
    default:
      return 'unknown'
  }
}

export interface RoughnessShare extends RoughnessClass {
  km: number
}

export interface RoughnessSummary {
  totalKm: number
  /** In class order, smoothest first, with untagged distance last. */
  smoothness: RoughnessShare[]
  smoothnessKm: number
  /** Graded distance only: most roads are never given a track grade. */
  grades: RoughnessShare[]
  gradedKm: number
}

export function summarizeRoughness(spans: LocatedRoad[], cumKm: number[]): RoughnessSummary {
  const km = new Map<string, number>()
  let totalKm = 0
  for (const span of spans) {
    const length = kmAt(cumKm, span.endIndex, span.endFraction) - kmAt(cumKm, span.startIndex, span.startFraction)
    if (!(length > 0)) continue
    totalKm += length
    const smoothness = classifySmoothness(span.road?.smoothness)
    km.set(smoothness, (km.get(smoothness) ?? 0) + length)
    const grade = span.road?.tracktype
    if (grade) km.set(grade, (km.get(grade) ?? 0) + length)
  }
  const shares = (classes: RoughnessClass[]): RoughnessShare[] =>
    classes.map(def => ({ ...def, km: km.get(def.id) ?? 0 })).filter(share => share.km > 0)
  const grades = shares(TRACK_GRADES)
  return {
    totalKm,
    smoothness: shares(SMOOTHNESS_CLASSES),
    smoothnessKm: totalKm - (km.get('unknown') ?? 0),
    grades,
    gradedKm: grades.reduce((sum, share) => sum + share.km, 0),
  }
}
