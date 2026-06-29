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
