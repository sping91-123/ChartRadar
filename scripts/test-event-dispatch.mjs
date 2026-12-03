import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { drainPublishedNotices } from "./event-radar-delivery.mjs";
import { radarPriceAllowed } from "../src/lib/eventRadar.ts";

const source="coinbase_status",sources=[source,"upbit_notices"];
const env={EVENT_RADAR_MODE:"published",EVENT_RADAR_PUSH:"enabled",EVENT_RADAR_PUSH_SOURCES:source,FIREBASE_PROJECT_ID:"test-radar"};
function fixture(size) {
  const pending=new Set(Array.from({length:size},()=>randomUUID())), finished=new Map(), sends=new Set();
  let active=0,peak=0;
  async function rpc(name,p) {
    if (name==="event_radar_dispatch_targets") {
      assert.deepEqual(p.p_sources,[source]);
      return Array.from(pending).slice(0,p.p_limit).map(id=>({owner_id:id,device_id:id}));
    }
    if (name==="claim_published_event_notice") {
      assert.deepEqual(p.p_sources,[source]);
      if (!pending.delete(p.p_token)) return null;
      return {id:p.p_token,event:"event",asset:"btc",source,kind:"incident",tag:"incident",published:"2026-11-30T00:00:00Z",receipt:"fixture"};
    }
    if (name==="prepare_event_radar_send") return p.p_token;
    if (name==="defer_event_radar_notice") {finished.set(p.p_id,"retry_pending");return true;}
    assert.equal(name,"finish_event_radar_notice");
    finished.set(p.p_id,p.p_status);
    return true;
  }
  async function send(message) {
    assert.ok(!sends.has(message.token),"duplicate message");
    sends.add(message.token); active++; peak=Math.max(peak,active);
    await new Promise(r=>setTimeout(r,1)); active--;
    return {name:"projects/test-radar/messages/fixture"};
  }
  return {rpc,send,pending,finished,peak:()=>peak};
}
for (const count of [100,1000]) {
  const f=fixture(count),options={env,send:f.send};
  const result=await drainPublishedNotices(f.rpc,sources,options);
  assert.equal(result.accepted,count);
  assert.equal(f.peak(),5);
  assert.equal((await drainPublishedNotices(f.rpc,sources,options)).accepted,0);
  console.log(count,"eligible fake devices accepted once, max concurrent provider calls",f.peak());
}
{
  const f=fixture(100);
  await Promise.all([1,2].map(()=>drainPublishedNotices(f.rpc,sources,{env,send:f.send})));
  assert.equal(f.finished.size,100);
}
for (const httpStatus of [429,503]) {
  const f=fixture(100);
  const result=await drainPublishedNotices(f.rpc,sources,{env,send:async()=>{throw Object.assign(Error("provider"),{httpStatus,retrySeconds:60});}});
  assert.equal(result.stop,"backoff");
  assert.equal(result.retry_pending,5);
  assert.equal(f.pending.size,95);
}
{
  const f=fixture(100);
  let time=0;
  const result=await drainPublishedNotices(f.rpc,sources,{env,now:()=>time,send:async msg=>{time=91000;return f.send(msg);}});
  assert.equal(result.stop,"time");
  assert.equal(result.accepted,5);
  assert.equal((await drainPublishedNotices(f.rpc,sources,{env,send:f.send})).accepted,95);
  const off=await drainPublishedNotices(()=>assert.fail("disabled dispatcher called DB"),sources,{env:{...env,EVENT_RADAR_PUSH_SOURCES:""}});
  assert.equal(off.status,"off");
}
assert.equal(radarPriceAllowed("upbit","display",env),false);
assert.equal(radarPriceAllowed("upbit","display",{...env,EVENT_RADAR_PRICE_STORAGE_VENUES:"upbit"}),false);
assert.equal(radarPriceAllowed("upbit","display",{...env,EVENT_RADAR_PRICE_DISPLAY_VENUES:"upbit"}),true);
console.log("Concurrent claims, retries, deadline, restart and separate source rights passed");
