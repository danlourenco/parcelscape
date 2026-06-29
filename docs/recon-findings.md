# ParcelScape — Data Pipeline Recon Findings

**Date:** 2026-06-28
**Purpose:** De-risking spike before Phase 1. Validate that all five public data
sources return the shapes the PRD assumes, using one real Norfolk, MA address.
Run entirely with `curl` from the shell (server-side), since the only thing
blocking these endpoints is *browser* CORS.

**Verdict: the product is buildable as designed. All five sources work.**
Four corrections to the PRD were found (below) — fold them into Phase 1.

---

## Test fixture — real verified site profile

Use this as the golden fixture for integration tests. (Illustrative values — a real Norfolk, MA residential parcel was used during the recon spike.)

```
Input address:  10 Example St, Norfolk, MA 02056
Geocoded point: lng -71.30, lat 42.10
Parcel:         LOC_ID F_100000_2000001  (labeled "12 EXAMPLE ST" — see gotcha #4)
                0.6905 acres, zoning R1, use code 1010 (single family), built 2010
Soil:           Merrimac fine sandy loam, 3-8% slopes (mukey 791732)
                dominant component Merrimac 86%, "Somewhat excessively drained", non-hydric
Wetlands:       0 intersecting the parcel point; ~80 features within ~1km envelope
Ecoregion:      L3 "Northeastern Coastal Zone" / L4 "Southern New England Coastal Plains and Hills"
```

**Product note:** this lot is *sandy and fast-draining* — the **opposite** of the
PRD §7.3 generic assumption ("Norfolk … clay-rich, somewhat-poorly-drained").
This validates the core thesis: grounded SSURGO data → dry-meadow natives, where
generic regional advice would have wrongly offered wet-meadow/rain-garden plants.
**Action: fix the PRD §7.3 example so it doesn't claim all of eastern MA is clay.**

---

## 1. US Census Geocoder ✅

- **GET** `https://geocoding.geo.census.gov/geocoder/locations/onelineaddress`
- Params: `address=<one line>`, `benchmark=Public_AR_Current`, `format=json`
- Returns `.result.addressMatches[0].coordinates` → `{x: lng, y: lat}`
- **Gotcha:** not every address resolves. Town-hall and abbreviated forms
  ("1 Liberty Ln") returned `addressMatches: []`. Need a clean failure path +
  possibly a fallback geocoder later. Validates PRD §9.4 failure handling.

## 2. MassGIS Level 3 Parcels ✅ — **PRD URL IS DEAD**

- **PRD's URL 400s** (`services1.arcgis.com/hGdibHYSPO59RG1h/.../L3_TAXPAR_POLY_ASSESS_gdb/FeatureServer` does not exist).
- **Correct service:**
  `https://arcgisserver.digital.mass.gov/arcgisserver/rest/services/AGOL/L3Parcels_feature_service/FeatureServer/0`
  (Layer 0 = "MassGIS Level 3 Parcels".)
- **GET** `.../FeatureServer/0/query` with:
  - `geometry={"x":<lng>,"y":<lat>,"spatialReference":{"wkid":4326}}`
  - `geometryType=esriGeometryPoint`, `inSR=4326`
  - `spatialRel=esriSpatialRelIntersects`
  - `outFields=LOC_ID,SITE_ADDR,CITY,LOT_SIZE,LOT_UNITS,USE_CODE,ZONING,YEAR_BUILT,TOTAL_VAL,OWNER1`
  - `returnGeometry=true`, `outSR=4326`, `f=geojson`
- Available fields include: `LOC_ID, MAP_PAR_ID, LOT_SIZE, LOT_UNITS, USE_CODE,
  ZONING, YEAR_BUILT, SITE_ADDR, CITY, ZIP, OWNER1, BLDG_VAL, LAND_VAL, TOTAL_VAL,
  BLD_AREA, RES_AREA, STYLE, NUM_ROOMS, STORIES, UNITS`.
- `f=geojson` returns a clean WGS84 Polygon ready to draw + run spatial queries against.

## 3. USDA SSURGO (Soil Data Access) ✅

- **POST** `https://SDMDataAccess.sc.egov.usda.gov/Tabular/post.rest`
- Body: `{"query": "<SQL>", "format": "JSON+COLUMNNAME"}`, `Content-Type: application/json`
- Point → mukey via spatial helper function `SDA_Get_Mukey_from_intersection_with_WktWgs84('point(<lng> <lat>)')`.
- Working query (returns components ordered by % so row 0 is dominant):
  ```sql
  SELECT mu.mukey, mu.muname, co.compname, co.comppct_r, co.drainagecl, co.hydricrating
  FROM mapunit mu
  INNER JOIN component co ON co.mukey = mu.mukey
  WHERE mu.mukey IN (
    SELECT mukey FROM SDA_Get_Mukey_from_intersection_with_WktWgs84('point(-71.30 42.10)')
  )
  ORDER BY co.comppct_r DESC
  ```
- Returns `{"Table": [[col names...], [row...], ...]}` — header row first, then rows.
- **TODO for Phase 1:** surface pH needs a `chorizon` join (`ph1to1h2o_r` on the
  surface horizon, `hzdept_r = 0`). Drainage + hydric + series name confirmed working.

## 4. USFWS National Wetlands Inventory ✅ — **field-name gotcha**

