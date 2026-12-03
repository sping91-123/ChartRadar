import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createRequire } from "node:module";
import { join } from "node:path";
import { setTimeout as wait } from "node:timers/promises";

const adb=join(process.env.ANDROID_HOME??join(process.env.LOCALAPPDATA,"Android","Sdk"),"platform-tools","adb.exe");
const device=(...args)=>execFileSync(adb,args,{encoding:"utf8",timeout:10000,windowsHide:true});
assert.equal(device("devices").split(/\r?\n/).filter(line=>/\sdevice$/.test(line)).length,1);
const base="http://127.0.0.1:56435", component="com.staronlabs.chartradar.eventdev/com.staronlabs.chartradar.MainActivity";
const browser=await createRequire(import.meta.url)(process.env.PLAYWRIGHT_MODULE||"playwright").chromium.connectOverCDP("http://127.0.0.1:56436");
const page=browser.contexts().flatMap(c=>c.pages()).find(p=>new URL(p.url()).origin===base);
assert.ok(page,"Open the dedicated development WebView");
const original=page.url(), asset="binance-ttwob";
const recent=()=>page.getByRole("button",{name:"최근 확인",exact:true});
const card=()=>page.locator("article h2 a").first();
const endpoint=r=>{const url=new URL(r.url());return url.origin===base && url.pathname==="/api/event-factors" && url.searchParams.get("asset")===asset && url.searchParams.get("mode")==="recent";};
let started=0;
page.on("request",r=>{if(endpoint(r))started++;});
try {
  await page.goto(base+"/?view=factors&asset="+asset);
  await Promise.all([page.waitForResponse(r=>endpoint(r)&&r.ok()),recent().click()]);
  const href=await card().getAttribute("href");
  assert.equal(new URL(href,base).searchParams.get("asset"),asset);
  device("shell","input","keyevent","KEYCODE_HOME");
  await wait(600);
  const resumed=device("shell","dumpsys","activity","activities").split("\n").filter(line=>/topResumedActivity|mResumedActivity/.test(line));
  assert.ok(resumed.length && resumed.every(line=>!line.includes("chartradar.eventdev")),"Activity still foreground");
  const hiddenCount=started;
  await wait(62000);
  assert.equal(started,hiddenCount,"Hidden WebView issued a calendar request");
  const restored=page.waitForResponse(r=>endpoint(r)&&r.ok(),{timeout:15000});
  device("shell","am","start","-n",component);
  await restored;
  assert.equal(started,hiddenCount+1,"Duplicate foreground refresh");
  assert.equal(await card().getAttribute("href"),href);
  const before=started;
  await page.waitForResponse(r=>endpoint(r)&&r.ok(),{timeout:66000});
  assert.equal(started,before+1);
  assert.equal(await card().getAttribute("href"),href);
  const event=new URL(href,base).searchParams.get("event");
  assert.ok(event);
  const detail=r=>{
    const url=new URL(r.url());
    return r.ok() && url.origin===base && url.pathname==="/api/event-feed" &&
      url.searchParams.get("event")===event && url.searchParams.get("asset")===asset;
  };
  await Promise.all([page.waitForResponse(detail),card().click()]);
  device("shell","input","keyevent","KEYCODE_HOME");
  await wait(1000);
  const reopened=page.waitForResponse(detail,{timeout:15000});
  device("shell","am","start","-n",component);
  const feed=await (await reopened).json();
  assert.equal(feed.releases[0].id,event);
  assert.equal(new URL(page.url()).searchParams.get("event"),event);
  console.log("Android verified: selected event detail refetched on return within five minutes.");
  console.log("Android verified: 62 seconds hidden, zero hidden requests, one resume request, one visible timer refresh, same asset and event.");
} finally {
  device("shell","am","start","-n",component);
  await page.goto(original).catch(()=>{});
  await browser.close();
}
