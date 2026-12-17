<div align="center">

# GPX Editor

**A route planner and track editor for offroad, overlanding and motorbike riding.**

Terrain-first mapping, elevation numbers that do not lie, and a real editor —
shipped as one self-contained binary.

[![Go](https://img.shields.io/badge/Go-1.27%2B-00ADD8?logo=go&logoColor=white)](https://go.dev)
[![React](https://img.shields.io/badge/React-18-61DAFB?logo=react&logoColor=black)](https://react.dev)
[![Go dependencies](https://img.shields.io/badge/Go%20dependencies-12-brightgreen)](go.mod)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)

</div>

<p align="center">
  <img src="docs/screenshot.webp" width="900"
       alt="Planning a dirt route in the Pyrenees: contour basemap with hillshade, the route coloured by surface, and a sidebar showing distance, elevation, a 100% unpaved surface breakdown and the route points.">
</p>

---

Most GPX tools are built for road cycling or running. This one is built around
the questions you actually ask before a dirt ride: how steep is that climb, how
high does the route get, what does the terrain look like under it, how far
between fuel stops — and can I cut somebody else's 400 km Wikiloc track down to
the part I want.

- 🗺️ **Terrain-first mapping** — contours, hillshade relief, satellite, and live
  ground elevation under the cursor
- 📐 **Honest numbers** — elevation gain that filters GPS noise instead of
  inflating totals by 10–50%, and slope measured over real distance
- ✂️ **A real editor** — crop, split, day-stage, simplify and repair elevation
  on any track you load
- 🏍️ **Motorbike routing** — embedded Broom routing with road / dirt / trail / enduro
  profiles, OSM surface annotations and no remote route service
- 🧭 **Prepared for dead zones** — viewed resources and trip packs survive a
  restart, with a strict cache-only mode that makes no upstream requests
- 📦 **One binary** — the React app is embedded in the Go server with
  `go:embed`. Copy ~20 MB to a machine and run it: no runtime, no dependencies,
  no container needed

---

## Install

An Android app with a separate map-first mobile frontend lives in **[mobile/](mobile/README.md)**.
It embeds the same Go backend and Broom engine, with native GPX import/sharing,
on-device routing, and offline downloads.

Grab the archive for your platform from
[Releases](https://github.com/lalotone/overland-gpx-editor/releases), unpack
it, and run the binary. It serves the whole app — frontend, API and track
library — on <http://localhost:8000>. There is nothing else to install.

```bash
tar xzf gpx-editor-linux-amd64.tar.gz
cd gpx-editor-linux-amd64
./overland serve
```

On Debian, Ubuntu, Fedora or RHEL there are packages instead:

```bash
sudo apt install ./gpx-editor_0.1.0_amd64.deb     # or
sudo dnf install ./gpx-editor-0.1.0-1.x86_64.rpm
```

They install `/usr/bin/overland` and leave an example systemd unit in
`/usr/share/doc/gpx-editor/`. It is deliberately not registered with systemd:
the user, the library directory and the listen address are yours to choose,
and a package that silently starts serving on `:8000` is not a nice surprise.

The binaries are unsigned, so both desktop platforms will object once:

- **macOS** — Gatekeeper quarantines the download. Clear it with
  `xattr -dr com.apple.quarantine ./overland`, or right-click → Open.
- **Windows** — SmartScreen warns about an unrecognised app. More info →
  Run anyway.

Each release ships `SHA256SUMS`; check a download with
`sha256sum -c SHA256SUMS --ignore-missing`.

### Or build it

**To build:** Go 1.27+ and Node 18+. **To run:** nothing at all.

```bash
git clone https://github.com/lalotone/overland-gpx-editor.git
cd overland-gpx-editor
make            # installs npm deps, builds the frontend, builds the binary
./overland serve    # http://localhost:8000
```

That is the whole app — frontend, API and track library in one process. Tracks
live as plain `.gpx` files in `$XDG_DATA_HOME/overland/gpx` (normally
`~/.local/share/overland/gpx`), so your library stays readable by every other
tool you own and the rest of the app data has room alongside it.

The CLI has three commands:

```bash
# Start the web app and API.
./overland serve [options]

# Add one or more files to a library without replacing existing tracks.
./overland import [--data-dir DIR] [--user NAME] FILE...

# Manage passkey accounts for serve --auth.
./overland user add|list|show|update|enroll|revoke|logout|delete
```

Process managers that pass the port ahead of the command can use
`./overland --port N serve …`, which listens on `127.0.0.1:N` in place of
`--addr`.

Run `./overland serve --help` for server and elevation options, or
`./overland import --help` for import usage. Both commands read `DATA_DIR` and
default to `$XDG_DATA_HOME/overland` (normally `~/.local/share/overland`),
where each account's tracks and trip packs live under `owners/`. Without
`--auth` everything belongs to the `local` owner; `import --user NAME` puts
files into one account's library.

Agents can control the open planner and track editor through an optional local
MCP Streamable HTTP endpoint:

```bash
./overland serve --mcp                        # http://127.0.0.1:8009/mcp
./overland serve --mcp --mcp-addr 127.0.0.1:9009
```

The MCP endpoint listens on its own loopback address rather than on `--addr`,
so a reverse proxy in front of the app cannot reach it. Behind a proxy, run the
server with `--behind-proxy`: it withdraws the implicit loopback trust that a
proxy would otherwise hand to every remote client, and offline management then
requires `OFFLINE_ADMIN_TOKEN`.

It exposes route controls, typed GPX waypoints, editable track geometry,
explicit planner/editor/Explore switching, and session-only map annotations,
plus library opening, POI loading, and an `overland://view` resource containing
the current map and planning context. The endpoint uses the standard MCP
Streamable HTTP transport, rejects non-loopback clients, and never saves an
edit automatically. See **[docs/MCP.md](docs/MCP.md)** for setup, tools and the
local trust boundary.

`make cross` writes Linux, macOS and Windows binaries to `build/`, and
`make dist` archives them with `.deb`/`.rpm` packages and checksums the way a
release does. None of it needs a C toolchain, a container or a macOS runner,
since nothing here uses cgo — `make packages` does want
[nfpm](https://nfpm.goreleaser.com) on `PATH`.

> [!NOTE]
> The frontend build output is not committed, so
> `go install ./cmd/overland` produces an **API-only** binary. Build with
> `make` to get the app.

**Working on the frontend:** run `./overland serve` and `npm run dev` side by side.
Vite proxies the API paths to `:8000`, so the app uses the same URLs in dev as
it does inside the binary.

**Running it as a service:** the server listens on loopback by default and has
no authentication unless you start it with `--auth` (see
[Passkey sign-in](#passkey-sign-in)). Turn that on, or put it behind a reverse
proxy with its own auth, before binding it to a public interface. Browser writes are loopback-only by default; pass one or
more exact `--allowed-origin https://planner.example.com` values for every
non-loopback UI origin, including a public same-origin deployment. Origin
checks reduce browser abuse but do not authenticate command-line or network
clients. Offline management on any non-loopback deployment additionally needs
`--trusted-ui-origin https://planner.example.com` (or an admin bearer token).

---

## Elevation

Out of the box the backend reads elevation from **terrain tiles** — ~30 m
Terrarium rasters, cached in `$XDG_CACHE_HOME/overland/tiles` (normally
`~/.cache/overland/tiles`). Nothing to configure and no per-point API quota to
run into.

Tiles are read locally rather than asked for a point at a time, which is why
they are the default: a 95 km route needs 27 tiles (2.6 MB) and about 5
seconds cold, then costs nothing, and a cached area keeps working with no
signal. The trade is bandwidth — tiles are ~100 KB each against a few KB of
JSON for the same route — and opening the planner zoomed out caches ~22 MB
for the region you are looking at.

While you plan, tiles for the visible area download in the background with a
progress readout on the map; pan somewhere else and it follows. Zoomed far
out the view runs to thousands of tiles, so only its middle is cached and the
readout says so. Elevation still works everywhere either way — anything not
cached is fetched on demand.

Two alternatives:

```bash
# A DEM you already run. Takes precedence over tiles.
./overland serve --elevation-host http://dem.lan:30110 --elevation-dataset srtm30m

# The free non-commercial Open-Meteo API. No downloads, but Copernicus 90 m
# and a daily request quota — 90 m postings smooth out exactly the gradients
# that matter on a trail. One Pyrenean point reads 1539 m from it and 1920 m
# from 30 m tiles.
./overland serve --elevation-tiles=false
```

Whichever you use, tracks that already carry `<ele>` data display and analyse
correctly with no elevation service reachable at all.

## Offline use

The Go server keeps policy-permitted provider responses in
`$XDG_CACHE_HOME/overland/responses` (normally
`~/.cache/overland/responses`). Offline data is downloaded by region, the same
way as on Android: open **Offline regions** (next to Work offline on every
screen) and pick a city, region or country under **Add region**. A region has
four resources that download separately, as in OsmAnd: **Routing** (the Broom
extract, needed to plan routes even online), **Maps** (vector tiles, zooms
5–14), **Terrain** (elevation) and **Points of interest** (fuel stations and
prices, water, campsites). Maps, terrain and POIs are fetched as you view them
while online, so download them only for areas you will ride offline. Each has
its own button in the region view; **Download everything** or **Download the
rest** takes whatever is missing. For a country, routing is one country-wide
download (so routes cross its regions), shown as four steps with the current
activity in plain words; maps, terrain and POIs download region by region, and
the country's region list shows each region's progress per resource.
One map pack holds at most 100,000 resources, so a large country downloads its
maps region by region while routing uses the single country extract. Most
countries are one extract with no catalogue regions (Geofabrik divides only
about 18, Spain and France among them); those are split into a grid of map
areas instead, each of which can also be downloaded on its own. Two packs run at a time; the rest wait in the
server's queue, so closing the browser does not stop them.
The **Downloads** tab shows routing stages and per-resource progress, lets you
stop downloads, switch routing to another downloaded region, resume partial
map downloads and remove stored ones. The button itself doubles as a status
indicator. Nothing downloads implicitly: opening a GPX or panning the map
starts no offline work. Interrupted downloads reuse their existing manifest.

In the default `auto` mode, **Work offline** switches the running server and UI
to deterministic no-network operation immediately; **Go online** re-enables
provider traffic. Starting with `--offline-mode cache-only` is an operator lock
and cannot be overridden by the browser. Cached data is served with its source
and cache date; unknown resources fail immediately without bypassing the server
or stopping GPX editing. It does not make the web UI available when the browser
cannot reach the Go server itself.

Routing is separate from response-cache trip packs. Broom stores OSM extracts,
elevation sources, prepared graphs and profile metrics in
`$XDG_CACHE_HOME/overland/routing` (normally `~/.cache/overland/routing`).
Regions are chosen in **Offline regions**, which also shows preparation
progress and cancellation. Preparation runs in the background, and completed
route queries are entirely local. Updates,
pinning and pruning remain available through the management API. A strict
cache-only server can open installed regions but never downloads missing data.

For unattended startup, use:

```bash
./overland serve --routing-region spain/aragon --routing-prepare
```

`--routing-graph` opens a trusted application-built Broom graph instead of one
managed by region; use this for cross-border union graphs. Routing has no public
provider fallback. Without prepared data it reports that routing data is needed
while GPX loading and editing continue to work.

Motorcycle profiles require explicit motor permission on non-motor paths by
default. Enable **Restricted access** when you have a permit for restricted
ways: it allows access-restricted roads and supported paths, including private
access and gates/chains you have permission to pass. This applies to the whole
planned route, defaults off, and resets when you clear the planner. One-way rules,
turn restrictions and impassable obstacles still apply.

**Enduro** uses an Overland adaptation of Broom's road-registered motorcycle BRF,
with the same default preferences and the permit option. The **Upload session BRF** icon beside the profiles
lets you prepare a custom profile for the currently open graph. It is temporary:
no library file or browser storage is written, and it is released when removed,
on page exit, or after two hours. Switching routing regions requires a new upload.
Uploaded BRFs define their own access policy; the permit checkbox is disabled
for them.

After a Broom upgrade, the active managed region updates automatically when
online. Its previous graph remains usable while it rebuilds, and **Offline
regions** shows progress. In cache-only mode the update waits until you return
online. Failed or paused updates can be resumed from the same view.

Broom 0.13 moves to build pipeline 4, which enforces more via-way turn
restrictions, so regions built by earlier releases go through that update once.
Missing or corrupt metrics are regenerated locally; filesystem access failures
are reported instead of silently retried as writes. Damaged graphs still
require explicit repair or update.

OpenFreeMap is cached through the backend and supports bounded trip-pack
prefetch by default. Attribution remains visible, and the source can be
overridden or bulk fetching disabled at startup. OSM, OpenTopoMap and CyclOSM
are cached only as they are viewed and are never area-prefetched. Esri
satellite imagery and the relief shading remain browser-direct and are not
stored by the server. An OpenFreeMap
failure produces a dismissible structured warning and never silently switches
the selected map to another provider. See
**[docs/OFFLINE.md](docs/OFFLINE.md)** for provider and privacy details.

The server prints aggregate cache, outbound, elevation-tile and pack counters in
one aligned, human-readable table per minute. `--stats-log-interval 0` disables
it. The summaries contain no URLs, searches, coordinates, cache keys, response
bodies or pack identities.

### Passkey sign-in

`--auth` puts passkey (WebAuthn) sign-in in front of the whole app: the page,
its bundle, the API, tiles and the MCP browser bridge. Accounts are created by
the operator from the CLI; there is no sign-up over HTTP.

```bash
./overland user add alice                  # prints a single-use enrollment link
./overland serve --auth                    # http://localhost:8000
```

Open the link, create a passkey, and you are signed in. After that the browser
offers the passkey on the sign-in button; nobody types a username. Signed-out
visitors see a generic 404 page with only a **Sign in** button, and the app is
named only on the enrollment page, once the server has accepted the link.

| Command | Does |
| --- | --- |
| `user add <name>` | Create an account and print an enrollment link (24 h, `--ttl`) |
| `user enroll <name>` | New link: an extra passkey, or recovery after losing them all |
| `user list` / `user show <name>` | Accounts, and one account's passkeys |
| `user revoke <name> <id>` | Remove one passkey by ID prefix and end that account's sessions |
| `user update <name>` | `--rename NEW`, `--disable` or `--enable` |
| `user logout <name>` | End every session of that account |
| `user delete <name>` | Remove the account, its passkeys, sessions, tracks, drafts and trip packs (`--keep-data` leaves the files) |

Each account has its own library, trip packs and search cache; nobody sees
anyone else's. Server-wide settings — the offline mode, which routing region
is prepared, the shared cache — are the operator's:

```bash
./overland serve --auth --auth-operator alice   # repeat for more operators
```

Everyone else sees routing status read-only and downloads maps for the
prepared region. Without an operator those settings are reachable only with
`OFFLINE_ADMIN_TOKEN`; `serve` warns at startup.

Passkeys bind to a host name, never an IP address:

- `--auth-origin` is the URL browsers use. It must be `https://host`, or
  `http://localhost:PORT` for local use, and defaults to
  `http://localhost:<port of --addr>`. A visit through `127.0.0.1` on that port
  is redirected to `localhost`.
- Enrollment links use the same origin: `user` reads `AUTH_ORIGIN`, or pass
  `--origin`.
- Behind a reverse proxy, terminate TLS there, set `--auth-origin
  https://your.host --behind-proxy --allowed-origin https://your.host`, and
  **preserve the `Host` header**: sign-in POSTs compare `Origin` with
  `Host`. The auth origin doubles as the trusted UI origin, so signed-in
  users can build trip packs without a further flag.
  `serve` warns at startup about origin settings that leave nobody able to
  sign in.
- The session cookie is `SameSite=Strict` and bound to that one origin, so
  `--auth` does not work with a frontend served from a different origin
  (`VITE_API_BASE`). `npm run dev` doesn't carry it either; test sign-in against
  the built binary (`npm run test:e2e:auth`).
- `/healthz` stays open for liveness probes. Everything else, including CLI
  clients carrying `OFFLINE_ADMIN_TOKEN`, needs a browser session.

The account database (`--auth-db`, default
`$XDG_CONFIG_HOME/overland/accounts.db`, created `0600`) holds usernames,
random 64-byte user handles, passkey public keys with their sign counters, and
SHA-256 hashes of session and enrollment tokens. It stores no email addresses,
passkey labels, IP addresses, user agents or sign-in history. Usernames refuse
`@`, so an email cannot end up there by accident. Sessions last 30 days,
sliding, and survive restarts. The mobile app never uses any of this: it keeps
its own per-launch loopback capability.

Account details stay there. The backend files each account's data under an
opaque key derived from its handle with a secret in `owner.key`, created
`0600` beside the account database the first time `serve --auth` runs. A data
directory on its own cannot be linked back to accounts; that takes both
files. **Back up `accounts.db` and `owner.key` together:** without the key the
owners' directories cannot be recomputed, and every account loses its library.
Deleting an account deletes its directory too. Stop the server first, or
restart it afterwards, so it drops the account's trip packs from memory.

---

## Configuration

Every value has a working default; copy `.env.example` to `.env` to change any.
Backend flags win over the environment; the `VITE_` values are baked into the
bundle at build time.

| Variable | Side | Default | Purpose |
| --- | --- | --- | --- |
| `ADDR` | backend | `127.0.0.1:8000` | Listen address; use a public interface only behind authentication |
| `MCP` | backend | `off` | Enable local Streamable HTTP MCP control on its own loopback listener |
| `MCP_ADDR` | backend | `127.0.0.1:8009` | Address for the MCP endpoint; refuses anything but loopback, and is never behind the proxy |
| `AUTH` | backend | `off` | Require passkey sign-in for the whole app; accounts come from `overland user` |
| `AUTH_ORIGIN` | backend | `http://localhost:<port>` | Public URL browsers use with `AUTH`; `https://host`, or `http://localhost:PORT` |
| `AUTH_DB` | backend | `$XDG_CONFIG_HOME/overland/accounts.db` | Passkey account database shared by `serve --auth` and `user`; `owner.key` is created beside it |
| `AUTH_OPERATORS` | backend | *(empty)* | Comma-separated accounts allowed to change server-wide state with `AUTH`: offline mode, routing regions, the shared cache |
| `BEHIND_PROXY` | backend | `off` | The server runs behind a reverse proxy; withdraws implicit loopback trust, so management needs `OFFLINE_ADMIN_TOKEN` and the relay needs `ALLOWED_ORIGINS` |
| `DATA_DIR` | backend | `$XDG_DATA_HOME/overland` (`~/.local/share/overland`) | Private data: each owner's tracks, drafts, trip packs and search cache under `owners/` |
| `NOMINATIM_URL` | backend | `https://nominatim.openstreetmap.org` | Nominatim-compatible place-search service exposed through runtime config |
| `ALLOWED_ORIGINS` | backend | *(empty)* | Comma-separated exact browser origins allowed to call the API |
| `OFFLINE_CACHE_DIR` | backend | `$XDG_CACHE_HOME/overland/responses` | Persistent provider cache; an explicitly empty value disables persistence |
| `OFFLINE_CACHE_MAX_BYTES` | backend | `1GiB` | Quota for responses cached while browsing; least-recently-used entries are evicted past it. Downloaded regions are not counted: they are limited only by free disk space, less a 64 MiB margin. `available` lets browsing use free space too |
| `OFFLINE_CACHE_MAX_ENTRIES` | backend | `1000000` | Generic cache entry/inode guard; the index costs about 0.9 KB of memory per entry in use, and a large country needs several hundred thousand |
| `OFFLINE_MODE` | backend | `auto` | `auto` or strict no-outbound `cache-only` |
| `OWNER_DOWNLOAD_MAX_BYTES` | backend | `0` (no cap) | With `AUTH`, the most one account's trip packs may store, for example `20GiB` |
| `STATS_LOG_INTERVAL` | backend | `1m` | Privacy-safe aggregate cache/outbound log interval; `0` disables it |
| `UPSTREAM_CONTACT` | backend | project URL | Contact included in the outbound User-Agent |
| `TRUSTED_UI_ORIGIN` | backend | *(loopback UI only)* | Exact non-loopback UI origin allowed to manage offline data |
| `OFFLINE_ADMIN_TOKEN` | backend | *(empty)* | Bearer token for non-loopback management clients |
| `ROUTING_CACHE_DIR` | backend | `$XDG_CACHE_HOME/overland/routing` | Broom sources, graphs and metrics; empty disables routing |
| `ROUTING_REGION` | backend | *(empty)* | Canonical Broom region to reopen or prepare |
| `ROUTING_GRAPH` | backend | *(empty)* | Trusted application-owned Broom graph, including cross-border unions |
| `ROUTING_PREPARE` / `ROUTING_UPDATE` | backend | `off` | Prepare or explicitly refresh `ROUTING_REGION` at startup |
| `ROUTING_JOBS` / `ROUTING_CONCURRENCY` / `ROUTING_TIMEOUT` | backend | `2` / `4` / `45s` | Preparation parallelism and route-query bounds |
| `ROUTING_INDEX_URL` / `ROUTING_METADATA_INDEX_URL` | backend | `https://oms.rbel.co/routing/osm/index-v1.json` and `…/index-v1-nogeom.json` | Region catalogue; the project's [oms](https://code.rbel.co/rubiojr/oms) mirror of Geofabrik by default |
| `ROUTING_PBF_BASE_URL` / `ROUTING_DEM_BASE_URL` | backend | `https://oms.rbel.co/routing/osm` / `…/routing/skadi` | OSM extract and DEM sources; the oms mirror of Geofabrik and the AWS Skadi set by default |
| `OVERPASS_URL` / `FUEL_URL` | backend | public services | Startup-only data-service overrides |
| `OPENFREEMAP_URL` | backend | `https://oms.rbel.co/maps/styles/liberty` | OpenFreeMap-compatible style source eligible for persistent proxying; the oms mirror of Liberty by default, `https://tiles.openfreemap.org/styles/liberty` for the public service |
| `OPENFREEMAP_ALLOW_BULK` | backend | `on` | Permit bounded trip-pack fetching from the configured source |
| `ELEVATION_TILES` | backend | `on` | Read elevation from ~30 m terrain tiles; `0` falls back to Open-Meteo |
| `ELEVATION_TILE_URL` | backend | `https://oms.rbel.co/elevation/terrarium/{z}/{x}/{y}.png` | Terrain-RGB tile template; the oms mirror of the AWS Terrarium set by default, `https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png` for the public bucket |
| `ELEVATION_TILE_ZOOM` | backend | `13` | Tile zoom — higher is finer and heavier |
| `ELEVATION_TILE_CACHE` | backend | `$XDG_CACHE_HOME/overland/tiles` (`~/.cache/overland/tiles`) | Where tiles are kept, so elevation works offline |
| `ELEVATION_TILE_CACHE_MAX_BYTES` | backend | `1GiB` | The same browsing quota for Terrarium terrain tiles; downloaded tiles are bounded by the disk |
| `ELEVATION_HOST` | backend | *(empty)* | Self-hosted opentopodata-style DEM. Takes precedence over tiles |
| `ELEVATION_DATASET` | backend | `srtm30m` | Dataset for `ELEVATION_HOST` |
| `VITE_API_BASE` | frontend | *(empty — same origin)* | Points the app at an authoritative remote backend; direct fallbacks stay closed until its config loads |
| `VITE_DEV_API_TARGET` | frontend | `http://localhost:8000` | Where `npm run dev` proxies the API |
| `VITE_ELEVATION_API` | frontend | *(empty — disabled)* | Optional direct DEM call if the proxy fails |
| `VITE_ELEVATION_DATASET` | frontend | `srtm30m` | DEM dataset name |

---

## Features

Full detail in **[FEATURES.md](FEATURES.md)**. In brief:

**Terrain** — OpenFreeMap vector maps / OpenTopoMap / CyclOSM / Esri satellite
/ shaded relief, plus a hillshade overlay that works over any base. Track
colouring by gradient or altitude. Live ground elevation under the cursor.

**Analysis** — distance, min/max altitude, gain/loss, moving time and average
moving speed from recorded timestamps, longest gap without fuel.

**Editing** — select a range on the elevation profile, then crop or split;
day-stage splitting; reverse; Douglas-Peucker simplify to a point budget;
elevation smoothing; refetch elevation from the DEM. All undoable.

**Planning** — click waypoints, drag to adjust, route with motorbike profiles,
place search, POI layers (fuel / water / campsites).

**Files** — tolerant parsing of `<trk>`, `<rte>` and `<wpt>` across exporter
quirks; GPX 1.1 output with proper namespaces, escaping, timestamps and
waypoints preserved.

---

## How the numbers are computed

Worth reading before you trust any figure the app shows:
**[docs/ACCURACY.md](docs/ACCURACY.md)**.

The short version — elevation gain is *not* a raw sum of positive differences.
That method over-reports by 10–50% on recorded tracks because it accumulates
GPS and barometric jitter. Elevation is smoothed over a 60 m distance window,
then accumulated with a 3 m noise floor using direction hysteresis. Slope is
always measured over a real distance denominator, never between two adjacent
points.

---

## Development

```bash
make           # install deps, build the frontend, build the binary
make run       # the above, then serve on :8000
make test      # go test + npm run verify
make check     # tests plus go vet, gofmt, tsc, eslint
make cross     # release binaries for linux/darwin/windows
make packages  # .deb and .rpm (needs nfpm)
make dist      # all of the above, archived with SHA256SUMS
make android-debug    # build/android/overland-debug.apk (Android SDK/NDK required)
make android-release  # build/android/overland-release.apk
npm run dev    # frontend dev server with HMR (needs ./overland serve running)
npx playwright install chromium  # once, for browser tests
npm run test:e2e                 # desktop/mobile map and offline UI flows
npm run test:e2e:auth            # passkey sign-in against the real --auth binary
```

Pushing a `v*` tag builds and publishes a release; every push and pull request
runs `make check`. Both live in [.github/workflows](.github/workflows).

Targets that need the npm toolchain install it themselves, so `make` works on a
bare clone.

How it fits together, the file tree and the HTTP API are in
**[docs/ARCHITECTURE.md](docs/ARCHITECTURE.md)**.

---

## External services

All are public and keyless. Attribution for map, OSM-derived and elevation data
is rendered on the map by Leaflet. The vector map and routing data default to
the project's own [oms](https://code.rbel.co/rubiojr/oms) mirror at
`oms.rbel.co`, which fetches each object once from the upstream service and
keeps it, so a fleet of overland installs does not hit OpenFreeMap, Geofabrik
or the AWS terrain bucket once per user. `OPENFREEMAP_URL`, the
`ROUTING_*_URL` variables and `ELEVATION_TILE_URL` point at another mirror or
straight at the public services.

| Service | Used for |
| --- | --- |
| [oms](https://code.rbel.co/rubiojr/oms) at `oms.rbel.co` | Default source of the OpenFreeMap Liberty map, of Geofabrik extracts and Skadi elevation for routing, and of Terrarium terrain tiles for elevation and, read straight from the browser, for the relief shading |
| [OpenFreeMap](https://openfreemap.org) | Vector base map (OpenStreetMap data), through the oms mirror by default |
| [OpenStreetMap](https://www.openstreetmap.org/copyright) | Raster library thumbnails and non-WebGL fallback — see the [tile usage policy](https://operations.osmfoundation.org/policies/tiles/) |
| [OpenTopoMap](https://opentopomap.org) | Contour base map (CC-BY-SA, low volume only) |
| [CyclOSM](https://www.cyclosm.org) | Surface/grade base map |
| Esri ArcGIS | Satellite imagery (attribution required) |
| [Broom](https://code.rbel.co/rubiojr/broom) | Embedded local routing over explicitly prepared OpenStreetMap and DEM data, fetched through the oms mirror by default |
| [Nominatim](https://nominatim.org) | Place search, throttled to one request/second and cached; switchable with `NOMINATIM_URL` |
| [Overpass](https://overpass-api.de) | User-triggered fuel / water / campsite POIs |
| [Spanish fuel-price feed](https://datos.gob.es/es/catalogo/e05068001-precio-de-carburantes-en-las-gasolineras-espanolas) | Official national snapshot, persistently cached with its publication time |
| [AWS Terrain Tiles](https://registry.opendata.aws/terrain-tiles/) | Elevation by default — mixed-source data with [source-specific attribution](https://github.com/tilezen/joerd/blob/master/docs/attribution.md) |
| [Open-Meteo](https://open-meteo.com/en/docs/elevation-api) | Elevation with `-elevation-tiles=false`; free endpoint is non-commercial and quota-limited |

These are shared community resources. Nominatim requests are serialized to its
one-request-per-second limit, and repeated place searches are cached. Public
raster basemap tiles are never prefetched; OSM, OpenTopoMap
and CyclOSM viewed tiles may use the bounded server cache for their
provider-permitted lifetime. Bounded OpenFreeMap vector packs are the explicit
supported exception.
For high-traffic, commercial or automated workloads, use contracted or
self-hosted services instead.

Backend request queues are process-wide, so several tabs share provider limits;
standalone direct-provider fallbacks retain their per-browser queues. A public
deployment still needs authentication (`--auth`, or an authenticating proxy)
and must publish the operator contact required by provider terms.

---

## Known limitations

- **No surface breakdown yet** — "% unpaved", `tracktype` / `smoothness`
  colouring. The biggest remaining gap for offroad planning.
- **No public raster basemap area downloads.** OpenFreeMap supports bounded
  vector packs; OSM, OpenTopoMap and CyclOSM remain viewed-tile caches only.
- **No access warnings** — `access=private`, gates and seasonal closures are
  not flagged.
- **Desktop-shaped.** The creation screen assumes a wide window.
- **Distance is 2D**, so steep tracks read very slightly short.
- **Authentication is opt-in.** Without `--auth` the backend reads, writes
  and deletes library files for anyone who can reach it; it defaults to
  loopback and rejects untrusted browser-originated writes, but that is not
  authentication. With `--auth` each account has its own library and trip
  packs, and only `--auth-operator` accounts change server-wide state.
- **No track sharing between accounts.** A track belongs to one account; the
  library is built so sharing can be added later, but nothing offers it yet.

---

## Contributing

Issues and pull requests are welcome. Before opening one:

1. Run `make check` — it has to be green.
2. Read [docs/ACCURACY.md](docs/ACCURACY.md) first if you are touching
   distance, elevation or slope. The methodology there is deliberate, and
   several obvious "simplifications" are the bugs it exists to prevent.
3. Keep `src/lib/` free of React and DOM globals, and keep Go HTTP dependencies
   limited to the existing Chi routing stack unless there is a concrete need.

| Document | Contents |
| --- | --- |
| [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) | How it fits together, file tree, HTTP API |
| [docs/ACCURACY.md](docs/ACCURACY.md) | How distance, elevation and slope are computed |
| [docs/MCP.md](docs/MCP.md) | MCP setup, tools, view resource and security |
| [FEATURES.md](FEATURES.md) | Complete feature reference |
| [AGENTS.md](AGENTS.md) | Conventions and workflow for coding agents |
| [.env.example](.env.example) | Every configuration variable |

---

## License

[MIT](LICENSE) © lalotone

Map data © OpenStreetMap contributors, ODbL. Tiles and routing come from the
third-party services listed above, each under its own terms.
