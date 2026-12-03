import assert from "node:assert/strict";
import { setImmediate as flush } from "node:timers/promises";
import { startVisiblePolling } from "../src/lib/visiblePolling.ts";

const page = new EventTarget();
globalThis.document = page;
page.visibilityState = "hidden";
let starts = 0;
let finish;
const stop = startVisiblePolling(() => {
  starts++;
  return new Promise(resolve => { finish = resolve; });
}, 300000);
const emit = type => page.dispatchEvent(new Event(type));
try {
  assert.equal(starts, 0);
  page.visibilityState = "visible";
  emit("visibilitychange");
  assert.equal(starts, 1);
  emit("pause");
  emit("resume");
  emit("resume");
  assert.equal(starts, 1);
  finish();
  await flush();
  assert.equal(starts, 2);
  emit("pause");
  finish();
  await flush();
  assert.equal(starts, 2);
  emit("resume");
  assert.equal(starts, 3);
  emit("pause");
  emit("resume");
  stop();
  finish();
  await flush();
  assert.equal(starts, 3);
  console.log("Hidden mount, queued foreground refresh, duplicate resume and teardown passed.");
} finally {
  stop();
  delete globalThis.document;
}
