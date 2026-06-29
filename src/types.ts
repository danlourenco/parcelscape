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
