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
