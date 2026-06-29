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
