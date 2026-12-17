import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { advanceFollow, followRoute, initialFollow, rideSegments, rideTotals } from '../../../src/lib/ride'
import type { Fix, FollowState } from '../../../src/lib/ride'
import type { Coordinate } from '../../../src/lib/types'
import { clearJournal, deviceProblem, emptyJournal, nativeRide, readDeviceState, readJournal, watchBrowser } from './rideNative'
import type { Journal } from './rideNative'

/** A position older than this is where you were, not where you are. */
const STALE_FIX_MS = 10_000

/**
 * Live position, progress along a route, and the recording. `open` is ride
 * mode being on screen; a recording carries on without it.
 */
export function useRide(open: boolean, target: Coordinate[] | null, onError: (message: string) => void) {
  const [fix, setFix] = useState<Fix | null>(null)
  const [stale, setStale] = useState(false)
  const [errorCode, setErrorCode] = useState('')
  const [recording, setRecording] = useState(false)
  const [journal, setJournal] = useState<Journal>(emptyJournal)
  const native = nativeRide()
  const canRecord = Boolean(native)

  /* -- Device state ----------------------------------------------------- */

  const received = useRef(0)
  const lastTime = useRef(0)
  const take = useCallback((next: Fix) => {
    if (next.time === lastTime.current) return
    lastTime.current = next.time
    received.current = Date.now()
    setStale(false)
    setFix(next)
  }, [])

  useEffect(() => {
    if (!open) return
    received.current = Date.now()
    const timer = window.setInterval(() => setStale(Date.now() - received.current > STALE_FIX_MS), 1000)
    let stop: () => void
    if (native) {
      native.follow(true)
      stop = () => native.follow(false)
    } else stop = watchBrowser(take, setErrorCode)
    return () => {
      window.clearInterval(timer)
      stop()
      lastTime.current = 0
      setFix(null)
      setStale(false)
    }
  }, [open, native, take])

  const poll = useCallback(() => {
    if (!native) return
    try {
      const state = readDeviceState(native)
      setRecording(state.recording)
      setErrorCode(state.error)
      if (open && state.fix) take(state.fix)
    } catch {
      setErrorCode('unknown')
    }
  }, [native, open, take])
  useEffect(() => {
    if (!native) return
    poll()
    // Idle polling only notices a recording Android ended or resumed by itself.
    const timer = window.setInterval(poll, open || recording ? 1000 : 5000)
    return () => window.clearInterval(timer)
  }, [native, poll, open, recording])

  /* -- Following -------------------------------------------------------- */

  const route = useMemo(() => (target ? followRoute(target) : null), [target])
  const [follow, setFollow] = useState<FollowState>(initialFollow)
  useEffect(() => setFollow(initialFollow()), [route, open])
  useEffect(() => {
    if (open && route && fix) setFollow(state => advanceFollow(state, route, fix))
  }, [open, route, fix])
  useEffect(() => {
    if (!open || !follow.offRoute) return
    if (native) native.alert()
    else navigator.vibrate?.([350, 150, 350])
  }, [open, follow.offRoute, native])

  /* -- Recording --------------------------------------------------------- */

  const current = useRef(journal)
  const reading = useRef<Promise<Journal> | null>(null)
  /** Reads are chained: two at once would append the same points twice. */
  const read = useCallback(async (): Promise<Journal> => {
    const next = (reading.current ?? Promise.resolve(current.current))
      .catch(() => current.current)
      .then(() => readJournal(current.current))
      .then(value => {
        current.current = value
        setJournal(value)
        return value
      })
    reading.current = next
    return next
  }, [])
  useEffect(() => {
    if (!native) return
    // Once at launch too, which is how an interrupted ride is found.
    void read().catch(() => {})
    if (!recording) return
    const timer = window.setInterval(() => void read().catch(() => {}), 2000)
    return () => window.clearInterval(timer)
  }, [native, recording, read])

  const segments = useMemo(() => rideSegments(journal.records), [journal])
  const totals = useMemo(() => rideTotals(segments), [segments])

  const start = () => {
    native?.startRecording()
    window.setTimeout(poll, 300)
  }
  /** Stops and returns once every recorded point has been read. */
  const stop = async () => {
    native?.stopRecording()
    setRecording(false)
    return rideSegments((await read()).records)
  }
  const clear = async () => {
    await clearJournal(current.current.size)
    current.current = emptyJournal
    reading.current = null
    setJournal(emptyJournal)
  }

  const problem = deviceProblem(errorCode)
  // Outside ride mode nothing else would say why a recording ended.
  const reported = useRef('')
  useEffect(() => {
    if (problem && !open && problem !== reported.current) onError(problem)
    reported.current = problem
  }, [problem, open, onError])

  return {
    fix, stale, problem, route, follow,
    canRecord, recording, segments, totals,
    /** Something is on disk, even if too short to be a track. */
    hasJournal: journal.size > 0,
    start, stop, clear,
  }
}

export type Ride = ReturnType<typeof useRide>
