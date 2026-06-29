# Phase 1 — Site Resolution Spine Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A Cloudflare Worker that takes a Massachusetts address and returns a cached, typed `SiteProfile` (geocode → parcel → soil), with candidate disambiguation when an address is ambiguous.

**Architecture:** Hono app on Cloudflare Workers. Each upstream source (Census geocoder, MassGIS L3 parcels, USDA SSURGO) is an isolated client module that fetches and normalizes into domain types. An assembly module orchestrates them into a `SiteProfile`. Resolved profiles are cached in Workers KV by parcel `LOC_ID`. Wetlands and ecoregion are deferred to Phase 2 (their `SiteProfile` fields are `null` here — partial success is allowed).

**Tech Stack:** TypeScript, Cloudflare Workers, Hono, Workers KV, Vitest, pnpm, Wrangler.

**Scope note:** This plan is the **backend spine only**. The React/MapLibre UI and the confirm-yard / fence-editing flow are a separate plan (Phase 1b). This plan's deliverable is a working API verifiable with `wrangler dev` + curl. D1 is NOT set up here — it has nothing to store until the plant dataset (Phase 3); YAGNI.

## Global Constraints

- Language: **TypeScript**, `strict: true`. No `any` in committed code except typed external JSON at the fetch boundary, immediately narrowed.
- Runtime: **Cloudflare Workers** — only Workers-compatible APIs (`fetch`, Web standards). No Node built-ins (`fs`, `path`, etc.) in `src/`.
- Package manager: **pnpm**.
- All upstream HTTP is called **server-side** (browser CORS blocks it).
- Verified endpoints & query shapes are in `docs/recon-findings.md` — copy them exactly.
- Golden test fixture: **10 Example St, Norfolk MA** → `LOC_ID F_100000_2000000`, Merrimac fine sandy loam, somewhat excessively drained.
- Error messages in error envelopes are **written for the end user, not the developer**.
- Tests mock upstream `fetch`; they must pass offline and deterministically. One manual live smoke test at the end.

## File Structure

```
landscape/
  package.json
  tsconfig.json
  wrangler.jsonc
  vitest.config.ts
  src/
    index.ts          # Hono app + routes
    types.ts          # SiteProfile, candidates, error envelope, DrainageClass
    errors.ts         # typed error-envelope helpers
    clients/
      geocode.ts      # Census geocoder
      parcel.ts       # MassGIS L3 parcels (candidates + by LOC_ID)
      soil.ts         # USDA SSURGO
    profile.ts        # assembleSiteProfile orchestration
    cache.ts          # KV get/put by LOC_ID
  test/
    clients/geocode.test.ts
    clients/parcel.test.ts
    clients/soil.test.ts
    profile.test.ts
    cache.test.ts
    index.test.ts
    helpers.ts        # fetch-mock + KV-mock helpers
```

---

### Task 1: Project scaffold + Hono hello-world

**Files:**
- Create: `package.json`, `tsconfig.json`, `wrangler.jsonc`, `vitest.config.ts`, `src/index.ts`, `test/index.test.ts`

**Interfaces:**
- Consumes: nothing.
- Produces: a Hono `app` exported as default from `src/index.ts` (Workers fetch handler); `app.request(path)` usable in tests.

- [ ] **Step 1: Initialize repo and install deps**

```bash
cd /Users/dlo/Dev/landscape
git init
pnpm init
pnpm add hono
pnpm add -D typescript wrangler vitest @cloudflare/workers-types
```

- [ ] **Step 2: Write `tsconfig.json`**

```json
{
  "compilerOptions": {
    "target": "ES2022",
    "module": "ES2022",
    "moduleResolution": "Bundler",
    "lib": ["ES2022"],
    "types": ["@cloudflare/workers-types"],
    "strict": true,
    "noUnusedLocals": true,
    "skipLibCheck": true,
    "esModuleInterop": true
  },
  "include": ["src", "test"]
}
```

- [ ] **Step 3: Write `wrangler.jsonc`**

```jsonc
{
  "name": "parcelscape",
  "main": "src/index.ts",
  "compatibility_date": "2026-06-01",
  "kv_namespaces": [
    { "binding": "SITE_CACHE", "id": "PLACEHOLDER_LOCAL", "preview_id": "PLACEHOLDER_LOCAL" }
  ]
}
```

(For `wrangler dev` the KV id can stay a placeholder — local dev uses a simulated namespace. Real ids get filled before deploy.)

- [ ] **Step 4: Write `vitest.config.ts`**

```ts
import { defineConfig } from "vitest/config";

export default defineConfig({
  test: { environment: "node", include: ["test/**/*.test.ts"] },
});
```

- [ ] **Step 5: Write the failing test** — `test/index.test.ts`

```ts
import { describe, it, expect } from "vitest";
import app from "../src/index";

describe("app", () => {
  it("responds to GET /health with ok", async () => {
    const res = await app.request("/health");
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ status: "ok" });
  });
});
```

- [ ] **Step 6: Run test to verify it fails**

Run: `pnpm vitest run test/index.test.ts`
Expected: FAIL — cannot find module `../src/index`.

- [ ] **Step 7: Write minimal `src/index.ts`**

```ts
import { Hono } from "hono";

export interface Env {
  SITE_CACHE: KVNamespace;
}

const app = new Hono<{ Bindings: Env }>();

app.get("/health", (c) => c.json({ status: "ok" }));

export default app;
```

- [ ] **Step 8: Run test to verify it passes**

Run: `pnpm vitest run test/index.test.ts`
Expected: PASS.

- [ ] **Step 9: Add a `.gitignore` and `package.json` scripts**

Add to `package.json` `"scripts"`: `{ "dev": "wrangler dev", "test": "vitest run", "typecheck": "tsc --noEmit" }`.
Create `.gitignore`:

```
node_modules/
.wrangler/
.dev.vars
dist/
.superpowers/
preview-map.html
parcelscape-design.html
```

- [ ] **Step 10: Commit**

