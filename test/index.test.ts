import { describe, it, expect, vi, afterEach } from "vitest";
import app from "../src/index";
import { mockKV, mockFetch } from "./helpers";

describe("app", () => {
  it("responds to GET /health with ok", async () => {
    const res = await app.request("/health");
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ status: "ok" });
  });
});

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
    const body = await res.json() as { status: string; profile: { parcel: { locId: string }; soil: { componentName: string | null } } };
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
    const body = await res.json() as { status: string; candidates: unknown[] };
    expect(body.status).toBe("ambiguous");
    expect(body.candidates).toHaveLength(2);
  });

  it("returns a 422 error envelope on NO_MATCH", async () => {
    vi.stubGlobal("fetch", mockFetch([{ match: "geocoding.geo.census.gov", body: { result: { addressMatches: [] } } }]));
    const env = { SITE_CACHE: mockKV() };
    const res = await app.request("/api/resolve?address=nowhere", {}, env);
    expect(res.status).toBe(422);
    const body = await res.json() as { status: string; stage: string };
    expect(body.status).toBe("error");
    expect(body.stage).toBe("geocode");
  });
});
