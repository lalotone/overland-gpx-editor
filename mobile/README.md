# Overland for Android

A separate, touch-first frontend around the existing Overland backend and GPX
libraries. The Android app embeds Broom and routes locally. The desktop frontend
continues to use its existing entry point.

## Interface

- **Landscape** (a handlebar mount) uses the full width: sheets and Route
  details dock on the left and tracks fit into the visible map beside them.
- **My location** marks where you are and explains how to fix a denied
  permission or switched-off location.
- **Explore:** full-screen map, place search at the top, fuel/water/camp overlays
  at the bottom. Map layers, location, track fitting and **What's around here**
  are floating controls. Map credits stay on screen as one line and expand on tap.
- **Appearance:** Auto (follows the phone, live), Light or Dark, in the Map style
  panel. The dark theme recolours the app, not the map: terrain colours are data.
  Settings (appearance, fuel range, nearby radius) are saved with the draft,
  because the WebView's loopback origin changes at every launch and
  `localStorage` does not survive a restart.
- **What's around here** (Explore and Plan) lists water, huts and shelters,
  camping, fuel, motorcycle shops and viewpoints around the map centre (the
  crosshair in Plan), 2–30 km, using the desktop's shared search: one cached
  union query, reused for smaller radii and nearby points, cancellable. With a
  planned route each place says whether it is on the route or how far off it,
  and **Along route** lists them in riding order.
- **Plan:** map-first by default, with a round add-point button at the bottom
  right and route-info button on the left. **Route details** is one scrolling
  sheet: distance and elevation, distance-weighted surface (unknown kept
  separate), motorcycle **access warnings** grouped by restriction and drawn on
  the map, and a **fuel range** check against the stations along the route. Tap or pull up the route-points handle to reveal a panel with pinned
  Road/Dirt/Trail/Enduro profiles and save/share actions; only the point list
  scrolls. Drag numbered map controls to adjust the route. An info button opens
  distance, elevation and moving-time details over the map.
  **Save as draft** keeps the plan under a name outside the library; **Drafts**
  reopens, renames or deletes them.
- **Ride mode** (the arrow on the map) follows the planned route or opened
  track: distance and climb left, speed, next fuel and water, and an off-route
  alert by banner, vibration and tone. The map stays centred on you until you
  drag it, and the screen stays on. Without a route it shows position and speed.
- **Record this ride** keeps going with the screen off, in another app or after
  leaving ride mode; the arrow turns red. **Stop and save** adds it to the
  library, create-only like any other import. A ride interrupted by Android or a
  flat battery is offered as **Unsaved ride** at the next launch, to save,
  continue or discard.
- **Library:** import GPX, reopen saved tracks, edit with undo, reverse, crop,
  simplify, split, join, day-stage, refresh elevation and add waypoints. Multi-track
  inputs are presented as separate selectable tracks rather than silently merged.
  Each saved track has a trash button to delete its GPX file after confirmation.
  **Route details** also looks up imported GPX surfaces through Broom's
  `AnnotateTrack` API using the open routing region. It works offline, keeps
  ambiguous/unmatched sections unknown, and never changes the track. Surface
  lookup failures leave the distance/elevation summary and editing available.
- **Offline:** a split map overlay downloads the visible area or opens a region
  browser. The browser has City, Region/comunidad and Country views, a prominent
  Downloaded section, in-use badges, saved map areas and explicit partial states.
  Routing, maps, terrain and points of interest can each be downloaded alone.
  Selecting a region shows separate progress for routing, vector maps, elevation,
  fuel prices, fuel stations, water and campsites. City search uses the shared
  Nominatim client; cities use their own map bounds plus a covering routing extract.
  Area downloads check routing
  coverage and the pack estimate, then prepares the matching Broom region and a
  vector-map/elevation/POI/fuel pack. Its progress turns into a stop-downloads
  control while jobs run. Views outside one covering region or provider limits
  need to be narrowed. Map packs cover zooms 5–14; vector sources can overzoom
  their native tiles. Routing downloads the provider's complete regional extract,
  which can be much larger than the visible map area.

Regional downloads process up to 100,000 resources in bounded batches of 128,
with four vector-tile workers under the shared four-request provider limit. One durable pack owns every batch, so later batches
cannot evict earlier downloaded tiles. Areas beyond that limit, such as most
countries, are downloaded as one pack per region, or per grid area where the
catalogue has no regions, behind the country's single routing extract; packs beyond the two
running jobs wait in the backend queue. Ordinary trip packs keep their
10,000-resource limit. Region manifests checkpoint batches and always flush their
terminal state; interrupted downloads can reuse existing cached resources.

