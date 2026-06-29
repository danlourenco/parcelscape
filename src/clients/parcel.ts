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
  }, fetchImpl);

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
