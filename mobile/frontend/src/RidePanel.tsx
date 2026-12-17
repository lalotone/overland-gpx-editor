import { useEffect, useMemo, useState } from 'react'
import { fuelStopsAlong } from '../../../src/lib/fuelRange'
import type { FuelStop } from '../../../src/lib/fuelRange'
import type { RuntimeConfig } from '../../../src/lib/offline'
import { boundingBoxSpanKm, boundsAround, fetchPoisForArea, MAX_SEARCH_SPAN_KM } from '../../../src/lib/poi'
import { nextStop, routeAhead } from '../../../src/lib/ride'
import type { FollowRoute } from '../../../src/lib/ride'
import { MapIcon } from '../../../src/components/mapIcons'
import Icon from './Icon'
import type { Ride } from './useRide'

/** Same corridor as the fuel range check; water is only worth a short detour. */
const CORRIDOR_M = { fuel: 3000, water: 1000 } as const
/** Overpass stops here, so a full list may be missing the next one. */
const RESULT_LIMIT = 400
const KINDS = ['fuel', 'water'] as const
type StopKind = (typeof KINDS)[number]

type Stops = { status: 'loading' } | { status: 'failed'; message: string } | { status: 'ready'; stops: FuelStop[]; partial: boolean }

/** Asked for once per ride, over the whole route, so it also works from cache. */
function useStops(route: FollowRoute | null, runtime: RuntimeConfig, ready: boolean) {
  const [attempt, setAttempt] = useState(0)
  const [state, setState] = useState<Record<StopKind, Stops>>({ fuel: { status: 'loading' }, water: { status: 'loading' } })
  useEffect(() => {
    if (!route || !ready) return
    const controller = new AbortController()
    const bbox = boundsAround(route.coordinates, 3)
    const span = bbox && boundingBoxSpanKm(bbox)
    for (const kind of KINDS) {
      const set = (value: Stops) => {
        if (!controller.signal.aborted) setState(current => ({ ...current, [kind]: value }))
      }
      if (!bbox || !span || Math.max(span.widthKm, span.heightKm) > MAX_SEARCH_SPAN_KM) {
        set({ status: 'failed', message: 'route too long to search' })
        continue
      }
      set({ status: 'loading' })
      fetchPoisForArea(kind, bbox, controller.signal, { runtime })
        .then(({ pois, truncated }) => set({
          status: 'ready',
          stops: fuelStopsAlong(route.coordinates, route.cumKm, pois, CORRIDOR_M[kind]),
          partial: truncated === true || pois.length >= RESULT_LIMIT,
        }))
        .catch(() => set({ status: 'failed', message: 'could not be loaded' }))
    }
    return () => controller.abort()
  }, [route, runtime, ready, attempt])
  return { state, retry: () => setAttempt(value => value + 1) }
}

function distance(km: number): string {
  return km < 1 ? `${Math.round(km * 100) * 10} m` : km < 100 ? `${km.toFixed(1)} km` : `${km.toFixed(0)} km`
}

function duration(seconds: number): string {
  const minutes = Math.floor(seconds / 60)
  return `${Math.floor(minutes / 60)}:${String(minutes % 60).padStart(2, '0')}`
}

function StopLine({ kind, stops, km, onRetry }: { kind: StopKind; stops: Stops; km: number; onRetry: () => void }) {
  const label = kind === 'fuel' ? 'Fuel' : 'Water'
  const next = stops.status === 'ready' ? nextStop(stops.stops, km) : null
  return (
    <div className="ride-stop">
      <MapIcon id={kind} size={18} />
      {stops.status === 'loading' ? <span>{label}: looking…</span>
        : stops.status === 'failed' ? (
          <>
            <span>{label}: {stops.message}</span>
            <button className="text-button" onClick={onRetry}>Retry</button>
          </>
        ) : next ? (
          <>
            <span>
              {next.station.name ?? label}
              {next.offsetM > 100 && <small>{distance(next.offsetM / 1000)} off the route</small>}
            </span>
            <strong>{distance(Math.max(0, next.km - km))}</strong>
          </>
        ) : <span>No mapped {label.toLowerCase()} ahead{stops.partial ? ' in a partial list' : ''}</span>}
    </div>
  )
}