Elevation (four workers), maps (four workers) and auxiliary data download in
parallel, under the shared provider limits. If the response cache reaches its
distinct-key admission rate, packs wait cancellably for the next minute window
without fetching those responses again or charging their byte budget twice.
Explicit byte-budgeted packs have a separate bounded allowance of up to 4,000
new keys/minute; passive requests retain their up-to-1,000 allowance. Actual
byte/entry quota exhaustion still stops the pack. Completed resource rows show
Downloaded immediately while other pack stages continue.

Map progress distinguishes cached resources, newly downloaded response bodies and
responses checked online without downloading the body again. Byte counters are
labelled as storage added, not network traffic. Retry progress includes checking
and pinning cached tiles. Saved packs retain their area/city/region/country kind
and show their bounding coordinates; older packs show their saved extent without
guessing that a regional name means whole-region coverage.

Routing progress polling does not inspect artifact contents. Broom 0.7's advisory
cache summary exposes whether its byte count is known, stale and when measured;
explicit verified inventory remains separate for storage management.

Large areas still respect storage and provider limits. In particular, the app
does not turn a large region into tiled Overpass harvesting: unsupported broad
place searches are marked **Provider limit** while map/elevation downloads proceed.
Search/download city areas for fresh places. It does not label a partial
city-sized map pack as a fully downloaded country. Native vector-source maximum
zooms are respected when preparing map packs.

The Online/Offline pill switches the backend's strict cache-only mode. Native
exports use Android's share sheet; opening a document uses the system picker.
Other apps can also **Share** a GPX attachment or **Open with → Overland**. This
works on a fresh launch and when Overland is already running. GPX, XML, plain-text
and binary attachment MIME types are accepted when the display name ends in
`.gpx`; unnamed attachments need an explicit GPX MIME type. Imports use granted
`content://` URIs, not arbitrary filesystem paths or download URLs.

Incoming files open after draft restoration. If a track has unsaved edits, a
**Shared GPX received** card offers Open or Dismiss, and opening uses the normal
replacement confirmation. Multi-track files use the existing track chooser.
Receiving a file never saves over a library entry. The private inbox retains up
to eight files of 16 MiB each until opened or dismissed; unfinished copies are
not visible to the UI.

Drafts are automatically saved to app-private storage, including planner controls
and the current editor document. They survive process restarts and APK updates.
Clear/reset is explicit. Library saves preserve filenames; imported files remain
create-only. Native imports and draft/share requests are limited to 16 MiB.

## Build an APK

The build script currently targets a **Linux x86-64 host and ARM64 Android**.
It uses Wails **v3.0.0-beta.25**, Go 1.27+, npm, Python 3, JDK 21 or 25, Android
SDK platform 36 and NDK r27c. Wails' generated Android host remains experimental.

From the repository root:

```sh
npm ci
sdkmanager 'platforms;android-36' 'build-tools;35.0.0' 'ndk;27.2.12479018'
export ANDROID_HOME="$HOME/Android/Sdk"
# Optional when the NDK is installed somewhere else:
# export ANDROID_NDK_HOME=/path/to/android-ndk-r27c
make android-debug
```

Output: **`build/android/overland-debug.apk`**.

```sh
adb install -r build/android/overland-debug.apk
adb shell am start -n co.overland.mobile/com.wails.app.MainActivity
```

Use `install -r`, not uninstall/install: uninstalling removes the library and
downloaded regions. The application ID is `co.overland.mobile`.

Set `JAVA_HOME` to a full JDK (with `javac`), not a JRE: Gradle needs the
compiler. For the **x86_64 emulator**, build a debug APK with
`OVERLAND_ANDROID_ABI=x86_64 bash mobile/build-android.sh debug`; the emulator's
ARM translation cannot run the Go library (it stops with SIGILL). Release
builds are always ARM64.

`make android-release` builds a production-mode APK at
**`build/android/overland-release.apk`**. Wails uses
the Android debug keystore unless `ANDROID_KEYSTORE_FILE`,
`ANDROID_KEYSTORE_PASSWORD`, `ANDROID_KEY_ALIAS`, and `ANDROID_KEY_PASSWORD`
are supplied. Store submission/AAB packaging is not part of this build target.

