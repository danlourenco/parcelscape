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