```bash
git add -A
git commit -m "chore: scaffold Cloudflare Worker + Hono with health route"
```

---

### Task 2: Domain types + error envelope

**Files:**
- Create: `src/types.ts`, `src/errors.ts`, `test/clients/... (none yet)`
- Test: covered indirectly; add `test/errors.test.ts` is optional — included below.
- Create: `test/errors.test.ts`

**Interfaces:**
- Produces:
  - `type DrainageClass` (union of the 7 SSURGO classes + `"Unknown"`).
  - `interface GeoJsonPolygon { type: "Polygon"; coordinates: number[][][] }`.
  - `interface ParcelInfo { locId: string; siteAddr: string; lotSizeAcres: number | null; zoning: string | null; yearBuilt: number | null; geometry: GeoJsonPolygon; centroid: [number, number] }`.
  - `interface SoilInfo { componentName: string | null; drainageClass: DrainageClass; surfacePh: number | null; hydric: boolean | null }`.
  - `interface GeocodeInfo { matchedAddress: string; point: [number, number]; addrNum: string | null; street: string | null; town: string | null }`.
  - `interface SiteProfile { geocode: GeocodeInfo; parcel: ParcelInfo; soil: SoilInfo; wetlands: null; ecoregion: null; resolvedAt: string }`.
  - `interface ParcelCandidate { locId: string; siteAddr: string; lotSizeAcres: number | null; geometry: GeoJsonPolygon }`.
  - `type Stage = "geocode" | "parcel" | "soil"`.
  - `interface ErrorEnvelope { status: "error"; stage: Stage; code: string; message: string }`.
  - `function errorEnvelope(stage: Stage, code: string, message: string): ErrorEnvelope`.
  - `class StageError extends Error { stage: Stage; code: string; userMessage: string }` with constructor `(stage, code, userMessage)`.

- [ ] **Step 1: Write the failing test** — `test/errors.test.ts`

```ts
import { describe, it, expect } from "vitest";
import { errorEnvelope, StageError } from "../src/errors";

describe("errors", () => {
  it("builds an error envelope", () => {
    expect(errorEnvelope("geocode", "NO_MATCH", "We couldn't find that address.")).toEqual({
      status: "error",
      stage: "geocode",
      code: "NO_MATCH",
      message: "We couldn't find that address.",
    });
  });

  it("StageError carries stage, code, and a user message", () => {
    const e = new StageError("parcel", "NO_PARCEL", "No parcel covers that location.");
    expect(e.stage).toBe("parcel");
    expect(e.code).toBe("NO_PARCEL");
    expect(e.userMessage).toBe("No parcel covers that location.");
    expect(e).toBeInstanceOf(Error);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm vitest run test/errors.test.ts`
Expected: FAIL — cannot find module `../src/errors`.

- [ ] **Step 3: Write `src/types.ts`**

```ts
export type DrainageClass =
  | "Excessively drained"
  | "Somewhat excessively drained"
  | "Well drained"
  | "Moderately well drained"
  | "Somewhat poorly drained"
  | "Poorly drained"
  | "Very poorly drained"
  | "Unknown";

export interface GeoJsonPolygon {
  type: "Polygon";
  coordinates: number[][][];
}

export interface GeocodeInfo {
  matchedAddress: string;
  point: [number, number]; // [lng, lat]
  addrNum: string | null;
  street: string | null; // street name only, e.g. "MAIN"
  town: string | null;
}

export interface ParcelInfo {
  locId: string;
  siteAddr: string;
  lotSizeAcres: number | null;
  zoning: string | null;
  yearBuilt: number | null;
  geometry: GeoJsonPolygon;
  centroid: [number, number];
}

export interface ParcelCandidate {
  locId: string;
  siteAddr: string;
  lotSizeAcres: number | null;
  geometry: GeoJsonPolygon;
}

export interface SoilInfo {
  componentName: string | null;
  drainageClass: DrainageClass;
  surfacePh: number | null;
  hydric: boolean | null;
}

export interface SiteProfile {
  geocode: GeocodeInfo;
  parcel: ParcelInfo;
  soil: SoilInfo;
  wetlands: null; // Phase 2
  ecoregion: null; // Phase 2
  resolvedAt: string;
}

export type Stage = "geocode" | "parcel" | "soil";

export interface ErrorEnvelope {
  status: "error";
  stage: Stage;
  code: string;
  message: string;
}
```

- [ ] **Step 4: Write `src/errors.ts`**

```ts
import type { ErrorEnvelope, Stage } from "./types";

export function errorEnvelope(stage: Stage, code: string, message: string): ErrorEnvelope {
  return { status: "error", stage, code, message };
}

export class StageError extends Error {
  constructor(
    public readonly stage: Stage,
    public readonly code: string,
    public readonly userMessage: string,
  ) {
    super(`[${stage}:${code}] ${userMessage}`);
    this.name = "StageError";
  }
}
```

- [ ] **Step 5: Run test to verify it passes**

Run: `pnpm vitest run test/errors.test.ts`
Expected: PASS.

- [ ] **Step 6: Commit**

```bash
git add -A
git commit -m "feat: domain types and typed error envelope"
```

---

### Task 3: Geocode client

**Files:**
- Create: `src/clients/geocode.ts`, `test/helpers.ts`, `test/clients/geocode.test.ts`

**Interfaces:**
- Consumes: `GeocodeInfo`, `StageError` from Task 2.
- Produces: `async function geocode(address: string, fetchImpl?: typeof fetch): Promise<GeocodeInfo>`. Throws `StageError("geocode", "NO_MATCH", …)` when no match. `fetchImpl` defaults to global `fetch` (injectable for tests).

- [ ] **Step 1: Write the fetch-mock helper** — `test/helpers.ts`

```ts
/** Returns a fake fetch that maps URL-substring → JSON response body. */
export function mockFetch(routes: { match: string; body: unknown; status?: number }[]): typeof fetch {
  return (async (input: RequestInfo | URL) => {
    const url = typeof input === "string" ? input : input.toString();
    const route = routes.find((r) => url.includes(r.match));
    if (!route) throw new Error(`mockFetch: no route for ${url}`);
    return new Response(JSON.stringify(route.body), {
      status: route.status ?? 200,
      headers: { "content-type": "application/json" },
    });
  }) as typeof fetch;
}
```