- **GET** `https://fwspublicservices.wim.usgs.gov/wetlandsmapservice/rest/services/Wetlands/MapServer/0/query`
- **Gotcha:** fields are **table-qualified** — use `Wetlands.WETLAND_TYPE`,
  `Wetlands.ACRES`, etc. Unqualified `WETLAND_TYPE` throws "Failed to execute
  query." `outFields=*` also works.
- Point intersect (on-parcel check):
  - `geometry=<lng>,<lat>`, `geometryType=esriGeometryPoint`, `inSR=4326`,
    `spatialRel=esriSpatialRelIntersects`, `outFields=*`, `f=json`
- Nearest-wetland / setback (envelope around point, then compute distance):
  - `geometry=<minLng>,<minLat>,<maxLng>,<maxLat>`, `geometryType=esriGeometryEnvelope`
  - `outFields=Wetlands.WETLAND_TYPE,Wetlands.ACRES`
  - ~0.01° box ≈ 1km returned 80 features here.
- `WETLAND_TYPE` values seen: Freshwater Emergent / Forested-Shrub / Pond,
  Riverine, Lake, Estuarine and Marine Wetland/Deepwater.

## 5. EPA Ecoregions Level III/IV ✅ — **use polygon layers, not `identify`**

- Service: `https://gispub.epa.gov/arcgis/rest/services/ORD/USEPA_Ecoregions_Level_III_and_IV/MapServer`
- **Gotcha:** `identify?layers=all` hits line/label layers and returns nulls.
  Query the **polygon** layers directly:
  - **Layer 11** = Level III polygons → `outFields=US_L3NAME,NA_L3NAME`
  - **Layer 7** = Level IV polygons → `outFields=US_L4NAME,US_L3NAME`
- `.../MapServer/11/query` and `.../7/query` with:
  - `geometry={"x":<lng>,"y":<lat>,"spatialReference":{"wkid":4326}}`
  - `geometryType=esriGeometryPoint`, `inSR=4326`,
    `spatialRel=esriSpatialRelIntersects`, `returnGeometry=false`, `f=json`

---

## 6. Google Solar API (sun model — chosen) ✅ verified via docs

Resolves PRD open-question #2. Chosen as the sun/shade source for the tick knob
and shade-plant filtering.

- **Endpoint:** `GET https://solar.googleapis.com/v1/dataLayers:get`
  (params: `location.latitude`, `location.longitude`, `radiusMeters`,
  `pixelSizeMeters`, `requiredQuality`, `key`). Plus
  `buildingInsights:findClosest` for roof-level (not needed for ground sun).
- **Ground-level sun is feasible:** DSM + `hourlyShade` rasters cover the whole
  tile within `radiusMeters` (not just roof), at 0.5m px (0.1m in HIGH areas).
  Sample at yard points for sun/shade. (`annualFlux` is roof-masked — use DSM +
  hourlyShade for ground.) 100m radius covers a ~0.7ac lot easily.
- **Output:** GeoTIFF rasters. **Download URLs expire after 1 hour** → fetch +
  derive immediately.
- **Architecture fit:** do NOT call live per request. **Per-parcel precompute
  cached by `LOC_ID`:** Worker fetches GeoTIFFs once, samples a lightweight
  sun-grid, stores derived grid in **R2** keyed by `LOC_ID`. Sun is static →
  cache forever. Same durability model as soil/parcel.
- **Stack impact:** adds **R2** (blob store for GeoTIFF/sun-grid) and a GeoTIFF
  sampling step (`geotiff.js`, pure JS).
- **Caveats to plan for:**
  1. **Paid GCP API + key** — per-request; data-layer calls are not free.
     *Verify current pricing before committing.*
  2. **Coverage 404 gaps** even where the coverage map shows covered → need a
     graceful fallback. **Canopy/land-cover proxy (MassGIS 1m land cover) is the
     natural backstop** and a good MA-wide default.

## UI / map stack decisions (Phase 2/3)

- **Map engine:** MapLibre GL JS (free, WebGL, renders parcel GeoJSON + styled
  zone overlays). Not Esri Experience Builder (that's a layer-browser, wrong shape).
- **Basemap:** satellite/aerial (Esri World Imagery or MassGIS orthos) so users
  see their real yard.
- **Geometry math:** Turf.js client-side — zone areas, woods-edge buffers (tick
  strips), parcel splitting, wetland setback distance. This is the knob engine.
- **Framework:** React or Svelte both fine with MapLibre — open call.

## Summary of PRD corrections

1. **§6.2 source #2 URL is dead** → replace with the `arcgisserver.digital.mass.gov`
   `L3Parcels_feature_service` endpoint above.
2. **§7.3 soil example is wrong for real eastern-MA lots** → many are sandy and
   fast-draining (e.g. Merrimac series), not clay. Reframe so the example doesn't
   hardcode "clay-rich, poorly drained."
3. **Open Q5 (lot-line / geocode accuracy) is confirmed real** → "10" landed on
   "12." Phase 2 needs a map "confirm your lot" step.
4. Wetlands table-qualified fields + EPA polygon-layer selection are
   implementation gotchas to bake into the data-source clients from day one.
Phase 1 smoke test verified against live upstreams on 2026-06-29: 10 Example St -> F_100000_2000001, Merrimac, Somewhat excessively drained.
