import { captureDevelopmentScreen } from "./event-device-screenshot.mjs";
import { inspectOpenVenueChart } from "./event-device-venue-chart.mjs";
import assert from "node:assert/strict";
import { readFile,writeFile,mkdir } from "node:fs/promises";
import { execFileSync, spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import { createRequire } from "node:module";
import { eventAssetSymbol } from "../src/lib/eventRadar.ts";
import { radarPushBinding } from "../src/lib/server/radarPushBinding.ts";
import { observedDuringTest, readDeviceLedger, watchVenueReceipts } from "./event-radar-device-read.mjs";
import { sendTestNotice,testPushReadiness } from "./event-radar-delivery.mjs";

const root=new URL("../",import.meta.url);
const fixture=process.env.EVENT_RADAR_DEVICE_FIXTURE??"default";
const liveOnly=fixture==="venue-live";
if (!liveOnly && !["default","bithumb-xtz","upbit","upbit-directory","upbit-directory-route","upbit-retry","upbit-warning","binance","binance-gas-recheck","binance-history-check","binance-postponed","binance-directory","binance-bstocks","binance-announced","supply-baby","arb-release","stock","stock-ownership","stock-seagate","stock-seagate-chart"].includes(fixture)) throw Error("Unknown local device fixture");
const fixtureVenue=fixture.split("-")[0];
const arbRelease=fixture==="arb-release";
const supply=fixture==="supply-baby" || arbRelease;
const supplyAsset=arbRelease?"arb":"binance-baby";
const supplySource=arbRelease?"arb_vesting_releases":"baby_unlocks";
const stock=fixtureVenue==="stock";
const ownership=fixture==="stock-ownership";
const stockAsset=ownership?"aapl":fixture.startsWith("stock-seagate")?"stock-stx":"msft";
const stockSource=(ownership?"ownership_":"filings_")+stockAsset;
const market=stock?"stocks":"crypto";
const directoryFixture=["upbit-directory","upbit-directory-route"].includes(fixture);
const bithumbAsset=fixture==="bithumb-xtz"?"xtz":"rei";
const upbitAsset=fixture==="upbit-warning"?"upbit-init":directoryFixture?"upbit-blur":"haedal";
const postponed=fixture==="binance-postponed";
const announced=fixture==="binance-announced";
const tokenized=announced || fixture==="binance-bstocks";
const binanceAsset=announced?"binance-ttwob":tokenized?"binance-soxxb":postponed?"predict":fixture==="binance-directory"?"binance-vana":"gas";
const credentials=new URL("output/event-radar-device"+(fixture==="default" || fixture==="supply-baby"?"":"-"+fixture)+".dpapi",root);
const api=new URL(process.env.EVENT_RADAR_DEV_SUPABASE_URL);
const site=new URL(process.env.NEXT_PUBLIC_SITE_URL || "http://127.0.0.1:56435");
const service=process.env.EVENT_RADAR_DEV_SERVICE_KEY;
const anon=process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
if (process.platform!=="win32" || process.env.VERCEL || process.env.EVENT_RADAR_MODE!=="local" ||
  [api,site].some(u=>u.protocol!=="http:" || u.hostname!=="127.0.0.1" || u.username || u.password) ||
  api.origin!==new URL(process.env.NEXT_PUBLIC_SUPABASE_URL).origin || !service || !anon) throw Error("Dedicated Windows loopback development stack required");

async function request(url,options={}) {
  const res=await fetch(url,{...options,redirect:"error",signal:AbortSignal.timeout(10000)});
  if (!res.ok) throw Object.assign(Error(url.pathname+" HTTP "+res.status),{status:res.status});
  return res.status===204?null:res.text().then(v=>v?JSON.parse(v):null);
}
const h=(key,token=key)=>({apikey:key,Authorization:"Bearer "+token,"Content-Type":"application/json"});
const rpc=(name,data)=>request(new URL("/rest/v1/rpc/"+name,api),{method:"POST",headers:h(service),body:JSON.stringify(data)});
function power(script,input) {
  try {return execFileSync("powershell.exe",["-NoProfile","-NonInteractive","-Command","$ErrorActionPreference='Stop'; Add-Type -AssemblyName System.Security; "+script],{input,encoding:"utf8",windowsHide:true,stdio:["pipe","pipe","pipe"]}).trim();}
  catch {throw Error("Windows account credential protection unavailable");}
}
async function identity(create) {
  let xml;
  try {xml=await readFile(credentials,"utf8");}
  catch(e){
    if(e.code!=="ENOENT" || !create) throw Error("Run device setup in this development worktree first");
    const email="device-"+randomUUID()+"@example.test", password=randomUUID()+"Aa7!";
    xml=power('$bytes=[Text.Encoding]::UTF8.GetBytes([Console]::In.ReadToEnd()); [Convert]::ToBase64String([Security.Cryptography.ProtectedData]::Protect($bytes,$null,[Security.Cryptography.DataProtectionScope]::CurrentUser))',JSON.stringify({email,password}));
    await mkdir(new URL("output/",root),{recursive:true}); await writeFile(credentials,xml,{flag:"wx"});

  }
  const creds=JSON.parse(power('$bytes=[Convert]::FromBase64String([Console]::In.ReadToEnd()); [Text.Encoding]::UTF8.GetString([Security.Cryptography.ProtectedData]::Unprotect($bytes,$null,[Security.Cryptography.DataProtectionScope]::CurrentUser))',xml));
  const login=()=>request(new URL("/auth/v1/token?grant_type=password",api),{method:"POST",headers:h(anon),body:JSON.stringify(creds)});
  let session;
  try {session=await login();}
  catch(err) {
    if(!create || !/^device-[0-9a-f-]{36}@example\.test$/.test(creds.email)) throw err;
    await request(new URL("/auth/v1/admin/users",api),{method:"POST",headers:h(service),body:JSON.stringify({...creds,email_confirm:true,app_metadata:{event_radar_device_fixture:true}})});
    session=await login();
  }
  if (!session.user?.app_metadata?.event_radar_device_fixture) throw Error("Dedicated test identity required");
  return {session,creds};
}
async function connectedBinding(page,owner) {
  return page.evaluate(expectedOwner=>{
    const device=JSON.parse(localStorage.getItem("chartRadar.appPush.device.v1")??"{}");
    return device.synced && device.ownerId===expectedOwner ? device.radarBinding : null;
  },owner);
}
const mode=process.argv[2]??"status";
if (liveOnly && !["setup","prepare-live-venues","enroll","status","validate-fcm","watch-live-venue","verify-live-opened"].includes(mode)) {
  throw Error("This development account is reserved for prospective venue observations");
}
const {session,creds}=await identity(mode==="setup");
const owner=session.user.id;
const rows=path=>request(new URL("/rest/v1/"+path,api),{headers:h(service)});
const local=(path,method="GET",body)=>request(new URL(path,site),{method,headers:h(anon,session.access_token),...(body?{body:JSON.stringify(body)}:{})});
if (mode==="prepare-live-venues") {
  if (!liveOnly && fixture!=="binance-gas-recheck") throw Error("Use the dedicated live venue test identity");
  const catalog=await local("/api/event-assets");
  const selected=(await local("/api/event-watchlist")).assets;
  const requested=process.argv.slice(3);
  const targets=[...new Set(requested.length ? requested : ["xtz","btc","eth","sol","xrp"])];
  if (new Set([...selected,...targets]).size>10) throw Error("Existing watchlist plus requested targets exceeds Pro capacity");
  for (const asset of targets) {
    const sources=catalog.assets.find(item=>item.id===asset)?.sources??[];
    const venues={upbit_alerts:sources.includes("upbit_notices"),binance_alerts:sources.includes("binance_notices"),bithumb_alerts:sources.includes("bithumb_notices")};
    assert.ok(Object.values(venues).some(Boolean));
    await local("/api/event-watchlist?asset="+asset,"PUT");
    const path="/api/event-alert-settings?asset="+asset;
    const settings=await local(path);
    if (settings.minimum!=="normal" || Object.entries(venues).some(([key,value])=>settings[key]!==value)) {
      await local(path,"PATCH",{...settings,...venues,minimum:"normal"});
    }
    const saved=await local(path);
    assert.ok(Object.entries(venues).every(([key,value])=>saved[key]===value) && saved.minimum==="normal");
    console.log(asset,Object.keys(venues).filter(k=>venues[k]).join(","));
  }
  console.log(targets.length,"dedicated watch assets checked for supported venue sources");
}
if(mode==="setup"){
  const active=await rows("subscriptions?user_id=eq."+owner+"&provider=eq.manual&status=eq.active&select=current_period_end");
  if (!active.some(s=>Date.parse(s.current_period_end)>Date.now())) {
    const sub={user_id:owner,provider:"manual",plan:stock?"stocks_monthly":"crypto_monthly",market_scope:market,status:"active",current_period_end:new Date(Date.now()+7*86400000).toISOString()};
    await request(new URL("/rest/v1/subscriptions",api),{method:"POST",headers:h(service),body:JSON.stringify(sub)});
  }
  if (supply) {
    await local("/api/event-watchlist?asset="+supplyAsset,"PUT");
    const endpoint="/api/event-alert-settings?asset="+supplyAsset;
    const settings=await local(endpoint);
    if (!settings.factor_alerts) await local(endpoint,"PATCH",{...settings,factor_alerts:true});
  }
  if (stock) await local("/api/event-watchlist?asset="+stockAsset,"PUT");
  if (fixture==="default") {
    await local("/api/event-watchlist?asset=btc","PUT");
    const settings=await local("/api/event-alert-settings?asset=btc");
    if(!settings.releases) await local("/api/event-alert-settings?asset=btc","PATCH",{...settings,releases:true,corrections:true});
  }
}
if(mode==="enroll" || mode==="preview") {
  const require=createRequire(import.meta.url);
  const browser=await require(process.env.PLAYWRIGHT_MODULE||"playwright").chromium.connectOverCDP("http://127.0.0.1:56436",{timeout:10000});
  try {
    const page=browser.contexts().flatMap(ctx=>ctx.pages()).find(p=>{try{return new URL(p.url()).origin===site.origin;}catch{return false;}});
    if(!page) throw Error("The dedicated local WebView is not open");
    await page.goto(site.origin+"/dev/event-login");
    await page.getByLabel("개발 이메일").fill(creds.email);
    await page.getByLabel("비밀번호").fill(creds.password);
    await page.getByRole("button",{name:"로그인",exact:true}).click();
    await page.waitForURL(site.origin+"/crypto/home");
    if(mode==="preview"){
      const feed=await local("/api/event-feed?asset=btc");
      const event=feed.releases.find(r=>r.source==="bitcoin_core");
      if(!event) throw Error("No Bitcoin Core event");
      await page.goto(site.origin+"/crypto/news?feed=events&asset=btc&event="+event.id);
      await page.getByRole("heading",{name:"사건 상세"}).waitFor();
      const original=await page.getByRole("link",{name:"Bitcoin Core 원문",exact:true}).getAttribute("href");
      if(original!==event.sourceUrl || new URL(page.url()).searchParams.get("event")!==event.id) throw Error("Event mismatch");
      console.log("Physical WebView direct navigation",event.id,event.tag);
    } else {
      if (tokenized) {
        await page.goto(site.origin+"/?view=assets");
        await page.getByRole("button",{name:/^토큰화 증권 /}).click();
        const search=page.getByPlaceholder("이름 또는 심볼");
        const symbol=eventAssetSymbol(binanceAsset);
        await search.fill(symbol);
        if (!(await local("/api/event-watchlist")).assets.includes(binanceAsset)) await page.getByRole("button",{name:symbol+" 관심 추가",exact:true}).click();
        await page.getByRole("button",{name:symbol+" 관심 해제",exact:true}).waitFor();
        await page.reload();await search.fill(symbol);
        await page.getByRole("button",{name:symbol+" 관심 해제",exact:true}).waitFor();
      }
      if (directoryFixture) {
        await page.goto(site.origin+"/?view=assets");
        const search=page.getByPlaceholder("이름 또는 심볼");
        await search.fill("META");
        await page.locator('a[href="/?asset=upbit-meta"]').first().waitFor();
        await page.locator('a[href="/?asset=meta"]').first().waitFor();
        await search.fill("BLUR");
        const accountWatch=await local("/api/event-watchlist");
        if (!accountWatch.assets.includes(upbitAsset)) await page.locator('div.flex:has(> div > a[href="/?asset=upbit-blur"])').getByRole("button",{name:/관심 추가$/}).click();
        await page.locator('div.flex:has(> div > a[href="/?asset=upbit-blur"])').getByRole("button",{name:/관심 해제$/}).waitFor();
        await page.reload();await search.fill("BLUR");
        await page.locator('div.flex:has(> div > a[href="/?asset=upbit-blur"])').getByRole("button",{name:/관심 해제$/}).waitFor();
      }
      await page.goto(site.origin+"/?view=alerts");
      const enable=page.getByRole("button",{name:/^(이 기기에 사건 알림 연결|기기 연결 다시 확인)$/});
      await enable.click({timeout:20000});
      let synced=false;
      for (let i=0;i<30 && !synced;i++) {
        const devices=await rows("push_tokens?user_id=eq."+owner+"&enabled=eq.true&provider=eq.fcm&platform=eq.android&select=radar_bound_at,last_registered_at,markets");
        const binding=await connectedBinding(page,owner);
        synced=!!binding && devices.filter(d=>d.markets.includes("crypto") && d.markets.includes("stocks") &&
          radarPushBinding(owner,Date.parse(d.radar_bound_at??d.last_registered_at))===binding).length===1;
        if (!synced) await new Promise(resolve=>setTimeout(resolve,1000));
      }
      if (!synced) throw Error("Device binding did not match the development server");
      if (directoryFixture) {
        await page.getByText("BLUR 알림 설정",{exact:true}).click();
        await page.getByLabel("업비트 현물 상장·거래지원 종료·거래유의 지정 및 변경",{exact:true}).check();
        await page.getByRole("button",{name:"설정 저장",exact:true}).click();
        await page.getByText("알림 설정을 저장했습니다.",{exact:true}).waitFor();
        assert.equal((await local("/api/event-alert-settings?asset="+upbitAsset)).upbit_alerts,true);
      }
      if (supply) {
        await page.getByText(eventAssetSymbol(supplyAsset)+" 알림 설정",{exact:true}).click();
        await page.getByLabel(arbRelease?"재단 베스팅 지갑 실제 지급":"공식 공급 일정·전망 변경",{exact:true}).check();
        await page.getByRole("button",{name:"설정 저장",exact:true}).click();
        await page.getByText("알림 설정을 저장했습니다.",{exact:true}).waitFor();
        assert.equal((await local("/api/event-alert-settings?asset="+supplyAsset)).factor_alerts,true);
      }
      if (tokenized) {
        await page.getByText(eventAssetSymbol(binanceAsset)+" 알림 설정",{exact:true}).click();
        await page.getByLabel("바이낸스 현물 상장·거래쌍 종료",{exact:true}).check();
        await page.getByRole("button",{name:"설정 저장",exact:true}).click();
        await page.getByText("알림 설정을 저장했습니다.",{exact:true}).waitFor();
      }
      if (stock) {
        await page.getByText(eventAssetSymbol(stockAsset)+" 알림 설정",{exact:true}).click();
        const checkbox=page.getByLabel(ownership?"내부자 보통주 매수·매도 신고 (Form 4·4/A)":"분기·연간 공시",{exact:true});
        await checkbox.check();await page.getByRole("button",{name:"설정 저장",exact:true}).click();
        await page.getByText("알림 설정을 저장했습니다.",{exact:true}).waitFor();
        const flags=await local("/api/event-alert-settings?asset="+stockAsset);
        assert.equal(flags[ownership?"filing_ownership":"filing_reports"],true);
        if (ownership) assert.equal(flags.filing_reports,false);
      }
    }
  } catch {throw Error("Development device "+mode+" did not complete");}
  finally {await browser.close();}
}
const devices=await rows("push_tokens?user_id=eq."+owner+"&enabled=eq.true&provider=eq.fcm&platform=eq.android&select=id,markets,radar_bound_at,last_registered_at");
let eligible=devices.filter(d=>d.markets.includes(market));
if (eligible.length>1 && ["validate-fcm","replay-watched-venue","watch-live-venue"].includes(mode)) {
  const {chromium}=createRequire(import.meta.url)(process.env.PLAYWRIGHT_MODULE||"playwright");
  const browser=await chromium.connectOverCDP("http://127.0.0.1:56436",{timeout:10000});
  try {
    const page=browser.contexts().flatMap(c=>c.pages()).find(p=>new URL(p.url()).origin===site.origin);
    assert.ok(page,"Connect the dedicated development device");
    const binding=await connectedBinding(page,owner);
    assert.ok(binding,"Dedicated device registration required");
    eligible=eligible.filter(d=>radarPushBinding(owner,Date.parse(d.radar_bound_at??d.last_registered_at))===binding);
    assert.equal(eligible.length,1,"A unique attached device must match");
  } finally {await browser.close();}
}
if(mode==="enroll" && !eligible.length) throw Error("Device token not registered. Check Android notification permission and the dedicated Firebase project.");
if (mode==="validate-fcm") {
  assert.equal(eligible.length,1);
  const project=process.env.EVENT_RADAR_TEST_FIREBASE_PROJECT_ID;
  const {cliReplaySender}=await import("./event-radar-cli-replay.mjs");
  const validate=await cliReplaySender(project,process.env.EVENT_RADAR_TEST_FIREBASE_CLI_MODULE,{validateOnly:true});
  const [device]=await rows("push_tokens?user_id=eq."+owner+"&id=eq."+eligible[0].id+"&enabled=eq.true&select=token");
  assert.ok(device?.token);
  await validate({token:device.token,title:"개발 발송 설정 확인",body:"FCM 요청 검증",dataOnly:true,ttlSeconds:60});
  console.log("Development FCM validate-only request accepted");
} else if (mode==="worker-check" || mode==="worker-watch") {
  if (eligible.length!==1) throw Error("Exactly one enrolled Android installation is required");
  const client=JSON.parse(await readFile(new URL("android/app/google-services.json",root),"utf8"));
  if (client.project_info?.project_id!==process.env.EVENT_RADAR_TEST_FIREBASE_PROJECT_ID || !client.client?.some(c=>c.client_info?.android_client_info?.package_name==="com.staronlabs.chartradar.eventdev")) throw Error("Dedicated Android project mismatch");
  const env={...process.env,EVENT_RADAR_TEST_USER_ID:owner,EVENT_RADAR_TEST_TOKEN_ID:eligible[0].id};
  const {local,missing}=testPushReadiness(env);
  console.log(JSON.stringify({scope:"development-worker",registeredAndroid:1,ready:local && !missing.length,missing}));
  if (!local || missing.length) process.exitCode=1;
  else if (mode==="worker-watch") {
    Object.assign(process.env,{EVENT_RADAR_TEST_USER_ID:owner,EVENT_RADAR_TEST_TOKEN_ID:eligible[0].id});
    process.argv=[process.execPath,"scripts/event-radar-worker.mjs","--watch"];
    await import("./event-radar-worker.mjs");
  }
} else if (mode==="watch-live-venue") {
  assert.ok(liveOnly || fixture==="binance-gas-recheck","Use the dedicated live venue test identity");
  assert.equal(eligible.length,1);
  const since=Date.parse(process.env.EVENT_RADAR_TEST_STARTED_AT??"");
  assert.ok(Number.isFinite(since) && since<=Date.now());
  const after=encodeURIComponent(new Date(since).toISOString());
  const scopedEnv={...process.env,EVENT_RADAR_TEST_USER_ID:owner,EVENT_RADAR_TEST_TOKEN_ID:eligible[0].id};
  const readLedger = path => readDeviceLedger(rows, path);
  const observationFields="version,change_kind,live_observation,published_at,source_event_at,source_updated_at,detected_at,release:event_radar_releases!inner(source_id)";
  const noticePath="event_radar_notices?user_id=eq."+owner+"&token_id=eq."+eligible[0].id+"&replay=eq.false&requested_at=gte."+after+
    "&status=in.(accepted,unknown,failed)&order=requested_at.asc&select=event_id,version,status,client_received_at,client_opened_at,"+
    "observation:event_radar_release_versions!inner("+observationFields+")&observation.release.source_id=in.(upbit_notices,binance_notices,bithumb_notices)";
  console.log("Waiting for a new official notice in the dedicated account");
  await watchVenueReceipts({
    since,readNotices:()=>readLedger(noticePath),
    tap:async existing=>{
      const [entry]=await readLedger("event_radar_inbox?user_id=eq."+owner+"&event_id=eq."+existing.event_id+"&version=eq."+existing.version+"&replay=eq.false&select=asset_id");
      const release=existing.observation.release;
      const venue={binance_notices:"바이낸스",upbit_notices:"업비트",bithumb_notices:"빗썸"}[release?.source_id];
      assert.ok(venue && /^[a-z0-9-]+$/.test(entry.asset_id));
      const result=execFileSync("powershell.exe",["-NoProfile","-NonInteractive","-File","scripts/tap-event-test-notice.ps1","-EventId",existing.event_id,"-Asset",eventAssetSymbol(entry.asset_id),"-VenueSource",release.source_id],{encoding:"utf8",windowsHide:true,timeout:30000});
      return result.includes("Tapped dedicated notification");
    },
    verify:existing=>{
      const proof=spawnSync(process.execPath,["--env-file=.env.local","scripts/event-radar-device.mjs","verify-live-opened",existing.event_id,String(existing.version)],{env:scopedEnv,stdio:"inherit",windowsHide:true,timeout:45000});
      if (proof.error) throw proof.error;
      if (proof.status===2) return false;
      if (proof.status!==0) throw Error("Live device evidence check failed");
      return true;
    }
  });
} else if (mode==="verify-wallet-followup-replay") {
  assert.equal(fixture,"binance-gas-recheck");
  assert.equal(eligible.length,1);
  const asset="xpla", event=process.argv[3];
  assert.match(event??"",/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/);
  const watches=await local("/api/event-watchlist");
  assert.deepEqual([...watches.assets].sort(),["btc","eth","sol","xrp","xtz"]);
  const history=assetId=>rows("event_radar_inbox?user_id=eq."+owner+"&asset_id=eq."+assetId+"&select=event_id,replay");
  assert.equal((await history("xrp")).length,0,"Only rotate an unused slot on the dedicated test account");
  const versions=await rows("event_radar_release_versions?event_id=eq."+event+"&order=version.desc&limit=1&select=version,published_at,change_kind,facts");
  const version=versions[0];
  assert.ok(version?.change_kind==="update" && version.facts.status==="wallet_resumption_notice");
  const prior=await rows("event_radar_notices?user_id=eq."+owner+"&event_id=eq."+event+
    "&version=eq."+version.version+"&replay=eq.true&select=status");
  assert.equal(prior.length,0,"This follow-up has already been claimed for the test account");
  const modified=Date.parse(version.facts.noticeModifiedAt);
  assert.ok(modified>Date.parse(version.published_at) && modified<Date.now()-3600000);
  const start=new Date().toISOString();
  const prefs=assetId=>"/api/event-alert-settings?asset="+assetId;
  const watch=assetId=>"/api/event-watchlist?asset="+assetId;
  const previous=await local(prefs("xrp"));
  const runDevice=(...args)=>execFileSync(process.execPath,["--env-file=.env.local","scripts/event-radar-device.mjs",...args],{
    env:{...process.env,EVENT_RADAR_TEST_STARTED_AT:start},encoding:"utf8",windowsHide:true,timeout:75000
  });
  const formatter=new Intl.DateTimeFormat("sv-SE",{timeZone:"Asia/Seoul",year:"numeric",month:"2-digit",day:"2-digit",hour:"2-digit",minute:"2-digit",hourCycle:"h23"});
  const expectedBody="공식 후속 발표 · 원문 수정 "+formatter.format(modified)+" KST";
  await local(watch("xrp"),"DELETE");
  try {
    await local(watch(asset),"PUT");
    await local(prefs(asset),"PATCH",{...await local(prefs(asset)),bithumb_alerts:true,minimum:"normal"});
    assert.match(runDevice("replay-watched-venue",asset,event),/Historical watched venue[^\n]+ accepted/);
    let tapped=false;
    for (let attempt=0;attempt<6 && !tapped;attempt++) {
      await delay(2000);
      const result=execFileSync("powershell.exe",["-NoProfile","-NonInteractive","-File","scripts/tap-event-test-notice.ps1",
        "-EventId",event,"-Asset","XPLA","-VenueSource","bithumb_notices","-Replay","-ExpectedBody",expectedBody],{
        encoding:"utf8",windowsHide:true,timeout:30000});
      tapped=result.includes("Tapped dedicated notification");
    }
    assert.ok(tapped,"The expected follow-up banner must be visible on the device");
    const verified=runDevice("verify-watched-replay",event,String(version.version));
    assert.match(verified,/Historical Android tap matched bithumb_notices xpla/);
    console.log("Verified Android banner:",expectedBody);
    console.log(verified.split("\n").find(line=>line.startsWith("Historical Android tap matched")));
  } finally {
    const added=await history(asset);
    assert.ok(added.every(item=>item.replay && item.event_id===event),"Retain the temporary watch if a new live event arrived");
    await local(watch(asset),"DELETE");
    await local(watch("xrp"),"PUT");
    await local(prefs("xrp"),"PATCH",{...previous,revision:(await local(prefs("xrp"))).revision});
    const restored=await local(prefs("xrp"));
    for (const key of Object.keys(previous).filter(key=>key!=="revision")) assert.deepEqual(restored[key],previous[key]);
    assert.deepEqual([...(await local("/api/event-watchlist")).assets].sort(),[...watches.assets].sort());
  }
} else if (mode==="replay-watched-venue") {
  const asset=process.argv[3], event=process.argv[4];
  assert.equal(fixture,"binance-gas-recheck");
  assert.equal(eligible.length,1);
  assert.match(asset??"",/^[a-z0-9-]{1,64}$/);
  assert.match(event??"",/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/);
  const client=JSON.parse(await readFile(new URL("android/app/google-services.json",root),"utf8"));
  assert.equal(client.project_info.project_id,process.env.EVENT_RADAR_TEST_FIREBASE_PROJECT_ID);
  const watches=await local("/api/event-watchlist");
  assert.ok(watches.assets.includes(asset),"Replay requires an existing watch");
  const detail=await local("/api/event-feed?asset="+asset+"&event="+event);
  const release=detail.releases.find(item=>item.id===event && item.assets.includes(asset));
  assert.ok(release && ["bithumb_notices","upbit_notices","binance_notices"].includes(release.source));
  assert.ok(Date.parse(release.publishedAt)<Date.now()-3600000,"Historical releases only");
  const settings=await local("/api/event-alert-settings?asset="+asset);
  assert.equal(settings[release.source.replace("_notices","_alerts")],true);
  console.log("Historical watched venue",event,release.publishedAt,await sendTestNotice(rpc,{
    replayEvent:event,env:{...process.env,EVENT_RADAR_TEST_PUSH:"enabled",EVENT_RADAR_TEST_USER_ID:owner,EVENT_RADAR_TEST_TOKEN_ID:eligible[0].id}
  }));
} else if(mode==="live-once") {
  if(eligible.length!==1 || !process.env.EVENT_RADAR_TEST_FIREBASE_CLI_MODULE) throw Error("One enrolled device and interactive development Firebase login required");
  const result=await sendTestNotice(rpc,{interactiveOnce:true,env:{...process.env,EVENT_RADAR_TEST_PUSH:"enabled",
    EVENT_RADAR_TEST_USER_ID:owner,EVENT_RADAR_TEST_TOKEN_ID:eligible[0].id}});
  console.log("Single live notification check",result);
} else if(["replay","replay-bithumb","replay-upbit","replay-binance","replay-supply","replay-stock"].includes(mode)) {
  if(eligible.length!==1 || !process.env.EVENT_RADAR_TEST_FIREBASE_PROJECT_ID) throw Error("One enrolled Android installation and the dedicated Firebase project are required");
  const client=JSON.parse(await readFile(new URL("android/app/google-services.json",root),"utf8"));
  if(client.project_info.project_id!==process.env.EVENT_RADAR_TEST_FIREBASE_PROJECT_ID) throw Error("Dedicated client/server Firebase project mismatch");
  const venue=mode.split("-")[1];
  if (["upbit","binance"].includes(venue) && venue!==fixtureVenue) throw Error("Use the matching local venue fixture");
  if (stock!==(venue==="stock")) throw Error("Use the matching development market fixture");
  if (supply!==(venue==="supply")) throw Error("Use the matching supply fixture");
  const marketNotice=Boolean(venue) && !stock && !supply;
  const asset=({supply:supplyAsset,stock:stockAsset,bithumb:bithumbAsset,upbit:upbitAsset,binance:binanceAsset})[venue]??"btc";
  if(marketNotice) {
    await local("/api/event-watchlist?asset="+asset,"PUT");
    const settings=await local("/api/event-alert-settings?asset="+asset);
    const field=venue+"_alerts";
    if(!settings[field]) await local("/api/event-alert-settings?asset="+asset,"PATCH",{...settings,[field]:true});
  }
  const requested=process.argv[3];
  if (requested && (!marketNotice || !/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(requested))) throw Error("Expected a historical venue event ID");
  const feed=await local("/api/event-feed?asset="+asset+(requested?"&event="+requested:""));
  if (requested && !feed.releases.every(r=>r.id===requested)) throw Error("Different event returned");
  const record=stock?feed.releases.find(r=>(ownership?r.facts.ownership:r.facts.quarter) && !r.tag.endsWith("/A") && Date.parse(r.publishedAt)<Date.now()-3600000):feed.releases.find(r=>r.source===(supply?supplySource:marketNotice?venue+"_notices":"bitcoin_core") && r.assets.includes(asset) && (!tokenized || r.facts.noticeProduct==="bstocks") && (fixture!=="upbit-warning" || r.facts.status==="warning_extended") && (!postponed || r.facts.listingFollowup?.status==="postponed") && Date.parse(r.publishedAt)<Date.now()-3600000);
  if(!record) throw Error("No historical subscribed release");
  const replayId=stock?(await rows("event_radar_releases?source_id=eq."+stockSource+"&external_id=eq."+record.facts.disclosure.accession+"&select=id"))[0]?.id:record.id;
  assert.ok(replayId);
  console.log("Historical release",replayId,record.tag,record.publishedAt,await sendTestNotice(rpc,{replayEvent:replayId,env:{...process.env,
    EVENT_RADAR_TEST_PUSH:"enabled",EVENT_RADAR_TEST_USER_ID:owner,EVENT_RADAR_TEST_TOKEN_ID:eligible[0].id}}));
} else if (mode==="verify-live-opened" || mode==="verify-watched-replay") {
  const replay=mode==="verify-watched-replay";
  const since=Date.parse(process.env.EVENT_RADAR_TEST_STARTED_AT??"");
  if (!Number.isFinite(since) || since>Date.now()) throw Error("Provide the start time of this live test");
  const requested=process.argv[3];
  if (replay) assert.ok(requested,"Provide the replayed event ID");
  if (requested && !/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(requested)) throw Error("Invalid official event ID");
  const version=Number(process.argv[4]??1);
  assert.ok(Number.isSafeInteger(version) && version>0);
  const [notice]=await rows("event_radar_notices?user_id=eq."+owner+"&replay=eq."+replay+"&status=eq.accepted&version=eq."+version+
    (!replay && process.env.EVENT_RADAR_TEST_TOKEN_ID?"&token_id=eq."+encodeURIComponent(process.env.EVENT_RADAR_TEST_TOKEN_ID):"")+
    (requested?"&event_id=eq."+requested:"")+"&requested_at=gte."+encodeURIComponent(new Date(since).toISOString())+
    "&order=requested_at.desc&limit=1&select=event_id,version,requested_at,provider_accepted_at,client_received_at,client_opened_at");
  assert.ok(notice?.provider_accepted_at && notice.client_received_at && notice.client_opened_at,"Live delivery and physical tap required");
  const [entry]=await rows("event_radar_inbox?user_id=eq."+owner+"&replay=eq."+replay+"&event_id=eq."+notice.event_id+"&version=eq."+notice.version+"&select=asset_id");
  assert.ok(entry?.asset_id);
  const data=await local("/api/event-feed?asset="+entry.asset_id+"&event="+notice.event_id);
  const release=data.releases.find(r=>r.id===notice.event_id && r.assets.includes(entry.asset_id));
  assert.ok(release && ["upbit_notices","binance_notices","bithumb_notices"].includes(release.source));
  const [observation]=await rows("event_radar_release_versions?event_id=eq."+notice.event_id+"&version=eq."+version+
    "&select=live_observation,change_kind,source_event_at,source_updated_at,published_at,detected_at");
  if (replay) assert.ok(observation && Date.parse(observation.published_at)<since);
  else assert.ok(observedDuringTest({...observation,version},since));
  assert.ok(version===1?observation.change_kind==="first":["update","correction"].includes(observation.change_kind));
  const browser=await createRequire(import.meta.url)(process.env.PLAYWRIGHT_MODULE||"playwright").chromium.connectOverCDP("http://127.0.0.1:56436");
  try {
    const page=browser.contexts().flatMap(c=>c.pages()).find(p=>new URL(p.url()).origin===site.origin);
    assert.ok(page);
    const {candles,interval}=await inspectOpenVenueChart(page,data,release,entry.asset_id);
    const output=new URL("output/playwright/event-radar/",root);
    await mkdir(output,{recursive:true});
    const {fileURLToPath}=await import("node:url");
    const filename=(replay?"watched-replay-":"live-")+release.id+(version===1?"":"-v"+version);
    await captureDevelopmentScreen(fileURLToPath(new URL(filename+".png",output)));
    await writeFile(new URL(filename+".json",output),JSON.stringify({replay,source:release.source,asset:entry.asset_id,observation,
      original:release.sourceUrl,published:release.publishedAt,firstSeen:release.firstSeenAt,notice,candles,interval,
      chartStatus:interval?"verified":"pending"},null,2));
    console.log(replay?"Historical Android tap matched":"Live Android tap matched",release.source,entry.asset_id,release.id,interval??"chart pending",candles,"candles");
    if (!replay && !interval) process.exitCode=2;
  } finally {await browser.close();}
} else if (mode==="verify-opened" && supply) {
  const [notice]=await rows("event_radar_notices?user_id=eq."+owner+"&replay=eq.true&status=eq.accepted&order=claimed_at.desc&limit=1&select=event_id,client_received_at,client_opened_at");
  assert.ok(notice?.client_received_at && notice.client_opened_at,"Physical receipt and tap required");
  const detail=await local("/api/event-feed?asset="+supplyAsset+"&event="+notice.event_id);
  const record=detail.releases.find(r=>r.id===notice.event_id && r.source===supplySource && r.assets.includes(supplyAsset));
  assert.ok(record && (arbRelease?record.facts.tx:record.facts.groups) && detail.spotHistory?.market.asset===supplyAsset && detail.spotHistory.points.length);
  const browser=await createRequire(import.meta.url)(process.env.PLAYWRIGHT_MODULE||"playwright").chromium.connectOverCDP("http://127.0.0.1:56436");
  try {
    const page=browser.contexts().flatMap(ctx=>ctx.pages()).find(p=>new URL(p.url()).origin===site.origin);
    await page.getByRole("heading",{name:"사건 상세",exact:true}).waitFor();
    const route=new URL(page.url());
    assert.equal(route.searchParams.get("event"),record.id);
    assert.equal(route.searchParams.get("asset"),supplyAsset);
    if (arbRelease) {
      assert.equal(record.sourceUrl,"https://arbiscan.io/tx/"+record.facts.tx);
      assert.equal(await page.getByRole("link",{name:/Arbitrum One.*재단 지급 원문/}).getAttribute("href"),record.sourceUrl);
      await page.getByText("실제 지급량 · "+record.facts.amount.replace(/\B(?=(\d{3})+\.)/g,",")+" ARB",{exact:true}).waitFor();
      await page.getByText("지정 수령 주소 · "+record.facts.destination,{exact:true}).waitFor();
    } else {
      assert.equal(await page.getByRole("link",{name:/Babylon.*원문/}).getAttribute("href"),record.sourceUrl);
      assert.ok((await page.getByRole("link",{name:"확인한 문서 버전"}).getAttribute("href")).includes("/blob/"+record.facts.documentHash+"/"));
      await page.getByText(/매월 약 .* BABY 예정/).first().waitFor();
      await page.getByText(/실제 이행 미확인/).first().waitFor();
    }
    const chart=page.getByRole("region",{name:"사건 이후 현물 가격 추적"});
    await chart.getByRole("button",{name:"7일"}).click();
    assert.equal(await chart.locator("svg circle").count(),detail.spotHistory.points.length);
    await chart.locator("svg").getByText(arbRelease?"원장 실행":"문서 수정",{exact:true}).waitFor();
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
    const {fileURLToPath}=await import("node:url");
    await chart.scrollIntoViewIfNeeded();
    await page.screenshot({path:fileURLToPath(new URL("output/playwright/event-radar/"+(arbRelease?"phone-arb-vesting-release-chart.png":"phone-baby-supply-chart.png"),root))});
    console.log("Supply event tap matched",record.id,supplyAsset,record.facts.tx??record.facts.documentUpdatedAt,detail.spotHistory.points.length,"hourly bars");
  } finally {await browser.close();}
} else if (mode==="verify-opened" && stock) {
  const [notice]=await rows("event_radar_notices?user_id=eq."+owner+"&replay=eq.true&status=eq.accepted&order=claimed_at.desc&limit=1&select=event_id,client_received_at,client_opened_at");
  assert.ok(notice?.client_received_at && notice.client_opened_at,"Physical receipt and tap required");
  const [ledger]=await rows("event_radar_releases?id=eq."+notice.event_id+"&select=external_id,asset_id,source_id");
  assert.equal(ledger.source_id,stockSource);
  const detail=await local("/api/event-feed?asset="+stockAsset+"&event="+notice.event_id);
  const report=detail.releases[0];
  assert.equal(report.id,"sec-"+stockAsset+"-"+ledger.external_id);
  const require=createRequire(import.meta.url);
  const browser=await require(process.env.PLAYWRIGHT_MODULE||"playwright").chromium.connectOverCDP("http://127.0.0.1:56436");
  try {
    const page=browser.contexts().flatMap(ctx=>ctx.pages()).find(p=>new URL(p.url()).origin===site.origin);
    await page.getByRole("heading",{name:"사건 상세",exact:true}).waitFor();
    const route=new URL(page.url());
    assert.equal(route.searchParams.get("event"),notice.event_id);assert.equal(route.searchParams.get("asset"),ledger.asset_id);
    assert.equal(await page.getByRole("link",{name:"SEC 공시 원문",exact:true}).getAttribute("href"),report.sourceUrl);
    if (ownership) {
      for (const t of report.facts.ownership.transactions) await page.getByText("거래일 "+t.date+" · "+(t.code==="P"?"매수":"매도")+" "+t.shares+"주",{exact:true}).waitFor();
    } else await page.getByText(report.facts.quarter.values.eps+" USD/주",{exact:true}).waitFor();
    if (detail.spotHistory) await page.getByRole("region",{name:"공시 이후 원주 가격 추적"}).waitFor();
    if (detail.equityDaily) {
      const chart=page.getByRole("region",{name:"미국 주식 공시와 정규장 일봉"});
      await chart.waitFor();
      if(fixture==="stock-seagate-chart") {
        assert.ok(detail.equityDaily.precise && detail.equityDaily.points.length>=3);
        assert.equal(await chart.locator("svg circle").count(),detail.equityDaily.points.length);
        await chart.locator("svg").getByText("공시 접수일",{exact:true}).waitFor();
        await chart.scrollIntoViewIfNeeded();
      }
    } else if (fixture==="stock-seagate-chart") throw Error("Verified daily chart is required for this replay");
    else if (!detail.spotHistory) await page.getByText(/원주 가격 미확보/).waitFor();
    const output=new URL("output/playwright/event-radar/",root);await mkdir(output,{recursive:true});
    const {fileURLToPath}=await import("node:url");
    await page.screenshot({path:fileURLToPath(new URL(fixture==="stock"?"phone-stock-notice.png":"phone-"+fixture+".png",output))});
    console.log("Stock notification tap matched",ledger.asset_id,ledger.external_id,report.tag,report.facts.ownership??report.facts.quarter?.values,report.sourceUrl);
  } finally {await browser.close();}
} else if (mode==="verify-opened") {
  const asset=({bithumb:bithumbAsset,upbit:upbitAsset,binance:binanceAsset})[fixtureVenue];
  if (!asset) throw Error("Select the venue fixture");
  const source=fixtureVenue+"_notices";
  const [notice]=await rows("event_radar_notices?user_id=eq."+owner+"&replay=eq.true&status=eq.accepted&order=claimed_at.desc&limit=1&select=id,event_id,client_received_at,client_opened_at");
  assert.ok(notice?.client_received_at && notice?.client_opened_at,"Physical receipt and tap required");
  const detail=await local("/api/event-feed?asset="+asset+"&event="+notice.event_id);
  const release=detail.releases.find(r=>r.id===notice.event_id && r.source===source && r.assets.includes(asset));
  assert.ok(release);
  if (postponed) assert.ok(release.facts.listingFollowup && !detail.trace?.points?.length);
  else if (announced) {
    assert.equal(release.sourceUrl,"https://www.binance.com/en/support/announcement/detail/515fd08935bd4b9c92096f0e1a18dc8c");
    assert.equal(release.facts.noticeProduct,"bstocks");
    assert.equal(release.facts.effectiveAt,"2026-11-30T12:00:00.000Z");
    assert.equal(detail.spotHistory?.market.asset,asset);
    if (Date.now()<Date.parse(release.facts.effectiveAt)) assert.equal(detail.spotHistory.points.length,0);
  }
  else if (tokenized) {assert.equal(release.facts.noticeProduct,"bstocks");assert.ok(release.assets.length>1 && release.assets[0]!==asset && detail.spotHistory?.points.length>0);}
  else if (fixture==="upbit-warning") {
    assert.equal(release.facts.status,"warning_extended");
    assert.deepEqual(release.facts.noticeMarkets[asset],["BTC","USDT"]);
  } else assert.ok(detail.trace?.precise && detail.trace.points.length>0);
  const venue=({bithumb:"빗썸",upbit:"업비트",binance:"바이낸스"})[fixtureVenue];
  const quote=fixtureVenue==="bithumb"?"KRW":release.facts.chartQuotes[asset], symbol=eventAssetSymbol(asset);
  const require=createRequire(import.meta.url);
  const browser=await require(process.env.PLAYWRIGHT_MODULE||"playwright").chromium.connectOverCDP("http://127.0.0.1:56436");
  try {
    const page=browser.contexts().flatMap(ctx=>ctx.pages()).find(p=>new URL(p.url()).origin===site.origin);
    assert.ok(page);
    await page.getByRole("heading",{name:"사건 상세",exact:true}).waitFor({timeout:15000});
    const route=new URL(page.url());
    assert.equal(route.searchParams.get("event"),notice.event_id);assert.equal(route.searchParams.get("asset"),asset);
    const link=page.getByRole("link",{name:venue+" 공식 공지 원문",exact:true});
    assert.equal(await link.getAttribute("href"),release.sourceUrl);
    const chart=page.getByRole("region",{name:"사건 가격 차트"});
    await chart.getByText(venue+" "+symbol+"/"+quote+" 현물 · 5분봉 종가",{exact:true}).waitFor();
    const bars=detail.trace?.points.length??0;
    assert.equal(await chart.locator("svg circle").count(),bars);
    if (postponed) {
      const follow=page.getByRole("link",{name:"바이낸스 연기 공지 원문",exact:true});
      assert.equal(await follow.getAttribute("href"),"https://www.binance.com/en/support/announcement/detail/"+release.facts.listingFollowup.code);
      await page.getByText(/거래 시작이 다음 공지까지 연기/).waitFor();
      assert.equal(await page.getByRole("region",{name:"사건 이후 현물 가격 추적"}).locator("svg circle").count(),0);
    } else if (tokenized) {
      await page.getByText(/바이낸스 bStocks 토큰의 현물 가격/).waitFor();
      const series=page.getByRole("region",{name:"사건 이후 현물 가격 추적"});
      await series.getByRole("button",{name:"7일"}).click();
      assert.equal(await series.locator("svg circle").count(),detail.spotHistory.points.length);
      assert.ok(await series.getByText(/현물 거래 시작 예정 ·/).isVisible());
      if (announced && !detail.spotHistory.points.length) await series.getByText(/가격은 미확보|확인된 체결이 없습니다/).waitFor();
      if (release.assets.length>1) assert.equal(await page.getByRole("link",{name:symbol+" 시장 데이터"}).getAttribute("aria-current"),"page");
    } else if (fixture==="upbit-warning" && !bars) {
      await chart.getByText("이 구간의 가격은 미확보입니다.",{exact:true}).waitFor();
    } else {
      assert.ok(await chart.locator("svg").getByText("발표",{exact:true}).isVisible());
      if (fixture==="binance-directory") {
        assert.ok(release.assets.length>1 && release.assets[0]!==asset);
        assert.equal(await page.getByRole("link",{name:symbol+" 시장 데이터"}).getAttribute("aria-current"),"page");
      }
    }
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
    const output=new URL("output/playwright/event-radar/",root);
    await mkdir(output,{recursive:true});
    if (tokenized) await page.getByRole("region",{name:"사건 이후 현물 가격 추적"}).scrollIntoViewIfNeeded();
    else await chart.scrollIntoViewIfNeeded();
    const {fileURLToPath}=await import("node:url");
    await page.screenshot({path:fileURLToPath(new URL("phone-"+fixture+"-notice.png",output))});
    console.log("Android notification tap matched",release.id,venue,symbol+"/"+quote,bars,"candles",release.sourceUrl);
  } finally {await browser.close();}
} else if(!["status","setup","enroll","preview","prepare-live-venues"].includes(mode)) throw Error("Use setup, status or replay");
if (!["worker-check","worker-watch","validate-fcm","watch-live-venue"].includes(mode)) {
  const notices=await rows("event_radar_notices?user_id=eq."+owner+"&select=event_id,status,requested_at,provider_accepted_at,received_at,opened_at,client_received_at,client_opened_at&order=claimed_at.desc&limit=3");
  console.log(JSON.stringify({dedicatedDevelopmentAccount:true,registeredAndroid:eligible.length,notices}));
}
