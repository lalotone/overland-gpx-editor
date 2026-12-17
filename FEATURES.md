# GPX Editor — Features

A route planner and track editor for offroad, overlanding and motorbike use.

---

## Terrain and topography

- **Base maps** — OpenFreeMap vector maps, OpenTopoMap (contour lines + relief),
  CyclOSM (renders track surface and grade clearly), Esri satellite imagery,
  shaded relief drawn from the Terrarium elevation tiles.
- **Hillshade overlay** with adjustable strength, drawn in its own map pane
  above the base tiles and below the track. Works over satellite, where
  imagery alone flattens gullies and ridgelines out. Shaded in the browser by
  MapLibre from the Terrarium elevation tiles, so it needs WebGL2.
- **Live ground elevation under the cursor** — hover anywhere and the readout
  shows the terrain altitude at that point, sampled from the DEM and cached.
- **Track colouring by gradient or by altitude.** Altitude mode uses a
  hypsometric ramp (valley green → sand → ochre → rock) scaled to the track's
  own range, so the route itself reads as topography.
- Layer, relief and colour-mode choices persist across sessions.
- Policy-permitted viewed OSM, OpenTopoMap and CyclOSM tiles can replay from the
  server cache after a restart. They are never bulk-prefetched; bounded
  OpenFreeMap vector packs are the supported exception.
- OpenFreeMap style, source, sprite, glyph and tile failures produce a
  dismissible structured warning. The selected layer remains OpenFreeMap until
  the user deliberately chooses another map; there is no silent fallback.

## Track statistics

- Distance, min/max altitude, gain/loss, point count.
- Gain and loss use a **noise floor with direction hysteresis**: jitter around
  a level contributes nothing, while a genuine steady climb is counted in
  full. Elevation is smoothed over a 60 m *distance* window first, so the
  numbers do not depend on how densely the source device recorded.
- **Moving time and average moving speed** from recorded timestamps, when the
  file has them.
- **Longest gap without fuel** once the fuel layer is loaded, flagged when it
  is longer than your fuel range less reserve.

## Elevation profile

- Distance-sampled bars (not index-sampled), so slope percentages always have
  a meaningful denominator.
- Hover for altitude, distance, delta and gradient; click to fly the map there.
- Legend switches between the gradient scale and the altitude ramp.
- Interpolated elevation is labelled as such.

## Editing

Applies to any loaded track, with undo:

- **Select range** on the profile, then **Crop** to it or **Split** there.
- **Stages** — cut a long route into roughly equal daily distances.
- **Join** another track onto the end, from the same file or the library. The gap
  between them is measured and named, since it becomes distance nobody rode.
  Times are kept only when both recordings form one timeline.
- **Reverse**.
- **Simplify** to a point budget (Douglas-Peucker), for GPS units that cap
  track points and silently truncate beyond it.
- **Smooth ele** — bake noise filtering into the stored elevation.
- **Refetch ele** — re-read every point's altitude from the terrain model,
  for tracks with missing or garbage elevation.

## Route planning

- Click waypoints on the map, drag to adjust, Ctrl+Z to undo, reverse direction.
- **Motorbike routing profiles** via the embedded Broom engine and an
  application-owned motorcycle profile:
  - **Road** — sealed roads
  - **Dirt** — prefers unsealed roads and forest tracks over tarmac
  - **Trail** — maximum offroad, narrow tracks and paths where legal
  - **Enduro** — road-registered motorcycle, unsealed tracks preferred, paths
    require explicit motor permission; purpose-limited access isn't a shortcut
  - **Session BRF** — upload and prepare a temporary custom profile for the
    current graph, without saving it to the library or restoring it on reload
  There is no remote or non-motorcycle fallback.
- Requests are debounced and cancelled, with bounded local concurrency and a
  deadline. Interactive queries only use an already prepared graph.
- Broom returns graph elevation for every routed point, including a per-point
  interpolation flag. Interpolated heights are shown but omitted from GPX.
- Place search via Nominatim, throttled to one request per second and cached for
  the session and persistently by the Go service. The provider is
  runtime-configurable with `NOMINATIM_URL`.

