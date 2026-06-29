import type { ErrorEnvelope, Stage } from "./types";

export function errorEnvelope(stage: Stage, code: string, message: string): ErrorEnvelope {
  return { status: "error", stage, code, message };
}

export class StageError extends Error {
  constructor(
    public readonly stage: Stage,
    public readonly code: string,
    public readonly userMessage: string,
  ) {
    super(`[${stage}:${code}] ${userMessage}`);
    this.name = "StageError";
  }
}