The script installs its pinned Wails CLI with CGO disabled under `mobile/bin/tools`
(no Linux GTK/WebKit development packages needed), generates the
Android shell under `mobile/build`, applies the checked adaptations in
`android/configure.py`, builds the mobile frontend, compiles `libwails.so`, and
runs Gradle. Generated output is ignored. It stays outside the root `build/`
directory, which the existing desktop cross-build deletes.

The Makefile targets copy the finished APKs into `build/android/`. You can also
run `bash mobile/build-android.sh debug` or `release` directly; the script leaves
its APKs in `mobile/bin/`.

The checked Android adaptations use Android Gradle Plugin **8.13.2** with Wails'
Gradle **9.2.1** wrapper so release lint supports Java 25. Set `JAVA_HOME` to
select a JDK when more than one is installed.

## CI and tagged releases

The **Mobile CI** workflow runs on pushes to `main` and pull requests. It builds
and type-checks the mobile frontend, runs the mobile Go tests with the race
detector and coverage, runs `go vet`, and runs the browser suite at both phone
sizes. Browser failure traces are uploaded as workflow artifacts. A native job
builds the debug APK and runs the Java import-boundary unit tests with Java 25.

Tags matching `v*` run the same mobile checks before publishing. The release
workflow builds the ARM64 release APK with Java 25, attaches
`overland-release.apk` to the GitHub release, and includes it in `SHA256SUMS`.

For stable signing across releases, configure repository secrets
`ANDROID_KEYSTORE_BASE64` (the base64-encoded keystore),
`ANDROID_KEYSTORE_PASSWORD`, `ANDROID_KEY_ALIAS`, and `ANDROID_KEY_PASSWORD`.
The workflow decodes the keystore into a temporary file and removes it after the
build. Without these secrets, Wails uses a runner-local debug key; APKs from
different runs will not have a stable signing identity for in-place updates.

## Preview and checks

```sh
npm run build:mobile
go -C mobile run ./cmd/preview --data /tmp/overland-mobile-preview
# Open the capability URL printed by the preview server.

npm run check:mobile
npm run test:mobile
go -C mobile test -race -cover ./host/...
go -C mobile vet ./host/... ./cmd/preview/...
make android-debug
bash mobile/build/android/gradlew -p mobile/build/android testDebugUnitTest --console=plain
```

`npm run dev:mobile` serves the UI on port 5174 and proxies API paths to the
standard desktop backend on port 8000. Filesystem draft storage is available in
the Android app and dedicated preview host, not the standard desktop server.
Native file dialogs are Android-only; browser preview uses browser files.

Startup serves the mobile UI and native draft/import endpoints immediately while
the backend verifies local caches, restores download pins and opens routing in
the background. Navigation and local GPX editing remain usable. A small notice
reports startup progress or failure; map tiles wait for the backend configuration
so startup cannot bypass offline policy through public-provider fallbacks.

Mobile browser tests use two phone sizes. They check file identity, create-only
imports, editing/undo, draft restoration, routing profiles and permits, unknown
elevation preservation, map-first layout, and combined area downloads.

For an attached debug build:

```sh
PID=$(adb shell pidof co.overland.mobile)
adb forward tcp:9222 localabstract:webview_devtools_remote_$PID
node mobile/e2e/device-smoke.mjs --prepare
node mobile/e2e/device-restart.mjs
```

Older Android System WebViews (emulator images among them) reject a DevTools
call Playwright's `connectOverCDP` makes. `device-smoke-cdp.mjs` runs the same
smoke check over raw DevTools (`cdp.mjs`) and works with any WebView:

```sh
node mobile/e2e/device-smoke-cdp.mjs --prepare
```

The smoke script explicitly downloads **Monaco**, then verifies all four riding
profiles in cache-only mode. The restart script checks recovery of the existing
draft without editing it. Set `ANDROID_SERIAL` when multiple devices are attached.
Debug WebViews can also be inspected in Chrome at `chrome://inspect`.

## Architecture

The mobile Go module depends on the parent module through a local `replace`.
Wails stays out of the existing server/CLI module. `frontend/src` imports shared
logic from `src/lib` and reuses the map-rendering components; it does not import
the desktop App or its CSS.