### Drafts

- **Save as draft** keeps an unfinished plan under a name, out of the track
  library. Drafts can be reopened, updated, renamed and deleted, on desktop and
  Android. Each app keeps its own; they do not sync.
- A draft holds the points, marked places, profile and access choice, not the
  line. Reopening one calculates the route again and says so when its length has
  changed. An uploaded routing profile is not kept; the draft reopens with Dirt.
- **The open plan is autosaved** and waits behind **Continue planning** after a
  reload. It is stored with the account, or in the browser when there is no
  backend. Only one is kept, so with two planner tabs the last change wins.
- Saving a plan as a track does not delete its draft.

## Surface

- **What the route is actually made of**, read from Broom's route-aligned OSM
  annotations while planning: sealed road, gravel/compacted, dirt track,
  path/rough.
- **Distance and share per surface**, weighted by segment length rather than
  segment count — a route is a few long road segments and many short twisty
  dirt ones, so counting segments reports the opposite of the truth.
- **Headline "% unpaved"**, plus a legend keying each colour to its surface.
- **Colour the route by surface** on the map, alongside gradient and altitude.
- **Roughness** beside the surface, for planned routes and loaded tracks: OSM
  `smoothness` as one breakdown and track grade (`tracktype`, how firm a track
  is) as another. Neither is guessed from the other, and untagged distance is
  shown as such.
- Untagged edges are reported as **Unknown** and counted towards neither side,
  never quietly assumed sealed. Surface is only as good as the OSM tagging.
- Long routes are cut into chunks under the server's 200 km trace limit and
  stitched. A trace failure leaves the route and its elevation untouched.

## Ride check (loaded tracks)

A **Ride check** toggle next to Tools opens a drawer docked beside the map
(a bottom sheet on narrow screens), with tabs whose badges summarise each check
before you open it, and the map re-frames the track beside it.

- **Surface** — the track is matched to the open routing region (it must cover
  the track) and gets the same distance-weighted breakdown as a planned route.
  The track and the elevation profile can then be coloured by surface. The GPX
  itself is never changed.
- **Access** — see below; read from the same road match.
- **Fuel range** — set a full-tank range and a reserve; with the fuel layer
  loaded, every leg between stations that would put you on reserve or run you
  dry is listed and marked on the map. Assumes a full tank at the start.

## Access

- **Access warnings on planned routes and loaded tracks, in any country**,
  from OpenStreetMap tags evaluated for a motorcycle: closed (`no`), private,
  restricted use (forestry, agricultural, destination, permit…) and paths with
  no motor permission. The most specific tag wins: `motorcycle` over
  `motor_vehicle` over `vehicle` over `access`.
