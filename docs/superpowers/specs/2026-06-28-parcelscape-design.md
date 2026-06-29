# ParcelScape — Design Spec

**Date:** 2026-06-28
**Status:** Draft for review
**Companion docs:** [recon-findings.md](../../recon-findings.md) (verified data endpoints + gotchas)

A climate-action landscape designer for the American lawn. Turns a real property —
pulled live from public parcel, soil, and ecological data — into a tunable landscape
plan that keeps the grass you actually use, designs the rest into native habitat, and
quantifies the climate impact in carbon, water, and emissions saved.

This spec captures decisions validated in the 2026-06-28 brainstorming/de-risking
session, where the full data pipeline and the geometry stack were verified end-to-end
against one real parcel (10 Example St, Norfolk MA) in the production language (TypeScript).

---

## 1. Architecture & stack (decided)

**Everything is TypeScript on Cloudflare.** Python was used only as a throwaway recon
tool and is not part of the product.

| Layer | Choice | Notes |
|---|---|---|
| Runtime | Cloudflare Workers | The 5 upstream data calls fan out server-side (browser CORS blocks them). |
| Router/API | Hono (TS) | Typed, Workers-native. |
| Geometry | **Turf.js** (pure JS) | Clip/area/buffer/point-in-polygon — verified Workers-compatible; reproduced shapely's clip numbers exactly. |
| Cache | Workers KV | Site profiles keyed by parcel `LOC_ID` (soil/ecoregion/geometry are static). |
| Plant data | D1 (SQLite) | Curated native-plant dataset, queried by ecoregion + conditions. |
| Blobs | **R2** | Derived solar sun-grids per `LOC_ID` (see §7). |
| Frontend | React **or** Svelte + **MapLibre GL JS** | Map, controls, live scorecard. Framework is an open call; Svelte tooling is available. |
| Basemap | **MassGIS 2025 Aerial Imagery** tiles | `tiles.arcgis.com/.../Massachusetts_Aerial_Imagery_2025/MapServer` — sharp to z23; offer a 2021/2023/2025 year toggle. Esri World Imagery as non-MA fallback. |
| Map editing | Turf + a draw tool (Terra Draw / maplibre-gl-draw) | Vertex editing of derived zones (§5). |
| Export | Server-rendered PDF | Plan + palette + phased schedule. |

**What runs where:** Worker = data fan-out, `SiteProfile` assembly, Turf geometry,
KV/D1/R2, PDF. Client = MapLibre map, the triangle control, polygon editing, live
scorecard. One raster step (Solar API GeoTIFF sampling) is a per-parcel precompute
(§7), the only thing to load-test against Worker memory.

## 2. Verified data pipeline (decided)

All five sources confirmed working on a real parcel. Full request shapes, corrected
endpoints, and gotchas are in [recon-findings.md](../../recon-findings.md). Summary:

