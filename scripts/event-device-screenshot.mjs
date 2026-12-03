import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";

export async function captureDevelopmentScreen(path) {
  const sdk = process.env.ANDROID_HOME ?? join(process.env.LOCALAPPDATA, "Android", "Sdk");
  const adb = join(sdk, "platform-tools", "adb.exe");
  const capture = execFileSync(adb, ["exec-out", "screencap", "-p"], { timeout: 10000, windowsHide: true, maxBuffer: 12 * 1024 * 1024 });
  // Devices with multiple displays can prefix the PNG with a warning.
  const start = capture.indexOf(Buffer.from("89504e470d0a1a0a", "hex"));
  assert.ok(start >= 0 && capture.includes(Buffer.from("IEND"), start), "Expected a complete Android screenshot");
  await writeFile(path, capture.subarray(start));
}