export default function RidePanel({ ride, name, runtime, ready, onStop, onClose }: {
  ride: Ride
  /** Null when riding without a route. */
  name: string | null
  runtime: RuntimeConfig
  ready: boolean
  onStop: () => void
  onClose: () => void
}) {
  const { fix, stale, problem, route, follow, recording, totals } = ride
  const stops = useStops(route, runtime, ready)
  const ahead = useMemo(() => (route ? routeAhead(route, follow.km) : null), [route, follow.km])
  const live = fix && !stale
  const finished = route !== null && follow.joined && !follow.offRoute && follow.km > route.totalKm - 0.03

  const status = problem ? { tone: 'warn', text: problem }
    : !fix ? { tone: 'wait', text: 'Waiting for GPS. Open sky helps.' }
      : stale ? { tone: 'warn', text: 'GPS signal lost. Showing your last position.' }
        : !route ? { tone: 'ok', text: 'Riding without a route' }
          : follow.offsetM === null ? { tone: 'wait', text: `GPS is only accurate to ${Math.round(fix.accuracyM)} m` }
            : follow.offRoute ? { tone: 'danger', text: `Off route · ${distance(follow.offsetM / 1000)} away` }
              : !follow.joined ? { tone: 'wait', text: `${distance(follow.offsetM / 1000)} to the route` }
                : finished ? { tone: 'ok', text: 'You’ve reached the end' }
                  : { tone: 'ok', text: 'On route' }

  return (
    <section className="bottom-sheet ride-panel" aria-label="Ride mode">
      <div className="ride-top">
        <div className={`ride-status-line tone-${status.tone}`} role={status.tone === 'danger' ? 'alert' : 'status'}>
          <i />
          <span>
            {status.text}
            {name && <small>{name}</small>}
          </span>
        </div>
        <button className="icon-button" aria-label="Close ride mode" onClick={onClose}>
          <Icon name="close" size={22} />
        </button>
      </div>
      <div className="stats ride-stats">
        {ahead && (
          <>
            <div>
              <strong>{ahead.remainingKm.toFixed(1)}<small> km</small></strong>
              <span>To go</span>
            </div>
            <div>
              <strong>{ahead.climbM === null ? '—' : Math.round(ahead.climbM).toLocaleString()}<small> m</small></strong>
              <span>Climb left{ahead.climbM !== null && ahead.climbPartial ? ' · partial' : ''}</span>
            </div>
          </>
        )}
        <div>
          <strong>{live && fix.speedKmh !== undefined ? Math.round(fix.speedKmh) : '—'}<small> km/h</small></strong>
          <span>Speed</span>
        </div>
        {!ahead && (
          <div>
            <strong>{live && fix.accuracyM !== undefined ? `±${Math.round(fix.accuracyM)}` : '—'}<small> m</small></strong>
            <span>GPS accuracy</span>
          </div>
        )}
      </div>
      {route && KINDS.map(kind => (
        <StopLine key={kind} kind={kind} stops={stops.state[kind]} km={follow.km} onRetry={stops.retry} />
      ))}
      <div className="ride-record">
        {recording ? (
          <>
            <span className="ride-recording"><i />{distance(totals.km)}<small>{duration(totals.movingSeconds)} moving</small></span>
            <button className="primary ride-stop-button" onClick={onStop}>Stop and save</button>
          </>
        ) : ride.canRecord ? (
          <button className="primary" onClick={ride.start}>
            <span className="record-dot" />
            {ride.hasJournal ? 'Continue recording' : 'Record this ride'}
          </button>
        ) : <p className="muted">Recording needs the Android app.</p>}
      </div>
    </section>
  )
}
