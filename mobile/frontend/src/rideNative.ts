/*
 * Where live positions and recordings come from. On Android, the native
 * OverlandRide interface (mobile/android/OverlandRide.java) owns the GPS and
 * keeps a recording going with the screen off. A browser can follow a route
 * with its own geolocation, but not record: a page stops when it is hidden.
 */

import type { Fix, RideRecord } from '../../../src/lib/ride'
import { request } from './model'

interface NativeRide {
  state(): string
  follow(on: boolean): void
  startRecording(): void
  stopRecording(): void
  alert(): void
}

export interface RideDeviceState {
  recording: boolean
  /** '', or why there is no position or recording. */
  error: string
  fix: Fix | null
}

export function nativeRide(): NativeRide | undefined {
  return (window as unknown as { OverlandRide?: NativeRide }).OverlandRide
}

export function readDeviceState(native: NativeRide): RideDeviceState {
  const raw = JSON.parse(native.state()) as Partial<RideDeviceState>
  return { recording: raw.recording === true, error: raw.error ?? '', fix: raw.fix ?? null }
}

export function deviceProblem(code: string): string {
  switch (code) {
    case '':
      return ''
    case 'permission':
      return 'Precise location is off for Overland. Allow it in Android Settings › Apps › Overland › Permissions.'
    case 'provider':
      return 'Turn on Location in your phone’s quick settings.'
    case 'storage':
      return 'Recording stopped: the phone is out of storage. What was recorded so far is kept.'
    case 'service':
      return 'Android did not allow recording to start. Keep Overland open and try again.'
    default:
      return 'No position available.'
  }
}

/** Browser positions, for the preview and the tests. */
export function watchBrowser(onFix: (fix: Fix) => void, onError: (code: string) => void): () => void {
  if (!navigator.geolocation) {
    onError('provider')
    return () => {}
  }
  const id = navigator.geolocation.watchPosition(
    ({ coords, timestamp }) => {
      onError('')
      onFix({
        lat: coords.latitude,
        lon: coords.longitude,
        accuracyM: coords.accuracy,
        time: timestamp,
        speedKmh: coords.speed === null ? undefined : coords.speed * 3.6,
        bearing: coords.heading === null || Number.isNaN(coords.heading) ? undefined : coords.heading,
      })
    },
    error => onError(error.code === 1 ? 'permission' : error.code === 2 ? 'provider' : ''),
    { enableHighAccuracy: true, maximumAge: 1000 },
  )
  return () => navigator.geolocation.clearWatch(id)
}

export interface Journal {
  records: RideRecord[]
  /** Bytes read so far; also proves to the host which points were seen. */
  size: number
}

export const emptyJournal: Journal = { records: [], size: 0 }

/** Everything recorded since `journal`; the same object when nothing is new. */
export async function readJournal(journal: Journal): Promise<Journal> {
  let { records, size } = journal
  for (;;) {
    const chunk = await request<{ next: number; more: boolean; records: RideRecord[] }>(`/mobile/ride?from=${size}`)
    if (chunk.next < size) {
      // The file is shorter than what was read: another ride. Start over.
      records = []
      size = 0
      continue
    }
    if (chunk.next === size) return size === journal.size ? journal : { records, size }
    records = records.concat(chunk.records)
    size = chunk.next
    if (!chunk.more) return { records, size }
  }
}

export async function clearJournal(size: number): Promise<void> {
  const response = await fetch(`/mobile/ride?size=${size}`, { method: 'DELETE' })
  if (!response.ok) throw new Error((await response.text()).trim() || 'Could not clear the recorded ride')
}
