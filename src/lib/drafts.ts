/*
 * Planner drafts: what it takes to open an unfinished plan again. Only the
 * choices the rider made are kept. The line between the points is calculated
 * afresh, so a draft can never carry stale geometry or elevation.
 */
import { ROUTING_PROFILES } from './routing'
import type { RoutingProfile } from './routing'
import type { GpxWaypoint } from './types'

export interface PlanDraft {
  name: string
  points: { lat: number; lon: number }[]
  /** Marked places, saved with the track but never routed through. */
  places: GpxWaypoint[]
  profile: RoutingProfile
  permit: boolean
  /** Routed length when saved, to notice that the route has changed since. */
  distanceKm?: number
  /** The named draft an autosaved plan was opened from. */
  draftId?: string
}

export interface StoredDraft {
  id: string
  /** ISO-8601, from the server. */
  updatedAt: string
  plan: PlanDraft
}

/** The autosave slot for the plan on screen. */
export const CURRENT_DRAFT = 'current'
const MAX_POINTS = 2000

const position = (value: unknown): value is { lat: number; lon: number } => {
  const p = value as { lat?: unknown; lon?: unknown } | null
  return !!p && typeof p === 'object' &&
    Number.isFinite(p.lat) && Math.abs(p.lat as number) <= 90 &&
    Number.isFinite(p.lon) && Math.abs(p.lon as number) <= 180
}
const optionalText = (value: unknown) => (typeof value === 'string' && value ? value : undefined)

/** Null when the plan cannot be trusted as a whole: half a route is worse than none. */
export function decodePlanDraft(raw: unknown): PlanDraft | null {
  if (!raw || typeof raw !== 'object') return null
  const value = raw as Partial<Record<keyof PlanDraft, unknown>>
  if (!Array.isArray(value.points) || value.points.length > MAX_POINTS || !value.points.every(position)) return null
  const places = Array.isArray(value.places) ? value.places : []
  if (!places.every(position)) return null
  const known = value.profile === 'custom' || ROUTING_PROFILES.some(profile => profile.id === value.profile)
  return {
    name: typeof value.name === 'string' ? value.name : '',
    points: value.points.map(({ lat, lon }) => ({ lat, lon })),
    places: places.map(place => {
      const source = place as Record<string, unknown> & { lat: number; lon: number }
      const result: GpxWaypoint = { lat: source.lat, lon: source.lon }
      for (const key of ['name', 'desc', 'sym', 'type'] as const) {
        const text = optionalText(source[key])
        if (text) result[key] = text
      }
      if (typeof source.elevation === 'number' && Number.isFinite(source.elevation)) result.elevation = source.elevation
      return result
    }),
    profile: known ? (value.profile as RoutingProfile) : 'mixed',
    permit: value.permit === true,
    distanceKm: typeof value.distanceKm === 'number' && value.distanceKm > 0 ? value.distanceKm : undefined,
    draftId: optionalText(value.draftId),
  }
}

/** Whether two plans describe the same ride, whatever they are called. */
export function samePlan(a: PlanDraft, b: PlanDraft): boolean {
  const key = (plan: PlanDraft) => {
    const { points, places, profile, permit } = decodePlanDraft(plan) ?? plan
    return JSON.stringify([points, places, profile, permit])
  }
  return key(a) === key(b)
}

/** Says when reopening a draft gave a different route; null when it did not. */
export function describeRouteChange(savedKm: number | undefined, nowKm: number): string | null {
  if (!savedKm || Math.abs(nowKm - savedKm) <= Math.max(0.2, savedKm * 0.01)) return null
  return `This route is now ${nowKm.toFixed(1)} km. It was ${savedKm.toFixed(1)} km when you saved the draft.`
}

export function draftSummary(plan: PlanDraft): string {
  const count = plan.points.length
  return [
    `${count} point${count === 1 ? '' : 's'}`,
    plan.places.length > 0 ? `${plan.places.length} place${plan.places.length === 1 ? '' : 's'}` : '',
    plan.distanceKm ? `${plan.distanceKm.toFixed(1)} km` : '',
  ].filter(Boolean).join(' · ')
}

export const draftNameTaken = (drafts: StoredDraft[], name: string, exceptId?: string) =>
  drafts.some(draft => draft.id !== exceptId && draft.plan.name.trim().toLowerCase() === name.trim().toLowerCase())

export function newDraftId(): string {
  // randomUUID needs a secure context, which a server on the LAN is not.
  return Array.from(crypto.getRandomValues(new Uint8Array(16)), byte => byte.toString(16).padStart(2, '0')).join('')
}

/* -- Backend ------------------------------------------------------------ */

export class DraftRequestError extends Error {
  readonly status: number
  constructor(message: string, status: number) {
    super(message)
    this.status = status
  }
}

async function draftRequest(url: string, init: RequestInit | undefined, failed: string): Promise<Response> {
  const response = await fetch(url, init)
  if (response.ok) return response
  const body = await response.json().catch(() => null) as { detail?: unknown } | null
  throw new DraftRequestError(optionalText(body?.detail) ?? failed, response.status)
}

/** Every readable draft, the autosave slot included, newest first. */
export async function listDrafts(base: string, signal?: AbortSignal): Promise<StoredDraft[]> {
  const response = await draftRequest(`${base}/drafts`, { signal }, 'Could not load your drafts')
  const body = await response.json() as { drafts?: { id: string; updatedAt: string; plan: unknown }[] }
  if (!Array.isArray(body?.drafts)) throw new Error('Could not load your drafts')
  return body.drafts.flatMap(({ id, updatedAt, plan }) => {
    const decoded = decodePlanDraft(plan)
    return decoded ? [{ id, updatedAt, plan: decoded }] : []
  })
}

export async function saveDraft(base: string, id: string, plan: PlanDraft): Promise<void> {
  await draftRequest(`${base}/drafts/${id}`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(plan),
  }, 'Could not save the draft')
}

export async function deleteDraft(base: string, id: string): Promise<void> {
  try {
    await draftRequest(`${base}/drafts/${id}`, { method: 'DELETE' }, 'Could not delete the draft')
  } catch (error) {
    // Already gone, perhaps from another tab, is what was asked for.
    if (!(error instanceof DraftRequestError) || error.status !== 404) throw error
  }
}
