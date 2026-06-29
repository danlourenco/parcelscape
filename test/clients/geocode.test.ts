import { describe, it, expect } from "vitest";
import { geocode } from "../../src/clients/geocode";
import { mockFetch } from "../helpers";

const MATCH = {
  result: {
    addressMatches: [
      {
        matchedAddress: "10 EXAMPLE ST, NORFOLK, MA, 02056",
        coordinates: { x: -71.30, y: 42.10 },
        // fromAddress intentionally differs from the matched leading number ("4" vs "10")
        // to guard against an implementation bug that reads fromAddress instead of matchedAddress.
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
