import { Hono } from "hono";
import type { Context } from "hono";
import { geocode } from "./clients/geocode";
import { findParcelCandidates, getParcelByLocId } from "./clients/parcel";
import { getSoil } from "./clients/soil";
import { assembleProfile } from "./profile";
import { getCachedProfile, putCachedProfile } from "./cache";
import { errorEnvelope, StageError } from "./errors";
import type { GeocodeInfo } from "./types";

export interface Env {
  SITE_CACHE: KVNamespace;
}

const app = new Hono<{ Bindings: Env }>();

app.get("/health", (c) => c.json({ status: "ok" }));

app.get("/api/resolve", async (c) => {
  const address = c.req.query("address");
  if (!address) return c.json(errorEnvelope("geocode", "NO_ADDRESS", "Please enter an address."), 422);
  try {
    const geo = await geocode(address);
    const candidates = await findParcelCandidates(geo);
    if (candidates.length > 1) return c.json({ status: "ambiguous", candidates });
    const profile = await resolveAndCache(c.env.SITE_CACHE, geo, candidates[0].locId);
    return c.json({ status: "ok", profile });
  } catch (e) {
    return handleStageError(c, e);
  }
});

app.get("/api/resolve/by-loc", async (c) => {
  const locId = c.req.query("locId");
  if (!locId) return c.json(errorEnvelope("parcel", "NO_LOC_ID", "No parcel was selected."), 422);
  try {
    const cached = await getCachedProfile(c.env.SITE_CACHE, locId);
    if (cached) return c.json({ status: "ok", profile: cached });
    const parcel = await getParcelByLocId(locId);
    // Build a minimal geocode echo from the parcel for by-loc resolution.
    const geo: GeocodeInfo = { matchedAddress: parcel.siteAddr, point: parcel.centroid, addrNum: null, street: null, town: null };
    const profile = await resolveAndCache(c.env.SITE_CACHE, geo, locId);
    return c.json({ status: "ok", profile });
  } catch (e) {
    return handleStageError(c, e);
  }
});

async function resolveAndCache(kv: KVNamespace, geo: GeocodeInfo, locId: string) {
  const cached = await getCachedProfile(kv, locId);
  if (cached) return cached;
  const profile = await assembleProfile(geo, locId, () => new Date().toISOString(), { getParcel: getParcelByLocId, getSoil });
  await putCachedProfile(kv, profile);
  return profile;
}

function handleStageError(c: Context<{ Bindings: Env }>, e: unknown) {
  if (e instanceof StageError) return c.json(errorEnvelope(e.stage, e.code, e.userMessage), 422);
  return c.json(errorEnvelope("geocode", "UNKNOWN", "Something went wrong resolving that address. Please try again."), 500);
}

export default app;
