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
