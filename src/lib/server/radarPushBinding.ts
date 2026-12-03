import { createHash } from "node:crypto";

export function radarPushBinding(owner:string, registeredMs:number) {
  if (!owner || !Number.isSafeInteger(registeredMs) || registeredMs<=0) return null;
  return createHash("sha256").update(owner+"|"+registeredMs).digest("hex");
}