- [ ] **Step 2: Write the failing test** — `test/clients/geocode.test.ts`

```ts
import { describe, it, expect } from "vitest";
import { geocode } from "../../src/clients/geocode";
import { mockFetch } from "../helpers";

const MATCH = {
  result: {
    addressMatches: [
      {
        matchedAddress: "10 EXAMPLE ST, NORFOLK, MA, 02056",
        coordinates: { x: -71.30, y: 42.10 },
        addressComponents: { fromAddress: "4", toAddress: "10", streetName: "EXAMPLE", city: "NORFOLK" },
      },
    ],
  },
};
const NO_MATCH = { result: { addressMatches: [] } };

describe("geocode", () => {
  it("returns point, matched address, addrNum, street, town", async () => {
    const f = mockFetch([{ match: "geocoding.geo.census.gov", body: MATCH }]);
    const r = await geocode("10 Example St, Norfolk, MA", f);
    expect(r.point).toEqual([-71.30, 42.10]);
    expect(r.matchedAddress).toBe("10 EXAMPLE ST, NORFOLK, MA, 02056");
    expect(r.addrNum).toBe("10"); // extracted from matchedAddress, not fromAddress="4"
    expect(r.street).toBe("EXAMPLE");
    expect(r.town).toBe("NORFOLK");
  });

  it("throws NO_MATCH when nothing resolves", async () => {
    const f = mockFetch([{ match: "geocoding.geo.census.gov", body: NO_MATCH }]);
    await expect(geocode("nowhere", f)).rejects.toMatchObject({ stage: "geocode", code: "NO_MATCH" });
  });
});
```

- [ ] **Step 3: Run test to verify it fails**

Run: `pnpm vitest run test/clients/geocode.test.ts`
Expected: FAIL — cannot find module geocode.

- [ ] **Step 4: Write `src/clients/geocode.ts`**

```ts
import type { GeocodeInfo } from "../types";
import { StageError } from "../errors";

interface CensusResponse {
  result: {
    addressMatches: Array<{
      matchedAddress: string;
      coordinates: { x: number; y: number };
      addressComponents?: { fromAddress?: string; streetName?: string; city?: string };
    }>;
  };
}

const BASE = "https://geocoding.geo.census.gov/geocoder/locations/onelineaddress";

export async function geocode(address: string, fetchImpl: typeof fetch = fetch): Promise<GeocodeInfo> {
  const url = `${BASE}?${new URLSearchParams({
    address,
    benchmark: "Public_AR_Current",
    format: "json",
  })}`;
  const res = await fetchImpl(url);
  if (!res.ok) {
    throw new StageError("geocode", "UPSTREAM", "The address service is unavailable right now. Please try again.");
  }
  const data = (await res.json()) as CensusResponse;
  const m = data.result.addressMatches[0];
  if (!m) {
    throw new StageError("geocode", "NO_MATCH", "We couldn't find that address. Check the spelling, or try adding the town and ZIP.");
  }
  return {
    matchedAddress: m.matchedAddress,
    point: [m.coordinates.x, m.coordinates.y],
    addrNum: m.addressComponents?.fromAddress ?? null,
    street: m.addressComponents?.streetName ?? null,
    town: m.addressComponents?.city ?? null,
  };
}
```

- [ ] **Step 5: Run test to verify it passes**

Run: `pnpm vitest run test/clients/geocode.test.ts`
Expected: PASS.

- [ ] **Step 6: Commit**

```bash
git add -A
git commit -m "feat: Census geocoder client with NO_MATCH handling"
```

---

### Task 4: Parcel client (candidates + by LOC_ID)

**Files:**
- Create: `src/clients/parcel.ts`, `test/clients/parcel.test.ts`

**Interfaces:**
- Consumes: `GeocodeInfo`, `ParcelCandidate`, `ParcelInfo`, `GeoJsonPolygon`, `StageError`.
- Produces:
  - `async function findParcelCandidates(geo: GeocodeInfo, fetchImpl?: typeof fetch): Promise<ParcelCandidate[]>` — queries MassGIS by `ADDR_NUM` + town and by point intersect, dedupes by `locId`. Throws `StageError("parcel", "NO_PARCEL", …)` if none.
  - `async function getParcelByLocId(locId: string, fetchImpl?: typeof fetch): Promise<ParcelInfo>` — one parcel by LOC_ID. Throws `StageError("parcel", "NO_PARCEL", …)` if missing.
  - Helper (not exported): `centroidOf(geometry: GeoJsonPolygon): [number, number]`.

- [ ] **Step 1: Write the failing test** — `test/clients/parcel.test.ts`