1. **US Census Geocoder** — address → lng/lat. (Not every address resolves; needs a clean failure path.)
2. **MassGIS L3 Parcels** — `arcgisserver.digital.mass.gov/.../AGOL/L3Parcels_feature_service/FeatureServer/0` (the PRD's URL was dead). Point/where query → parcel polygon + assessor attrs (LOC_ID, lot size, zoning, year built, owner).
3. **USDA SSURGO** — POST SQL → soil series, drainage class, hydric, (pH via chorizon join).
4. **USFWS Wetlands** — fields are table-qualified (`Wetlands.WETLAND_TYPE`). On-parcel check + nearest-wetland distance.
5. **EPA Ecoregions** — query polygon layers 11 (L3) / 7 (L4), not `identify`.

Plus two supporting layers discovered during recon:
- **MassGIS Building Structures** — building footprints to subtract (note: 2011 "ROOFPRINT_SHIFTED" source can be offset/duplicated).
- **MassGIS 2016 Land Cover/Land Use** (vector) — coarse composition (Impervious / Developed Open Space / Deciduous Forest). **Caveat: "Developed Open Space" is a land-*use* bucket that swallows residential tree canopy and beds — do NOT treat it as accurate lawn vs. trees.** (See §5, §6.)

## 3. Site resolution — resolve by address, confirm on map (decided; bug-driven)

**Lesson from session:** geocode → point → point-in-parcel is unreliable. A "10 Example St"
point landed inside the neighbor's "12" parcel, and we rendered the wrong lot.

Flow:
1. Geocode the address.
2. Find candidate parcel(s): match on address (`ADDR_NUM`/`FULL_STR`) AND point
   intersection; if they disagree or multiple candidates, present them.
3. **User confirms the correct lot on the map** ("Is this your property? ◀ ▶").
4. Cache the confirmed `SiteProfile` by `LOC_ID`.

Communicate that boundaries are **assessor-grade, not survey-grade** — GIS-digitized
parcel area can differ from the assessor figure by 15–25% (observed), and the polygon is
a coarse digitization (often ~10 vertices), not a survey.

**Working boundary vs. legal parcel line (decided).** Two different things: the MassGIS
parcel line is the *legal-ish* boundary (approximate); the **fence is the functional /
use boundary** the homeowner actually mows — and fences are usually set inside the line
anyway. ParcelScape distinguishes them:
- The parcel line is the **starting proposal** and a soft cap.
- The user can **draw/adjust a fence boundary** in the confirm step (§5) — first-class.
- **The engine plans on the fence boundary whenever one is drawn**, otherwise the parcel line.
- Guardrail: default to not *recommending plantings outside the legal parcel line* (avoid
  designing on a neighbor's land); trimming inward to a fence is always allowed.

## 4. UI layout — docked-immersive (decided)

Full-bleed satellite map of the yard is the canvas. Controls are **solid docked
panels**, not translucent floats (keeps legibility/accessibility):
- Knobs in a docked left rail.
- Climate scorecard in a docked bottom strip.
- One small floating "site facts" pill.
- Plant palette as a slide-up drawer.
- **Mobile:** map on top, controls + scorecard in a draggable bottom sheet.

## 5. Auto-derive + "confirm your yard" (decided)

Before planning, decompose the parcel from real data, then let the user correct it —
**the correction step is load-bearing, not polish** (validated: data flagged a phantom
second roofprint and mislabeled a heavily-treed lot as "0 trees / 74% lawn").

- Subtract **building footprint(s)** (clipped to parcel — neighbor/duplicate prints drop out).
- Land cover gives a coarse first pass (impervious vs. open), but **canopy/beds are not
  reliably captured** — so existing trees/beds are user-confirmed, not trusted from data.
- Render each region as an **editable polygon**; user removes/merges/relabels/redraws;
  Turf recomputes areas live.
- Surface a **confidence flag** so clean lots skip straight through and only shaky ones
  (overlapping prints, stale vintage) interrupt.
- **Adjust working boundary to the fence (first-class).** The parcel line loads as the
  proposal; the user can drag vertices / trace their fence line over the sharp imagery to
  set the **fence boundary**. The engine plans on the fence boundary when present, else the
  parcel line (see §3). Sharp MassGIS 2025 orthos make tracing easy.
- The corrected map is the canvas the engine plans on; only the **tunable lawn** is
  reallocated — house, drive, confirmed trees are respected.
- Per-parcel precompute, cached by `LOC_ID`. (User edits — fence boundary, region fixes —
  are stored alongside and override the derived defaults.)

## 6. The controls — triangle + lenses (decided)

Two tiers, sorted by one rule: **competes for land/geometry → a triangle corner;
refines the planting → a lens chip.**

- **Ternary triangle** (the hero control — the trade-off made spatial; drag the puck):
  - **Habitat & climate** — fixed corner.
  - **Lawn for play** — fixed corner.
  - **Swappable 3rd corner** — the region's dominant *geometric* concern. **Tick** in the
    Northeast; Stormwater / Fire-wise / Privacy elsewhere. (This is also how the product
    generalizes beyond MA.)
  - Plain-sliders fallback underneath for accessibility (same underlying weights).
- **Lens chips** (stack any number; bias palette + tweak zones): Deer-resistant,
  Drought-tough, Pollinator-first, Low-maintenance, Kid/pet-safe, Edible, Privacy-screen…
- **Minimum play area** — a hard floor (stepper, not a weight) the allocator never violates.

## 7. Tick model — parcel edges as woods edges (decided; simplified)

No canopy detection needed (public canopy data proved unreliable; perimeter trees are
better proxied by the property line anyway).

- **Front edge = street side** (auto-detected as the parcel edge nearest the road; user
  can correct which edge is the front).
- **Side + back edges = "woods edges."**
- **Tick buffer** = an inward inset from the side/back edges (`turf.buffer`, negative offset).
- **Tick slider** widens the inset and pushes play zones toward the front/sun, away from
  the buffered edges. Pure geometry, all Turf.

## 8. Sun model — Google Solar API, precomputed (decided)

- `dataLayers:get` → DSM + hourlyShade rasters cover the **ground** (not just roof),
  0.5m (0.1m HIGH); sample sun at yard points. (`annualFlux` is roof-masked — use DSM +
  hourlyShade for ground.)
- **Per-parcel precompute cached in R2** by `LOC_ID`: Worker fetches GeoTIFFs once
  (URLs expire in 1h), samples a lightweight sun-grid, stores it. Sun is static → cache forever.
- Caveats: **paid GCP API + key** (verify pricing before committing); **coverage 404 gaps**
  → fall back to a canopy/land-cover proxy.

## 9. Zone engine + plant palette (from PRD; details TBD)

Given the confirmed yard + knob weights, the engine produces: a zoned allocation of the
**tunable lawn** (play lawn / native beds / meadow / canopy / tick buffer / wetland
setback), a **drainage-aware filtered plant palette** (SSURGO drainage class + ecoregion
+ sun, ranked by active weights and lens chips), and the scorecard (§10). Plant dataset is
**bundled in D1**, curated by ecoregion + sun + moisture/drainage + tick-relevance +
carbon/habitat value.

## 10. Climate scorecard (from PRD)

Four metrics, updating live, shown as **ranges with named assumptions and sourced
coefficients** (never false precision): **Net CO₂ shift**, **Mower emissions avoided**
(car-mile equivalents), **Irrigation water saved**, **Habitat value gained** (Tallamy
keystone basis). Net, not gross (mowing/fertilizer/irrigation subtracted). Ends with the
"if everyone did this" town/state scale-up.

## 11. Build phases

- **Phase 0 — Recon. ✅ DONE.** All 5 sources + buildings + land cover verified; geometry
  proven in TS/Turf; endpoints corrected (recon-findings.md).
- **Phase 1 — Vertical slice (TS/Workers).** Address → confirm parcel → soil, with KV +
  D1 storage, plus the map render (MapLibre + MassGIS orthos + parcel/building overlays)
  and the confirm-yard step. **Success:** enter a Norfolk address, confirm the right lot,
  see real boundary + soil, cached by `LOC_ID`.
- **Phase 2 — Full site profile.** Add wetlands + ecoregion; assemble complete `SiteProfile`; site-facts UI.
- **Phase 3 — Engine + controls.** Curate v1 plant dataset; zone allocator + palette filter; triangle + lenses + min-play wired to live re-compute; tick buffers.
- **Phase 4 — Scorecard.** Four sourced metrics + scale-up.
- **Phase 5 — Export & polish.** PDF, Solar API sun overlay, imagery year toggle, responsive/a11y.

## 12. Open questions (carried from PRD)

1. **Plant dataset sourcing** — v1 breadth vs. depth; start with the 2–3 ecoregions covering eastern MA (10 Example St is L3 Northeastern Coastal Zone / L4 Southern New England Coastal Plains and Hills).
2. **Carbon coefficients** — which peer-reviewed sequestration ranges to standardize on.
3. **Solar API pricing** — confirm current per-request cost + free tier before committing; canopy proxy as fallback.
4. **Second state** — every state has a different parcel source; what's #2, and does it change the abstraction now (the swappable 3rd corner already anticipates this).
5. **Frontend framework** — React vs. Svelte (both fine with MapLibre).
