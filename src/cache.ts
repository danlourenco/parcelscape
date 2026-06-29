import type { SiteProfile } from "./types";

export function cacheKey(locId: string): string {
  return `profile:${locId}`;
}

export async function getCachedProfile(kv: KVNamespace, locId: string): Promise<SiteProfile | null> {
  return (await kv.get(cacheKey(locId), "json")) as SiteProfile | null;
}

export async function putCachedProfile(kv: KVNamespace, profile: SiteProfile): Promise<void> {
  await kv.put(cacheKey(profile.parcel.locId), JSON.stringify(profile));
}