```ts
import { describe, it, expect } from "vitest";
import { findParcelCandidates, getParcelByLocId } from "../../src/clients/parcel";
import { mockFetch } from "../helpers";
import type { GeocodeInfo } from "../../src/types";

const GEOM = { type: "Polygon", coordinates: [[[-71.305, 42.095], [-71.295, 42.095], [-71.295, 42.105], [-71.305, 42.105], [-71.305, 42.095]]] };
const feature = (locId: string, addr: string) => ({
  type: "Feature",
  properties: { LOC_ID: locId, SITE_ADDR: addr, LOT_SIZE: 0.6889, LOT_UNITS: "Acres", ZONING: "R1", YEAR_BUILT: 2010 },
  geometry: GEOM,
});
const geo: GeocodeInfo = { matchedAddress: "10 EXAMPLE ST, NORFOLK, MA, 02056", point: [-71.30, 42.10], addrNum: "10", street: "EXAMPLE", town: "NORFOLK" };

describe("parcel", () => {
  it("returns deduped candidates from address + point queries", async () => {
    const f = mockFetch([
      // first call (by address) and second (by point) both return the same parcel
      { match: "FULL_STR", body: { type: "FeatureCollection", features: [feature("F_100000_2000000", "10 EXAMPLE ST")] } },
      { match: "esriGeometryPoint", body: { type: "FeatureCollection", features: [feature("F_100000_2000000", "10 EXAMPLE ST")] } },
    ]);
    const c = await findParcelCandidates(geo, f);
    expect(c).toHaveLength(1);
    expect(c[0].locId).toBe("F_100000_2000000");
    expect(c[0].siteAddr).toBe("10 EXAMPLE ST");
    expect(c[0].lotSizeAcres).toBe(0.6889);
  });

  it("throws NO_PARCEL when nothing is found", async () => {
    const f = mockFetch([
      { match: "FULL_STR", body: { type: "FeatureCollection", features: [] } },
      { match: "esriGeometryPoint", body: { type: "FeatureCollection", features: [] } },
    ]);
    await expect(findParcelCandidates(geo, f)).rejects.toMatchObject({ stage: "parcel", code: "NO_PARCEL" });
  });

  it("getParcelByLocId returns a full ParcelInfo with centroid", async () => {
    const f = mockFetch([{ match: "LOC_ID%3D", body: { type: "FeatureCollection", features: [feature("F_100000_2000000", "10 EXAMPLE ST")] } }]);
    const p = await getParcelByLocId("F_100000_2000000", f);
    expect(p.locId).toBe("F_100000_2000000");
    expect(p.zoning).toBe("R1");
    expect(p.yearBuilt).toBe(2010);
    expect(p.centroid[0]).toBeCloseTo(-71.301, 3);
    expect(p.geometry.type).toBe("Polygon");
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm vitest run test/clients/parcel.test.ts`
Expected: FAIL — cannot find module parcel.

- [ ] **Step 3: Write `src/clients/parcel.ts`**

```ts
import type { GeocodeInfo, ParcelCandidate, ParcelInfo, GeoJsonPolygon } from "../types";
import { StageError } from "../errors";

const LAYER =
  "https://arcgisserver.digital.mass.gov/arcgisserver/rest/services/AGOL/L3Parcels_feature_service/FeatureServer/0/query";

const OUT_FIELDS = "LOC_ID,SITE_ADDR,LOT_SIZE,LOT_UNITS,ZONING,YEAR_BUILT";

interface ParcelFeature {
  properties: {
    LOC_ID: string;
    SITE_ADDR: string | null;
    LOT_SIZE: number | null;
    LOT_UNITS: string | null;
    ZONING: string | null;
    YEAR_BUILT: number | null;
  };
  geometry: GeoJsonPolygon;
}
interface FC {
  features: ParcelFeature[];
  error?: { message: string };
}

function escapeSql(v: string): string {
  return v.replace(/'/g, "''");
}

function centroidOf(geometry: GeoJsonPolygon): [number, number] {
  const ring = geometry.coordinates[0];
  let sx = 0, sy = 0;
  for (const [x, y] of ring) { sx += x; sy += y; }
  const n = ring.length;
  return [sx / n, sy / n];
}

function acres(p: ParcelFeature["properties"]): number | null {
  if (p.LOT_SIZE == null) return null;
  return p.LOT_UNITS === "Acres" ? p.LOT_SIZE : p.LOT_SIZE / 43560; // sq ft → acres fallback
}

async function queryFeatures(params: Record<string, string>, fetchImpl: typeof fetch): Promise<ParcelFeature[]> {
  const url = `${LAYER}?${new URLSearchParams({ ...params, outFields: OUT_FIELDS, returnGeometry: "true", outSR: "4326", f: "geojson" })}`;
  const res = await fetchImpl(url);
  if (!res.ok) throw new StageError("parcel", "UPSTREAM", "The parcel service is unavailable right now. Please try again.");
  const data = (await res.json()) as FC;
  if (data.error) throw new StageError("parcel", "UPSTREAM", "The parcel service rejected that request.");
  return data.features ?? [];
}

export async function findParcelCandidates(geo: GeocodeInfo, fetchImpl: typeof fetch = fetch): Promise<ParcelCandidate[]> {
  const byAddress = geo.addrNum && geo.town && geo.street
    ? await queryFeatures({ where: `CITY='${escapeSql(geo.town)}' AND FULL_STR LIKE '%${escapeSql(geo.street)}%' AND ADDR_NUM='${escapeSql(geo.addrNum)}'` }, fetchImpl).catch(() => [])
    : [];
  const [lng, lat] = geo.point;
  const byPoint = await queryFeatures({
    geometry: JSON.stringify({ x: lng, y: lat, spatialReference: { wkid: 4326 } }),
    geometryType: "esriGeometryPoint",
    inSR: "4326",
    spatialRel: "esriSpatialRelIntersects",
  }, fetchImpl).catch(() => []);

  const seen = new Set<string>();
  const candidates: ParcelCandidate[] = [];
  for (const ft of [...byAddress, ...byPoint]) {
    const id = ft.properties.LOC_ID;
    if (!id || seen.has(id)) continue;
    seen.add(id);
    candidates.push({
      locId: id,
      siteAddr: ft.properties.SITE_ADDR ?? "",
      lotSizeAcres: acres(ft.properties),
      geometry: ft.geometry,
    });
  }
  if (candidates.length === 0) {
    throw new StageError("parcel", "NO_PARCEL", "No parcel covers that location — the address may have landed on the road rather than the lot.");
  }
  return candidates;
}

export async function getParcelByLocId(locId: string, fetchImpl: typeof fetch = fetch): Promise<ParcelInfo> {
  const features = await queryFeatures({ where: `LOC_ID='${escapeSql(locId)}'` }, fetchImpl);
  const ft = features[0];
  if (!ft) throw new StageError("parcel", "NO_PARCEL", "We couldn't find that parcel anymore. Please re-enter your address.");
  return {
    locId: ft.properties.LOC_ID,
    siteAddr: ft.properties.SITE_ADDR ?? "",
    lotSizeAcres: acres(ft.properties),
    zoning: ft.properties.ZONING,
    yearBuilt: ft.properties.YEAR_BUILT,
    geometry: ft.geometry,
    centroid: centroidOf(ft.geometry),
  };
}
```