- Warnings are grouped by restriction and kind of way ("Path without motor
  permission · highway=path · 9 stretches"); a group expands to its stretches,
  each drawn dashed on the map and zoomed to on click.
- Ways with **no access tag** are counted separately, never as open, because
  the national default for their road class decides. Gates and seasonal or
  conditional closures are not covered. See [ACCURACY.md](docs/ACCURACY.md).

The Android app has the same checks in its **Route details** sheet (planned
routes and opened tracks) and the same nearby search around the map centre; see
[mobile/README.md](mobile/README.md).

## Ride mode (Android)

- **Follow a route** on a live map: distance and climb left, next fuel and
  water, and an off-route alert (banner, vibration and tone) after three
  consecutive fixes away from the line. Out-and-back and looping routes keep
  your place by progress and direction of travel.
- **Record a ride** with or without a route. It carries on with the screen off
  or another app open, and an interrupted ride is offered again at the next
  launch. See [mobile/README.md](mobile/README.md).

## POIs — fuel, drinking water, campsites

Loaded on demand from Overpass, with two ways to ask:

- **Around a loaded track** — a corridor along the route, on the view screen.
- **In the current map view** — while planning, where there may be no route
  yet to search around. The buttons search whatever the map is showing at the
  moment you press them, and a **Search here** button re-runs the active
  layers after you pan or zoom somewhere else.

Views larger than 250 km across are refused with a prompt to zoom in: Overpass
caps a reply at 400 results, and 400 points spread over half a country reads
as "nothing here" in the gaps where really we just stopped counting.

### What's around a route point

- The magnifier on a planner point (or **What's around** in its popup) opens a
  drawer beside the map that lists
  water (fountains, water points, springs), huts and shelters, campsites,
  fuel, motorcycle shops and viewpoints within **2–30 km**, nearest first.
- Each result shows what OSM says about it and no more: whether a spring is
  tagged drinkable, access, fee, season, opening hours, beds. Bus shelters
  are left out.
- With a planned route, each result says whether it is **on the route** or how
  far off it, and at which km; **Along route** lists them in riding order.
- Any result can be kept as a place in the GPX; nothing is added on its own
  and nothing is ever routed through.
- **Light on OpenStreetMap's servers**: one union query for every category,
  only when asked; the area snaps to a ~5 km grid so nearby points reuse the
  backend's shared cache, and a smaller radius or a point inside an area
  already fetched is answered in the browser with no request at all. A reply
  that hit the 1,500-result cap is flagged and never reused for another
  search.

### Fuel prices in Spain

Inside Spain the fuel layer comes from the **Ministerio de Industria** open
data instead of OSM — the authoritative list of every filling station, with
**the price of each fuel it sells**, updated through the day. Popups show
Gasolina 95/98 and Gasóleo A/Premium in €/L, plus address, opening hours and
the publication timestamp, so a stale price is never read as current.

**Stations are coloured by price** — green for the cheapest in view through to
red for the dearest, with a legend on the map. The ranking is by position
among the stations on screen rather than by absolute price, so one motorway
station at 2.40 € cannot flatten the scale and make every ordinary pump look
like a bargain. Which fuel the colours rank on is switchable (petrol and
diesel disagree about who is cheapest), and stations that do not sell it stay
neutral rather than being ranked against a fuel they do not stock. Where
there is nothing to compare — a single station, or all of them at the same
price — the colouring stays neutral instead of inventing a bargain.

The Go service stores the national snapshot with both its publication time and
cache time, so it remains useful after a restart or in cache-only mode. A
standalone frontend still downloads it directly once per browser session.
Anywhere the official list has nothing to say, including outside Spain or if
the service is down, the OSM fuel layer answers as before.

## Offline preparation

- Offline data is downloaded per city, region or country from **Offline
  regions**, shared with the Android app. Routing, maps, terrain and points of
  interest download separately (routing alone is enough to plan online), or
  all together.
  Opening a GPX or moving the map never starts a download. Countries too large
  for one pack download region by region through a server-side queue, sharing
  one country-wide routing graph.
- The **Downloads** view reports routing stages and per-resource progress, and
  stops, resumes, switches or removes downloads. Storage-based manifest
  accounting and interrupted-pack retries reuse their identity.
- Pack estimates report blocked public providers, reusable bytes and expected
  quota use. Jobs remain explicitly incomplete after cancellation, failure or
  an interrupted restart, while an individual provider failure does not stop
  unrelated resources.
- Pack jobs are bounded and cancellable. Shared cached objects are pinned by
  reference rather than copied, and deleting a pack releases only its pins.
- Exact route, surface and search replies can replay; arbitrary new offline
  routing still requires a local routing engine.
- In startup `auto` mode, **Work offline** immediately closes the outbound gate
  for both the UI and Go server while preserving cache reads. **Go online**
  reopens it. Operator-started `cache-only` mode cannot be overridden by the UI.

## Interface

- **Intro animation** — a topographic map drawing itself: contour rings in the
  app's own hypsometric ramp, a route threading the passes between three
  summits, an elevation silhouette rising along the bottom. Entirely generated
  geometry, so it works with no network. Click or press Enter to skip, and it
  is skipped outright under `prefers-reduced-motion`.
- **Library cards** — each saved track shows its route drawn over a small
  map of the ground it crosses, plus an elevation sparkline, distance and
  gain/loss, and a REC badge for recorded tracks. The thumbnail follows the
  base map you last chose, and uses the same Web Mercator projection as the
  tiles, so the line sits on the roads and valleys it actually follows.
  Filter box appears past four tracks.
- **Full map while planning** — a toggle under the zoom control hides the
  sidebar and header so the map fills the window. The map's own overlays
  (terrain, POI search, cursor readout) stay, since those are map tools rather
  than interface. Escape brings the panels back.
- **Collapsible terrain panel** — a pill in the map corner that expands to the
  layer/relief/colour controls, so it stops covering the terrain you're reading.
- **Offline regions manager** — one dialog to browse the region catalogue and
  follow or manage downloads; its toolbar button shows download progress and
  routing readiness on every screen.
- **Editing tools behind a Tools toggle**, grouped by what they do; the POI
  layers and undo stay on the always-visible strip.
- **Typed waypoint markers** for fuel, water, camps, food, lodging, parking,
  repairs, medical help, viewpoints, hazards, roadblocks, ferries, borders,
  restrooms, information and picnic areas. Unknown imported GPX symbols remain
  intact and use a safe generic icon.
- **Agent map annotations** can place a session-only track and typed markers on
  the planner, editor, or Explore map without modifying the open GPX. They stay
  visible across map-mode switches and disappear on reload.

## File handling

- **Parsing** via DOMParser: tolerant of attribute order, quoting style,
  namespace prefixes and self-closing tags. Reads `<trk>` (concatenating
  segments), `<rte>` route files, and file-level `<wpt>` waypoints.
- **Writing** GPX 1.1 with proper namespace declarations, XML escaping, and
  preservation of per-point elevation, timestamps and waypoints.
- Upload by drag-and-drop or picker; existing library files are never silently
  replaced by a local file with the same name.

## Backend (Go, `internal/server`)

- Ships as a **single binary**: the React build is embedded with `go:embed`
  and served from the same origin as the API, so deploying is one file plus a
  directory of tracks.
- GPX library: list, read, write, upload, delete — all filename-sanitised
  against path traversal. Saves are atomic, and uploads are create-only, so an
  interrupted write or duplicate local filename cannot damage an existing
  track. Tracks default to the `gpx` subdirectory of the XDG data directory;
  elevation tiles default to the `tiles` subdirectory of the XDG cache
  directory.
- `POST /elevation/batch` chunks large lookups to the upstream DEM limit and
  stitches results back in order.
- Elevation works with no setup: ~30 m terrain-RGB tiles are the default, a
  self-hosted opentopodata service takes over when `-elevation-host` is set,
  and disabling tiles selects the public Open-Meteo API. All three are
  normalised to one response shape.
- **Offline elevation**: with `-elevation-tile-cache`, fetched terrain tiles
  are kept on disk, so a corridor planned at home still profiles in the field
  with no network.
- **Tiles download ahead of use.** While planning, the terrain covering the
  visible map is fetched in the background with a progress readout; pan
  somewhere else and it follows. Areas too large to be worth caching are
  reported rather than downloaded.
- A privacy-sensitive, quota-bound response cache persists fuel, places, POIs,
  routes, surface, API elevation and approved map resources with hashed keys,
  atomic files, restrictive permissions and scope-specific clearing.
- `-offline-mode cache-only` blocks every Go outbound path before transport;
  misses return immediately as `offline_cache_miss`.
- Runtime offline switching uses the same protected management boundary as pack
  changes, cancels the active outbound generation and never disables cache reads.
- Periodic structured diagnostics report only aggregate cache inventory,
  hit/miss/stale counts, outbound status classes and timing, queue pressure,
  elevation-tile usage and pack-state counts. They never log travel data.
- Small Go HTTP backend; the command interface uses `urfave/cli`, and embedded
  routing uses Broom.

---

## Not done yet

- **Arbitrary public raster basemap packs** — provider policies prohibit them;
  bounded OpenFreeMap vector packs are the supported exception.
- **Gates and seasonal closures** — barrier nodes and `:conditional` access
  are not in Broom's per-edge attributes, so access warnings do not cover them.
- **Mobile layout** — the creation screen is still desktop-shaped.
