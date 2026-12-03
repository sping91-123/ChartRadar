import { setTimeout as delay } from "node:timers/promises";

export function observedDuringTest(version, since, now = Date.now()) {
  if (!version?.live_observation) return false;
  const first = version.change_kind === "first" && version.version === 1;
  const followup = version.version > 1 && ["update", "correction"].includes(version.change_kind);
  if (!first && !followup) return false;
  const effective = Date.parse(first ? version.published_at : version.source_event_at ?? version.source_updated_at);
  const detected = Date.parse(version.detected_at);
  return effective >= since && effective <= detected && detected <= now;
}

// Android can show a banner while the WebView is asleep. Its receipts can arrive together after the tap.
export function deviceVerificationStep(notice) {
  if (!notice.client_opened_at) return "tap";
  return notice.client_received_at ? "verify" : "wait";
}

// Dispatch belongs to the scheduled collector. This observer only reads, taps, and checks the open page.
export async function watchVenueReceipts({since,readNotices,tap,verify,wait=delay,now=Date.now,
  onUndelivered=n=>console.error("Scheduled delivery",n.status,n.event_id,n.version)}) {
  const checked=new Set();
  const key=n=>[n.event_id,n.version,n.status].join("/");
  let pending=null;
  let retryAt=0;
  for (;;) {
    const entries=await readNotices();
    const next=entries.find(n=>observedDuringTest(n.observation,since,now()) && !checked.has(key(n)));
    const notice=next ?? (now()>=retryAt ? pending : null);
    if (!notice) { await wait(30000); continue; }
    if (notice.status!=="accepted") {
      checked.add(key(notice));
      onUndelivered(notice);
      continue;
    }
    const step=deviceVerificationStep(notice);
    if (step==="tap") { await wait(await tap(notice)?3000:30000); continue; }
    if (step==="wait") { await wait(30000); continue; }
    const verified=await verify(notice);
    checked.add(key(notice));
    if (verified && notice.version===1) return;
    pending=verified?null:notice;
    retryAt=now()+300000;
  }
}

// Only the device verifier's read-only ledger requests can be replayed after an outage.
export async function readDeviceLedger(readRows, path, wait = delay) {
  let failures = 0;
  for (;;) {
    try {
      return await readRows(path);
    } catch (error) {
      const transient = [502, 503, 504].includes(error?.status) || error?.name === "TimeoutError" ||
        (error instanceof TypeError && error.message === "fetch failed");
      if (!transient) throw error;
      if (failures === 0) console.log("Development ledger temporarily unavailable. Waiting for recovery.");
      failures += 1;
      await wait(Math.min(failures, 6) * 5000);
    }
  }
}
