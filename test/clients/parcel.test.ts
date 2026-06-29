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
    // centroid of GEOM ring (5 vertices): avg x = -71.301, avg y = 42.099
    expect(p.centroid[0]).toBeCloseTo(-71.301, 3);
    expect(p.centroid[1]).toBeCloseTo(42.099, 3);
    expect(p.geometry.type).toBe("Polygon");
  });

  it("acres() converts square feet to acres", async () => {
    const sfFeature = {
      type: "Feature",
      properties: { LOC_ID: "F_SF_TEST", SITE_ADDR: "1 ACRE LN", LOT_SIZE: 43560, LOT_UNITS: "SF", ZONING: "R1", YEAR_BUILT: 2000 },
      geometry: GEOM,
    };
    const f = mockFetch([{ match: "LOC_ID%3D", body: { type: "FeatureCollection", features: [sfFeature] } }]);
    const p = await getParcelByLocId("F_SF_TEST", f);
    expect(p.lotSizeAcres).toBeCloseTo(1, 5);
  });
});
