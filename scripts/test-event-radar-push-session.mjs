import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";
import { deviceVerificationStep, observedDuringTest, readDeviceLedger, watchVenueReceipts } from "./event-radar-device-read.mjs";
import ts from "typescript";
import { webcrypto } from "node:crypto";

const store=new Map(), callbacks=new Map(), writes=[], gates=[], opened=[];
let owner="account-A",online=false;
const deviceKey="chartRadar.appPush.device.v1",binding="a".repeat(64);
const device={ownerId:owner,token:"fixture-only",radarBinding:binding,synced:true,markets:["crypto"],permission:"granted"};
const localStorage={getItem:k=>store.get(k)??null,setItem:(k,v)=>store.set(k,v),removeItem:k=>store.delete(k)};
const win=new EventTarget();
Object.assign(win,{localStorage,location:{assign:v=>opened.push(v)}});
const plugin={addListener:async(k,cb)=>{callbacks.set(k,cb);return {remove:async()=>{}};},unregister:async()=>{},removeAllDeliveredNotifications:async()=>{}};
const session=()=>owner?{userId:owner,accessToken:"fixture-session"}:null;
const modules={
  "@capacitor/core":{Capacitor:{isNativePlatform:()=>true,getPlatform:()=>"android",isPluginAvailable:()=>true},
    registerPlugin:()=>({setReceiving:async v=>gates.push(v)})},
  "@capacitor/push-notifications":{PushNotifications:plugin},"@/lib/supabase":{getSupabaseSession:session,getActiveSupabaseSession:async()=>session()},
  "@/lib/perpetualAlertContext":{rememberPerpetualAlertContext(){}}, "@/lib/pushTargetPath":{resolvePushTargetPath:()=>"/event"}
};
const mod={exports:{}};
const source=ts.transpileModule(readFileSync(new URL("../src/lib/appPush.ts",import.meta.url),"utf8"),{
  compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
vm.runInNewContext(source,{module:mod,exports:mod.exports,require:key=>modules[key],console,window:win,localStorage,TextEncoder,
  AbortSignal,crypto:webcrypto,Date,CustomEvent,Response,setTimeout,clearTimeout,fetch:async(url,opts)=>{
    if (!online) throw Error("offline");
    writes.push({url,body:JSON.parse(opts.body)});
    return new Response(null,{status:204});
  }});
localStorage.setItem(deviceKey,JSON.stringify(device));
await mod.exports.registerAppPushListeners();
const data={type:"event_radar",binding,noticeId:"notice-1",receipt:"test-receipt"};
await callbacks.get("pushNotificationActionPerformed")({data});
assert.equal(opened.length,1);
const pending=JSON.parse(localStorage.getItem("chartRadar.eventReceiptQueue.v1"))[0];
assert.equal(pending.kind,"opened");
online=true;win.dispatchEvent(new Event("online"));
await new Promise(r=>setTimeout(r,15));
assert.equal(writes[0].body.observedAt,pending.observedAt);
assert.equal(JSON.parse(localStorage.getItem("chartRadar.eventReceiptQueue.v1")).length,0);
online=false;
await mod.exports.detachAndroidPushForLogout("fixture-session");
assert.equal(gates.at(-1).enabled,false);
assert.equal(mod.exports.readAppPushState().token,null);
owner="account-B";
await callbacks.get("pushNotificationActionPerformed")({data});
assert.equal(opened.length,1);
localStorage.setItem(deviceKey,JSON.stringify({...device,ownerId:owner,radarBinding:"b".repeat(64)}));
await callbacks.get("pushNotificationActionPerformed")({data});
assert.equal(opened.length,1);
win.dispatchEvent(new CustomEvent("chartRadar.pushSessionOwner",{detail:null}));
assert.equal(mod.exports.readAppPushState().token,null);
console.log("Android bridge double: offline logout, late A tap under B, invalidated session and owner-scoped receipt retry passed");

assert.equal(deviceVerificationStep({client_opened_at:null,client_received_at:null}), "tap");
assert.equal(deviceVerificationStep({client_opened_at:null,client_received_at:"received"}), "tap");
assert.equal(deviceVerificationStep({client_opened_at:"opened",client_received_at:null}), "wait");
assert.equal(deviceVerificationStep({client_opened_at:"opened",client_received_at:"received"}), "verify");
const since = Date.parse("2026-12-03T02:00:00Z"), now = since + 60000;
const live = {version:1,change_kind:"first",live_observation:true,published_at:new Date(since).toISOString(),detected_at:new Date(now).toISOString()};
const old = new Date(since - 1000).toISOString();
assert.equal(observedDuringTest(live,since,now), true);
assert.equal(observedDuringTest({...live,published_at:old},since,now), false);
assert.equal(observedDuringTest({...live,live_observation:false},since,now), false);
assert.equal(observedDuringTest({...live,detected_at:new Date(now+1000).toISOString()},since,now), false);
assert.equal(observedDuringTest({...live,version:2,change_kind:"correction",published_at:old,source_updated_at:live.published_at},since,now), true);
assert.equal(observedDuringTest({...live,version:2,change_kind:"metadata",source_event_at:live.published_at},since,now), false);

const candidate={event_id:"new-event",version:1,observation:live,status:"accepted"};
const older={...candidate,event_id:"older",observation:{...live,published_at:old}};
let readCount=0, virtualNow=now, taps=0;
const proofTimes=[];
await watchVenueReceipts({
  since, now:()=>virtualNow,
  readNotices:async ()=>{
    assert.ok(++readCount<25,"Observer should finish after measured bars become available");
    if (readCount===1) return [older];
    return [older,{...candidate,client_opened_at:taps?"opened":null,client_received_at:readCount>=4?"received":null}];
  },
  tap:n=>{assert.equal(n.event_id,"new-event"); taps++; return true;},
  verify:n=>{
    assert.ok(n.client_received_at && n.client_opened_at);
    proofTimes.push(virtualNow);
    return proofTimes.length===2;
  },
  wait:async ms=>{virtualNow+=ms;}
});
assert.equal(taps,1);
assert.deepEqual(proofTimes.map(t=>t-proofTimes[0]),[0,300000]);
const failures=[];
await watchVenueReceipts({since,now:()=>now,readNotices:async()=>[{...candidate,event_id:"uncertain",status:"unknown"},
  {...candidate,client_received_at:"received",client_opened_at:"opened"}],
  onUndelivered:n=>failures.push(n.event_id),tap:()=>assert.fail(),verify:n=>n.event_id==="new-event",wait:()=>assert.fail()});
assert.deepEqual(failures,["uncertain"]);
console.log("Live observer waited for both device receipts and real chart evidence, without dispatching or repeating a tap.");

const waits = [];
const transient = [Object.assign(new Error(), {status: 503}), new TypeError("fetch failed"), new DOMException("Deadline", "TimeoutError")];
const ledger = await readDeviceLedger(async path => {
  assert.equal(path, "notices");
  if (transient.length) throw transient.shift();
  return ["receipt"];
}, "notices", async ms => waits.push(ms));
assert.deepEqual(ledger, ["receipt"]);
assert.deepEqual(waits, [5000, 10000, 15000]);
for (const status of [401, 403, 429]) {
  await assert.rejects(readDeviceLedger(async () => {throw Object.assign(new Error(), {status});},
    "notices", () => assert.fail("Unexpected retry")), {status});
}
console.log("Device ledger recovered after gateway, connection and timeout errors and preserved access and rate limits.");