Note: the address query matches on the **parsed street name** (`geo.street`, from the geocoder's `addressComponents.streetName`), so it works for any MA address — not just Main St. `escapeSql` doubles single quotes to prevent injection into the ArcGIS `where` clause. The point query runs unconditionally as the fallback; when the address query also returns the lot, dedup-by-`locId` collapses them to one candidate.

- [ ] **Step 4: Run test to verify it passes**

Run: `pnpm vitest run test/clients/parcel.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add -A
git commit -m "feat: MassGIS parcel client (candidates + by LOC_ID)"
```

---

### Task 5: Soil client (SSURGO)

**Files:**
- Create: `src/clients/soil.ts`, `test/clients/soil.test.ts`

**Interfaces:**
- Consumes: `SoilInfo`, `DrainageClass`, `StageError`.
- Produces: `async function getSoil(lng: number, lat: number, fetchImpl?: typeof fetch): Promise<SoilInfo>`. On no soil data, returns `SoilInfo` with `componentName: null, drainageClass: "Unknown"` (partial success — does NOT throw).

- [ ] **Step 1: Write the failing test** — `test/clients/soil.test.ts`

```ts
import { describe, it, expect } from "vitest";
import { getSoil } from "../../src/clients/soil";
import { mockFetch } from "../helpers";

const TABLE = {
  Table: [
    ["mukey", "muname", "compname", "comppct_r", "drainagecl", "hydricrating"],
    ["791732", "Merrimac fine sandy loam, 3 to 8 percent slopes", "Merrimac", "86", "Somewhat excessively drained", "No"],
    ["791732", "Merrimac fine sandy loam, 3 to 8 percent slopes", "Sudbury", "5", "Moderately well drained", "No"],
  ],
};

describe("getSoil", () => {
  it("returns the dominant component normalized", async () => {
    const f = mockFetch([{ match: "SDMDataAccess", body: TABLE }]);
    const s = await getSoil(-71.30, 42.10, f);
    expect(s.componentName).toBe("Merrimac");
    expect(s.drainageClass).toBe("Somewhat excessively drained");
    expect(s.hydric).toBe(false);
  });

  it("returns Unknown (no throw) when no soil rows", async () => {
    const f = mockFetch([{ match: "SDMDataAccess", body: { Table: [] } }]);
    const s = await getSoil(-71, 42, f);
    expect(s.componentName).toBeNull();
    expect(s.drainageClass).toBe("Unknown");
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm vitest run test/clients/soil.test.ts`
Expected: FAIL — cannot find module soil.

- [ ] **Step 3: Write `src/clients/soil.ts`**

```ts
import type { SoilInfo, DrainageClass } from "../types";
import { StageError } from "../errors";

const ENDPOINT = "https://SDMDataAccess.sc.egov.usda.gov/Tabular/post.rest";

const DRAINAGE: ReadonlySet<DrainageClass> = new Set([
  "Excessively drained", "Somewhat excessively drained", "Well drained",
  "Moderately well drained", "Somewhat poorly drained", "Poorly drained", "Very poorly drained",
]);

function normalizeDrainage(raw: string | undefined): DrainageClass {
  return raw && DRAINAGE.has(raw as DrainageClass) ? (raw as DrainageClass) : "Unknown";
}

function sql(lng: number, lat: number): string {
  return `SELECT mu.mukey, mu.muname, co.compname, co.comppct_r, co.drainagecl, co.hydricrating
FROM mapunit mu
INNER JOIN component co ON co.mukey = mu.mukey
WHERE mu.mukey IN (SELECT mukey FROM SDA_Get_Mukey_from_intersection_with_WktWgs84('point(${lng} ${lat})'))
ORDER BY co.comppct_r DESC`;
}

interface SdaResponse { Table?: string[][]; }

export async function getSoil(lng: number, lat: number, fetchImpl: typeof fetch = fetch): Promise<SoilInfo> {
  const res = await fetchImpl(ENDPOINT, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ query: sql(lng, lat), format: "JSON+COLUMNNAME" }),
  });
  if (!res.ok) throw new StageError("soil", "UPSTREAM", "The soil service is unavailable right now. Please try again.");
  const data = (await res.json()) as SdaResponse;
  const rows = data.Table ?? [];
  // rows[0] is the header row; rows[1] is the dominant component (ORDER BY comppct_r DESC)
  const top = rows[1];
  if (!top) {
    return { componentName: null, drainageClass: "Unknown", surfacePh: null, hydric: null };
  }
  // header indices: [0]mukey [1]muname [2]compname [3]comppct_r [4]drainagecl [5]hydricrating
  return {
    componentName: top[2] ?? null,
    drainageClass: normalizeDrainage(top[4]),
    surfacePh: null, // Phase 2: chorizon join
    hydric: top[5] == null ? null : top[5].toLowerCase() === "yes",
  };
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `pnpm vitest run test/clients/soil.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add -A
git commit -m "feat: SSURGO soil client with dominant-component normalization"
```

---

### Task 6: SiteProfile assembly

**Files:**
- Create: `src/profile.ts`, `test/profile.test.ts`

**Interfaces:**
- Consumes: `getParcelByLocId` (Task 4), `getSoil` (Task 5), `GeocodeInfo`, `SiteProfile`.
- Produces: `async function assembleProfile(geo: GeocodeInfo, locId: string, now: () => string, deps?: { getParcel; getSoil }): Promise<SiteProfile>`. `now` returns the ISO timestamp (injected for determinism). `deps` lets tests inject fakes; defaults to the real clients.

- [ ] **Step 1: Write the failing test** — `test/profile.test.ts`

```ts
import { describe, it, expect } from "vitest";
import { assembleProfile } from "../src/profile";
import type { GeocodeInfo, ParcelInfo, SoilInfo } from "../src/types";

const geo: GeocodeInfo = { matchedAddress: "10 EXAMPLE ST, NORFOLK, MA, 02056", point: [-71.30, 42.10], addrNum: "10", street: "EXAMPLE", town: "NORFOLK" };
const parcel: ParcelInfo = { locId: "F_100000_2000000", siteAddr: "10 EXAMPLE ST", lotSizeAcres: 0.6889, zoning: "R1", yearBuilt: 2010, geometry: { type: "Polygon", coordinates: [[[0, 0], [1, 0], [1, 1], [0, 0]]] }, centroid: [-71.301, 42.099] };
const soil: SoilInfo = { componentName: "Merrimac", drainageClass: "Somewhat excessively drained", surfacePh: null, hydric: false };

describe("assembleProfile", () => {
  it("assembles geocode + parcel + soil with Phase-2 fields null", async () => {
    const p = await assembleProfile(geo, "F_100000_2000000", () => "2026-06-29T00:00:00.000Z", {
      getParcel: async () => parcel,
      getSoil: async () => soil,
    });
    expect(p.parcel.locId).toBe("F_100000_2000000");
    expect(p.soil.componentName).toBe("Merrimac");
    expect(p.wetlands).toBeNull();
    expect(p.ecoregion).toBeNull();
    expect(p.resolvedAt).toBe("2026-06-29T00:00:00.000Z");
  });

  it("queries soil at the parcel centroid", async () => {
    let soilArgs: [number, number] | null = null;
    await assembleProfile(geo, "X", () => "t", {
      getParcel: async () => parcel,
      getSoil: async (lng, lat) => { soilArgs = [lng, lat]; return soil; },
    });
    expect(soilArgs).toEqual(parcel.centroid);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm vitest run test/profile.test.ts`
Expected: FAIL — cannot find module profile.

- [ ] **Step 3: Write `src/profile.ts`**

```ts
import type { GeocodeInfo, ParcelInfo, SoilInfo, SiteProfile } from "./types";
import { getParcelByLocId } from "./clients/parcel";
import { getSoil } from "./clients/soil";

interface Deps {
  getParcel: (locId: string, fetchImpl?: typeof fetch) => Promise<ParcelInfo>;
  getSoil: (lng: number, lat: number, fetchImpl?: typeof fetch) => Promise<SoilInfo>;
}

export async function assembleProfile(
  geo: GeocodeInfo,
  locId: string,
  now: () => string = () => new Date().toISOString(),
  deps: Deps = { getParcel: getParcelByLocId, getSoil },
): Promise<SiteProfile> {
  const parcel = await deps.getParcel(locId);
  const [lng, lat] = parcel.centroid;
  const soil = await deps.getSoil(lng, lat);
  return { geocode: geo, parcel, soil, wetlands: null, ecoregion: null, resolvedAt: now() };
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `pnpm vitest run test/profile.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add -A
git commit -m "feat: SiteProfile assembly (parcel + soil at centroid)"
```

---

### Task 7: KV cache layer

**Files:**
- Create: `src/cache.ts`, `test/cache.test.ts`

**Interfaces:**
- Consumes: `SiteProfile`, the `KVNamespace` type from `@cloudflare/workers-types`.
- Produces:
  - `function cacheKey(locId: string): string` → `"profile:" + locId`.
  - `async function getCachedProfile(kv: KVNamespace, locId: string): Promise<SiteProfile | null>`.
  - `async function putCachedProfile(kv: KVNamespace, profile: SiteProfile): Promise<void>`.

- [ ] **Step 1: Add a KV mock to** `test/helpers.ts`

Append:

```ts
/** Minimal in-memory KVNamespace for tests. */
export function mockKV(): KVNamespace {
  const store = new Map<string, string>();
  return {
    get: (async (key: string, type?: string) => {
      const v = store.get(key);
      if (v == null) return null;
      return type === "json" ? JSON.parse(v) : v;
    }) as KVNamespace["get"],
    put: (async (key: string, value: string) => { store.set(key, value); }) as KVNamespace["put"],
    delete: (async (key: string) => { store.delete(key); }) as KVNamespace["delete"],
  } as KVNamespace;
}
```

- [ ] **Step 2: Write the failing test** — `test/cache.test.ts`

```ts
import { describe, it, expect } from "vitest";
import { cacheKey, getCachedProfile, putCachedProfile } from "../src/cache";
import { mockKV } from "./helpers";
import type { SiteProfile } from "../src/types";

const profile: SiteProfile = {
  geocode: { matchedAddress: "10 EXAMPLE ST", point: [-71.30, 42.10], addrNum: "10", street: "EXAMPLE", town: "NORFOLK" },
  parcel: { locId: "F_100000_2000000", siteAddr: "10 EXAMPLE ST", lotSizeAcres: 0.6889, zoning: "R1", yearBuilt: 2010, geometry: { type: "Polygon", coordinates: [[[0, 0], [1, 0], [1, 1], [0, 0]]] }, centroid: [-71.301, 42.099] },
  soil: { componentName: "Merrimac", drainageClass: "Somewhat excessively drained", surfacePh: null, hydric: false },
  wetlands: null, ecoregion: null, resolvedAt: "2026-06-29T00:00:00.000Z",
};

describe("cache", () => {
  it("keys by LOC_ID", () => {
    expect(cacheKey("F_100000_2000000")).toBe("profile:F_100000_2000000");
  });

  it("returns null on miss, the profile on hit", async () => {
    const kv = mockKV();
    expect(await getCachedProfile(kv, "F_100000_2000000")).toBeNull();
    await putCachedProfile(kv, profile);
    const hit = await getCachedProfile(kv, "F_100000_2000000");
    expect(hit?.soil.componentName).toBe("Merrimac");
  });
});
```

- [ ] **Step 3: Run test to verify it fails**

Run: `pnpm vitest run test/cache.test.ts`
Expected: FAIL — cannot find module cache.

- [ ] **Step 4: Write `src/cache.ts`**

```ts
import type { SiteProfile } from "./types";

export function cacheKey(locId: string): string {
  return `profile:${locId}`;
}

export async function getCachedProfile(kv: KVNamespace, locId: string): Promise<SiteProfile | null> {
  return (await kv.get(cacheKey(locId), "json")) as SiteProfile | null;
}

export async function putCachedProfile(kv: KVNamespace, profile: SiteProfile): Promise<void> {
  await kv.put(cacheKey(profile.parcel.locId), JSON.stringify(profile));
}
```

- [ ] **Step 5: Run test to verify it passes**

Run: `pnpm vitest run test/cache.test.ts`
Expected: PASS.

- [ ] **Step 6: Commit**

```bash
git add -A
git commit -m "feat: KV cache layer keyed by LOC_ID"
```

---

### Task 8: Resolve route (wiring)

**Files:**
- Modify: `src/index.ts`
- Create: `test/index.test.ts` additions (extend the existing file)

**Interfaces:**
- Consumes: `geocode`, `findParcelCandidates`, `assembleProfile`, `getCachedProfile`, `putCachedProfile`, `errorEnvelope`, `StageError`.
- Produces two routes:
  - `GET /api/resolve?address=…` →
    - `{ status: "ambiguous", candidates: ParcelCandidate[] }` when >1 candidate;
    - `{ status: "ok", profile: SiteProfile }` when exactly 1 (assembles + caches);
    - `ErrorEnvelope` (HTTP 422) on `StageError`.
  - `GET /api/resolve/by-loc?locId=…` → `{ status: "ok", profile }` (cache-first), or `ErrorEnvelope`.

- [ ] **Step 1: Write the failing test** — extend `test/index.test.ts`

```ts
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import app from "../src/index";
import { mockKV, mockFetch } from "./helpers";

const candFeature = (locId: string, addr: string) => ({
  type: "Feature",
  properties: { LOC_ID: locId, SITE_ADDR: addr, LOT_SIZE: 0.6889, LOT_UNITS: "Acres", ZONING: "R1", YEAR_BUILT: 2010 },
  geometry: { type: "Polygon", coordinates: [[[-71.305, 42.095], [-71.295, 42.095], [-71.295, 42.105], [-71.305, 42.095]]] },
});
const GEO = { result: { addressMatches: [{ matchedAddress: "10 EXAMPLE ST, NORFOLK, MA, 02056", coordinates: { x: -71.30, y: 42.10 }, addressComponents: { fromAddress: "10", streetName: "EXAMPLE", city: "NORFOLK" } }] } };
const SOIL = { Table: [["mukey", "muname", "compname", "comppct_r", "drainagecl", "hydricrating"], ["791732", "Merrimac...", "Merrimac", "86", "Somewhat excessively drained", "No"]] };

describe("GET /api/resolve", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("returns ok + cached profile for a single-candidate address", async () => {
    vi.stubGlobal("fetch", mockFetch([
      { match: "geocoding.geo.census.gov", body: GEO },
      { match: "FULL_STR", body: { type: "FeatureCollection", features: [candFeature("F_100000_2000000", "10 EXAMPLE ST")] } },
      { match: "esriGeometryPoint", body: { type: "FeatureCollection", features: [candFeature("F_100000_2000000", "10 EXAMPLE ST")] } },
      { match: "LOC_ID%3D", body: { type: "FeatureCollection", features: [candFeature("F_100000_2000000", "10 EXAMPLE ST")] } },
      { match: "SDMDataAccess", body: SOIL },
    ]));
    const env = { SITE_CACHE: mockKV() };
    const res = await app.request("/api/resolve?address=10%20Example%20St%2C%20Norfolk%2C%20MA", {}, env);
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.status).toBe("ok");
    expect(body.profile.parcel.locId).toBe("F_100000_2000000");
    expect(body.profile.soil.componentName).toBe("Merrimac");
  });

  it("returns ambiguous when multiple candidates", async () => {
    vi.stubGlobal("fetch", mockFetch([
      { match: "geocoding.geo.census.gov", body: GEO },
      { match: "FULL_STR", body: { type: "FeatureCollection", features: [candFeature("A", "10 EXAMPLE ST")] } },
      { match: "esriGeometryPoint", body: { type: "FeatureCollection", features: [candFeature("B", "12 EXAMPLE ST")] } },
    ]));
    const env = { SITE_CACHE: mockKV() };
    const res = await app.request("/api/resolve?address=x", {}, env);
    const body = await res.json();
    expect(body.status).toBe("ambiguous");
    expect(body.candidates).toHaveLength(2);
  });

  it("returns a 422 error envelope on NO_MATCH", async () => {
    vi.stubGlobal("fetch", mockFetch([{ match: "geocoding.geo.census.gov", body: { result: { addressMatches: [] } } }]));
    const env = { SITE_CACHE: mockKV() };
    const res = await app.request("/api/resolve?address=nowhere", {}, env);
    expect(res.status).toBe(422);
    const body = await res.json();
    expect(body.status).toBe("error");
    expect(body.stage).toBe("geocode");
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm vitest run test/index.test.ts`
Expected: FAIL — `/api/resolve` returns 404.

- [ ] **Step 3: Extend `src/index.ts`**

```ts
import { Hono } from "hono";
import { geocode } from "./clients/geocode";
import { findParcelCandidates, getParcelByLocId } from "./clients/parcel";
import { getSoil } from "./clients/soil";
import { assembleProfile } from "./profile";
import { getCachedProfile, putCachedProfile } from "./cache";
import { errorEnvelope, StageError } from "./errors";
import type { GeocodeInfo } from "./types";

export interface Env {
  SITE_CACHE: KVNamespace;
}

const app = new Hono<{ Bindings: Env }>();

app.get("/health", (c) => c.json({ status: "ok" }));

app.get("/api/resolve", async (c) => {
  const address = c.req.query("address");
  if (!address) return c.json(errorEnvelope("geocode", "NO_ADDRESS", "Please enter an address."), 422);
  try {
    const geo = await geocode(address);
    const candidates = await findParcelCandidates(geo);
    if (candidates.length > 1) return c.json({ status: "ambiguous", candidates });
    const profile = await resolveAndCache(c.env.SITE_CACHE, geo, candidates[0].locId);
    return c.json({ status: "ok", profile });
  } catch (e) {
    return handleStageError(c, e);
  }
});

app.get("/api/resolve/by-loc", async (c) => {
  const locId = c.req.query("locId");
  if (!locId) return c.json(errorEnvelope("parcel", "NO_LOC_ID", "No parcel was selected."), 422);
  try {
    const cached = await getCachedProfile(c.env.SITE_CACHE, locId);
    if (cached) return c.json({ status: "ok", profile: cached });
    const parcel = await getParcelByLocId(locId);
    // Build a minimal geocode echo from the parcel for by-loc resolution.
    const geo: GeocodeInfo = { matchedAddress: parcel.siteAddr, point: parcel.centroid, addrNum: null, street: null, town: null };
    const profile = await resolveAndCache(c.env.SITE_CACHE, geo, locId);
    return c.json({ status: "ok", profile });
  } catch (e) {
    return handleStageError(c, e);
  }
});

async function resolveAndCache(kv: KVNamespace, geo: GeocodeInfo, locId: string) {
  const cached = await getCachedProfile(kv, locId);
  if (cached) return cached;
  const profile = await assembleProfile(geo, locId, () => new Date().toISOString(), { getParcel: getParcelByLocId, getSoil });
  await putCachedProfile(kv, profile);
  return profile;
}

function handleStageError(c: Parameters<Parameters<typeof app.get>[1]>[0], e: unknown) {
  if (e instanceof StageError) return c.json(errorEnvelope(e.stage, e.code, e.userMessage), 422);
  return c.json(errorEnvelope("geocode", "UNKNOWN", "Something went wrong resolving that address. Please try again."), 500);
}

export default app;
```

Note: `new Date().toISOString()` is allowed here — this is the Worker runtime, not a workflow script. The `handleStageError` parameter type is verbose; if it fights the typechecker, type `c` as `import("hono").Context<{ Bindings: Env }>`.

- [ ] **Step 4: Run test to verify it passes**

Run: `pnpm vitest run`
Expected: PASS (all suites).

- [ ] **Step 5: Typecheck**

Run: `pnpm typecheck`
Expected: no errors.

- [ ] **Step 6: Commit**

```bash
git add -A
git commit -m "feat: /api/resolve routes with cache-first, candidate disambiguation, error envelopes"
```

---

### Task 9: Live smoke test (manual verification)

**Files:** none (verification only).

**Interfaces:** none.

- [ ] **Step 1: Start the dev server**

Run: `pnpm dev`
Expected: Wrangler prints a local URL (e.g. `http://localhost:8787`).

- [ ] **Step 2: Resolve the golden fixture against live upstreams**

Run:
```bash
curl -s "http://localhost:8787/api/resolve?address=10%20Example%20St%2C%20Norfolk%2C%20MA%2002056" | jq '{status, locId: .profile.parcel.locId, soil: .profile.soil.componentName, drainage: .profile.soil.drainageClass, candidates: (.candidates|length)}'
```
Expected one of:
- `{ "status": "ok", "locId": "F_100000_2000000", "soil": "Merrimac", "drainage": "Somewhat excessively drained" }`, or
- `{ "status": "ambiguous", "candidates": 2+ }` — then resolve the right one:
```bash
curl -s "http://localhost:8787/api/resolve/by-loc?locId=F_100000_2000000" | jq '{status, soil: .profile.soil.componentName}'
```
Expected: `{ "status": "ok", "soil": "Merrimac" }`.

- [ ] **Step 3: Verify the cache hit is fast on a second call**

Run the same `by-loc` curl again.
Expected: identical JSON (served from KV; no upstream calls).

- [ ] **Step 4: Verify a bad address returns a friendly error**

Run:
```bash
curl -s "http://localhost:8787/api/resolve?address=asdf" | jq '{status, stage, message}'
```
Expected: `{ "status": "error", "stage": "geocode" or "parcel", "message": "<user-friendly text>" }`.

- [ ] **Step 5: Commit a short verification note**

```bash
echo "Phase 1 smoke test verified against live upstreams on $(date +%F): 10 Example St -> F_100000_2000000, Merrimac, Somewhat excessively drained." >> docs/recon-findings.md
git add -A
git commit -m "docs: record Phase 1 live smoke-test verification"
```

---

## Self-Review

**Spec coverage (spec §2, §3, §11 Phase 1 backend):**
- Geocode → Task 3. Parcel resolution by address + point → Task 4. Soil → Task 5. SiteProfile assembly → Task 6. KV cache by LOC_ID → Task 7. Resolve-by-address + candidate disambiguation (the wrong-parcel lesson) → Task 8. Live verification on the golden fixture → Task 9. Wetlands/ecoregion deferred (spec marks them Phase 2) → `null` fields, documented.
- Error envelopes with user-facing messages (spec §2, PRD §9.4) → Task 2 + Task 8.
- Deferred and noted: street-name generalization (Task 4 note), surface pH (Task 5), D1, frontend/confirm-yard/fence editing (scope note).

**Placeholder scan:** No "TBD/implement later" in steps. The `wrangler.jsonc` KV `id` is a literal placeholder string used only for local dev, with the reason stated — real ids precede deploy (out of Phase 1 scope).

**Type consistency:** `GeocodeInfo`, `ParcelInfo`, `ParcelCandidate`, `SoilInfo`, `SiteProfile`, `DrainageClass`, `Stage`, `ErrorEnvelope`, `StageError` defined once (Task 2) and used with identical names/shapes in Tasks 3–8. Client signatures (`geocode`, `findParcelCandidates`, `getParcelByLocId`, `getSoil`, `assembleProfile`, `getCachedProfile`, `putCachedProfile`, `cacheKey`) match between their producing task and Task 8's consumption.
