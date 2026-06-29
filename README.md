# ParcelScape

A climate-action landscape designer grounded in real public data. Given a Massachusetts address, ParcelScape fetches the actual parcel boundary, soil series, and ecological context from live government APIs — then (in future phases) uses that data to generate a native-plant landscape plan tuned to the site's real conditions, quantifying the climate impact in carbon, water, and emissions saved.

## Phase 1 — Site Resolution Spine (this repo)

A Cloudflare Worker (Hono + TypeScript) that resolves a Massachusetts address into a cached, typed `SiteProfile`:

1. **Geocode** — US Census Geocoder → `[lng, lat]` + parsed address components
2. **Parcel** — MassGIS L3 Parcels → polygon geometry, lot size, zoning, year built, `LOC_ID`
3. **Soil** — USDA SSURGO → dominant soil series, drainage class, hydric flag

When a geocoded point lands on more than one parcel, the API returns an `ambiguous` response with candidates so the caller can let the user confirm the right lot. Resolved profiles are cached in Workers KV by `LOC_ID`.

## Stack

| Layer | Choice |
|---|---|
| Runtime | Cloudflare Workers |
| Router | Hono (TypeScript) |
| Cache | Workers KV (keyed by `LOC_ID`) |
| Tests | Vitest (offline, mocked fetch) |
| Geometry | Turf.js (planned Phase 2+) |

## Run it

```bash
pnpm install
pnpm dev
```

```bash
# Resolve an address
curl 'http://localhost:8787/api/resolve?address=10+Example+St,+Norfolk,+MA+02056'

# Resolve a known parcel directly (cache-first)
curl 'http://localhost:8787/api/resolve/by-loc?locId=F_100000_2000000'
```

## Test & typecheck

```bash
pnpm test       # vitest run — 18 tests
pnpm typecheck  # tsc --noEmit
```

## Endpoints

| Endpoint | Description |
|---|---|
| `GET /health` | Liveness check |
| `GET /api/resolve?address=` | Address → `SiteProfile` (or `ambiguous` candidates) |
| `GET /api/resolve/by-loc?locId=` | Parcel LOC_ID → `SiteProfile` (cache-first) |

Error responses use a typed envelope: `{ status: "error", stage, code, message }`.

## Roadmap

- **Phase 2:** Wetlands (USFWS NWI) + ecoregion (EPA L3/L4) — the `null` fields in `SiteProfile` today
- **Phase 3:** Native-plant engine — D1 plant dataset filtered by ecoregion, soil drainage, and sun/shade; tunable zone controls (lawn ↔ habitat triangle)
- **Phase 4:** Climate scorecard — carbon sequestration, water retention, emissions delta
- **Phase 5:** MapLibre GL JS UI — parcel map, zone editor, plan export

See [`docs/superpowers/specs/`](docs/superpowers/specs/) for the full design spec and [`docs/superpowers/plans/`](docs/superpowers/plans/) for the Phase 1 implementation plan.