Wails boots the Android process and native APIs. Its asset handler supplies a
bootstrap page that navigates the WebView to a loopback server on a random port.
That server mounts the existing Chi handler and mobile assets. A random
capability is exchanged for an HttpOnly, SameSite cookie; every resource/API
request requires it. The cookie stays in the WebView, and navigation is limited
to the app's specific origin. External HTTPS links open outside the app. This
preserves HTTP bodies, statuses, query parameters, cookies and binary map tiles
that Wails' Android asset transport does not carry fully.

`host` adds only native import/share/location endpoints and atomic draft storage.
Android receives single-file `ACTION_SEND` and `ACTION_VIEW` intents through the
single-task activity. A bounded background worker copies the granted URI into a
private staging directory and atomically publishes it. The capability-protected
`GET /mobile/incoming` and `GET /mobile/incoming/{id}` endpoints expose pending
files independently of routing startup. `DELETE /mobile/incoming/{id}`
acknowledges them; reads never consume an import. Original filenames are metadata,
and generated IDs plus `os.Root` confine inbox access. This avoids losing cold
shares before the WebView mounts or replaying a file on activity recreation.
GPX files, responses, elevation tiles and Broom data live under Android's private
files directory; downloaded data is not placed in the OS-evictable cache. The
map and elevation caches use available device storage rather than fixed GiB
budgets. Writes retain a 64 MiB free-space margin; both caches share the same
filesystem space. There is no fixed saved-pack count, and retries reuse an
incomplete pack's identity. Metadata is included in storage accounting. The
200,000-entry index bound and per-job/worker limits still bound memory and
provider traffic. Downloaded pack entries and
terrain tiles are pinned, including across restarts. Broom retains its
own independent managed cache. Android preparation uses one builder job and one
concurrent route query.

Recording is native and independent of both the WebView and the Go host.
`RideService` is a `location` foreground service, separate from Wails' data-sync
one. `RideLocation` owns the single GPS subscription shared with ride mode, and
`RideJournal` appends every accepted fix to `overland/ride/active.jsonl` under
the private files directory. The page controls it through `OverlandRide` and
polls its state. `GET /mobile/ride?from=` reads the journal in bounded pieces at
line boundaries. `DELETE /mobile/ride?size=` clears it only if the page has seen
every byte, so late points are never lost. Saving goes through the normal
create-only `/upload`.

Background location permission is not requested. Recording therefore has to
start while Overland is open, and Android 14+ may refuse to restart it after
killing the app; the journal survives either way. The service depends on real
device behaviour that unit and browser tests cannot show: check it on a phone
with the screen off after changing it.

A Go watcher follows backend download jobs and manages Wails' data-sync
foreground service independently of WebView timers. Android can still terminate
an app or time-limit background work. Backend atomic writes and existing
preparation/cache reuse handle interruption; the area button can retry.

The native library is linked with 16 KiB segment alignment (every `LOAD` segment
at `0x4000`, APK zip-aligned for 16 KiB). Physical testing has used a Pixel 10
Pro XL (Android 17, Vanadium 153, 4 KiB pages). Emulator testing covers Android
16 (Pixel 7 image, 4 KiB pages) and Android 15 with **16 KiB pages**: launch,
Monaco download and graph build, and routing in all four profiles in cache-only
mode, with the x86_64 debug build.

## Platform notes

- **No `os.Root.Chmod` in the server.** It needs the `fchmodat2` syscall, which
  Android's app seccomp policy can answer by killing the process (SIGSYS)
  rather than with an error; it crashed the app at launch on Android 16.
  `chmodIn` uses `fchmod` on a descriptor opened through the root instead, and
  a test keeps `Root.Chmod` out of `internal/server`.
- **Back goes through `OnBackPressedDispatcher`.** With `targetSdk 36`, Android
  16 enables predictive back and no longer calls `onBackPressed`.
- **Edge to edge.** Android 15+ draws the app under the system bars and the
  WebView reports zero safe-area insets. `OverlandChrome` (a two-method native
  interface) supplies the insets as `--safe-*` CSS variables and sets light or
  dark bar icons to suit the theme; a short scrim keeps the status bar legible
  over the map.
- **Launch** shows one continuous splash: the Android 12+ system splash, the
  same mark on the Wails bootstrap page, then a splash inline in `index.html`
  that paints before any JavaScript and fades once the draft is restored, the
  backend answers and the map has drawn (at most 8 s).
