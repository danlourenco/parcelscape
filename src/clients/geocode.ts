import type { GeocodeInfo } from "../types";
import { StageError } from "../errors";

interface CensusResponse {
  result: {
    addressMatches: Array<{
      matchedAddress: string;
      coordinates: { x: number; y: number };
      addressComponents?: { streetName?: string; city?: string };
    }>;
  };
}

const BASE = "https://geocoding.geo.census.gov/geocoder/locations/onelineaddress";

export async function geocode(address: string, fetchImpl: typeof fetch = fetch): Promise<GeocodeInfo> {
  const url = `${BASE}?${new URLSearchParams({
    address,
    benchmark: "Public_AR_Current",
    format: "json",
  })}`;
  const res = await fetchImpl(url);
  if (!res.ok) {
    throw new StageError("geocode", "UPSTREAM", "The address service is unavailable right now. Please try again.");
  }
  const data = (await res.json()) as CensusResponse;
  const m = data.result.addressMatches[0];
  if (!m) {
    throw new StageError("geocode", "NO_MATCH", "We couldn't find that address. Check the spelling, or try adding the town and ZIP.");
  }
  return {
    matchedAddress: m.matchedAddress,
    point: [m.coordinates.x, m.coordinates.y],
    addrNum: m.matchedAddress.match(/^\d+/)?.[0] ?? null,
    street: m.addressComponents?.streetName ?? null,
    town: m.addressComponents?.city ?? null,
  };
}
