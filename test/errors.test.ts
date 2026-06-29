import { describe, it, expect } from "vitest";
import { errorEnvelope, StageError } from "../src/errors";

describe("errors", () => {
  it("builds an error envelope", () => {
    expect(errorEnvelope("geocode", "NO_MATCH", "We couldn't find that address.")).toEqual({
      status: "error",
      stage: "geocode",
      code: "NO_MATCH",
      message: "We couldn't find that address.",
    });
  });

  it("StageError carries stage, code, and a user message", () => {
    const e = new StageError("parcel", "NO_PARCEL", "No parcel covers that location.");
    expect(e.stage).toBe("parcel");
    expect(e.code).toBe("NO_PARCEL");
    expect(e.userMessage).toBe("No parcel covers that location.");
    expect(e).toBeInstanceOf(Error);
  });
});
