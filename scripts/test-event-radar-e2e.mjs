import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { createRequire } from "node:module";
import { mkdir } from "node:fs/promises";
import { sendTestNotice } from "./event-radar-delivery.mjs";

function loopback(value) {
  const url = new URL(value);
  assert.ok(["127.0.0.1", "localhost", "[::1]"].includes(url.hostname) && url.protocol === "http:" && !url.username && !url.password);
  return url.origin;
}
const gateway = loopback(process.env.EVENT_RADAR_DEV_SUPABASE_URL);
assert.equal(gateway, loopback(process.env.NEXT_PUBLIC_SUPABASE_URL));
const base = loopback(process.env.EVENT_RADAR_TEST_APP_URL || "http://127.0.0.1:3000");
const key = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY || process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
assert.ok(key && process.env.EVENT_RADAR_MODE === "local" && !process.env.VERCEL);
const require = createRequire(import.meta.url);
const browserTest = !process.argv.includes("--ownership");
const chromium = browserTest ? require(process.env.PLAYWRIGHT_MODULE || "playwright").chromium : null;
async function auth(path, body) {
  const res = await fetch(gateway + "/auth/v1/" + path, {method:"POST", headers:{apikey:key, "Content-Type":"application/json"}, body:JSON.stringify(body)});
  assert.ok(res.ok, path.split("?")[0] + " HTTP " + res.status);
  return res.json();
}
async function account() {
  const credentials = {email:"radar-" + randomUUID() + "@example.test", password:randomUUID() + "Aa7!"};
  await auth("signup", credentials);
  return { credentials, login: await auth("token?grant_type=password", credentials) };
}
function headers(session) { return {Authorization:"Bearer " + session.access_token}; }
async function watch(session, method = "GET") {
  const res = await fetch(base + "/api/event-watchlist?asset=btc", {method, headers:headers(session)});
  assert.equal(res.status, 200, "watchlist " + method);
  return res.json();
}
const fixtures=[];
try {
const a=await account(); fixtures.push(a);
const b=await account(); fixtures.push(b);
const { assets } = await watch(b.login);
assert.deepEqual(assets, []);
assert.equal((await fetch(base + "/api/event-watchlist")).status, 401);
await watch(a.login, "PUT");
const again = await auth("token?grant_type=password", a.credentials);
assert.deepEqual((await watch(again)).assets, ["btc"]);
assert.deepEqual((await watch(b.login)).assets, []);
const foreign = await fetch(gateway + "/rest/v1/event_watchlist?select=asset_id&user_id=eq." + a.login.user.id, {headers:{apikey:key, ...headers(b.login)}});
assert.equal(foreign.status, 200);
assert.deepEqual(await foreign.json(), []);
const forbidden = await fetch(gateway + "/rest/v1/rpc/set_event_watch_asset", {method:"POST", headers:{apikey:key,...headers(b.login),"Content-Type":"application/json"}, body:JSON.stringify({p_user_id:a.login.user.id,p_asset_id:"btc",p_enabled:false,p_limit:5})});
assert.ok([401,403,404].includes(forbidden.status));
assert.deepEqual((await watch(again)).assets, ["btc"]);
await watch(again, "DELETE");
console.log("GoTrue A/B password re-login, owner REST isolation and service RPC denial passed");

if (browserTest) {
  const tab=(page,name)=>page.getByRole("navigation",{name:"차트레이더 주요 메뉴"}).getByRole("link",{name,exact:true});
  const browser = await chromium.launch({headless:true});
  async function loggedInPage(login, width) {
    const ctx = await browser.newContext({viewport:{width,height:width===360?800:844},isMobile:true,hasTouch:true});
    const page = await ctx.newPage();
    // GoTrue issued this session through the password flow. Keep credentials out of navigation logs.
    await ctx.addInitScript(({origin,login})=>{
      if (location.origin === origin && !localStorage.getItem("chartRadar.supabase.session")) {
        localStorage.setItem("chartRadar.supabase.session", JSON.stringify({accessToken:login.access_token,
          userId:login.user.id, expiresAt:login.expires_at, tokenType:"bearer"}));
      }
    }, {origin:base,login});
    await page.goto(base + "/?view=assets", {waitUntil:"domcontentloaded"});
    await page.getByLabel("종목 검색").fill("BTC");
    await page.getByRole("button", {name:/^BTC 관심 (추가|해제)$/}).waitFor();
    return {ctx,page};
  }
  async function searchFeed(page, asset, {authenticated, expanded}) {
    await tab(page,"관심 종목").click();
    await page.getByLabel("종목 검색").fill(asset.toUpperCase());
    const [response]=await Promise.all([
      page.waitForResponse(r=>r.url()===base+"/api/event-feed?asset="+asset),
      page.locator('a[href="/?asset='+asset+'"]').click()
    ]);
    assert.equal(response.status(),200);
    assert.equal(Boolean(await response.request().headerValue("authorization")),authenticated,asset+" search session");
    const feed=await response.json();
    assert.equal(feed.selectedAsset,asset);
    const ids=feed.releases.map(r=>r.id).sort();
    if (expanded) assert.ok(ids.length>3 && ids.length<=50,asset+" paid history");
    else assert.equal(ids.length,3,asset+" preview or Basic history");
    const cards=page.locator("article h2 a");
    await cards.nth(ids.length-1).waitFor({state:"attached"});
    assert.deepEqual(await cards.evaluateAll(links=>links.map(link=>new URL(link.href).searchParams.get("event")).sort()),ids);
    return ids;
  }
  try {
    const guest=await browser.newContext({viewport:{width:360,height:800},isMobile:true,hasTouch:true});
    const output = "output/playwright/event-radar";
    await mkdir(output, {recursive:true});
    const landing=await guest.newPage();
    await landing.goto(base+"/",{waitUntil:"domcontentloaded"});
    await landing.getByRole("heading",{name:"사건 피드"}).waitFor();
    const catalog=(await (await fetch(base+"/api/event-assets")).json()).assets;
    assert.ok(catalog.filter(a=>a.scope==="stocks").length>=38);
    assert.ok(catalog.filter(a=>a.scope==="crypto").length>=16);
    assert.ok(catalog.filter(a=>a.featured).length>0 && catalog.filter(a=>a.featured).length<=6);
    await landing.locator("article h2 a").first().waitFor();
    // An exchange directory can list a verified market before its first supported announcement.
    // Compare an empty coin feed against stored source links, including venue-specific identities.
    const adminKey=process.env.EVENT_RADAR_DEV_SERVICE_KEY;
    assert.ok(adminKey);
    async function storedNotice(source,externalId) {
      const lookup=await fetch(gateway+"/rest/v1/event_radar_releases?select=id&source_id=eq."+source+"&external_id=eq."+externalId,{headers:{apikey:adminKey,Authorization:"Bearer "+adminKey}});
      assert.ok(lookup.ok);
      const [notice]=await lookup.json();
      assert.ok(notice,"seed official notice "+externalId+" from "+source);
      return notice.id;
    }
    const hkId=await storedNotice("binance_notices","f0af5f4dd2864cd288b8b74ce01952f5");
    const hkAssets=["binance-tencentb","binance-minimaxb","binance-zhipub"];
    for (const id of hkAssets) {
      assert.ok(catalog.some(a=>a.id===id && a.underlying),"official tokenized product "+id);
      const detail=await (await fetch(base+"/api/event-feed?asset="+id+"&event="+hkId)).json();
      assert.equal(detail.releases[0].sourceUrl,"https://www.binance.com/en/support/announcement/detail/f0af5f4dd2864cd288b8b74ce01952f5");
      assert.equal(detail.selectedAsset,id);
      assert.deepEqual(detail.releases[0].assets.slice().sort(),hkAssets.slice().sort());
      assert.equal(detail.releases[0].facts.noticeProduct,"bstocks");
      assert.equal(detail.releases[0].facts.chartQuotes[id],"USDT");
      if (Date.now()<Date.parse(detail.releases[0].facts.effectiveAt)) assert.equal(detail.spotHistory?.points.length??0,0);
    }
    const xtzId=await storedNotice("bithumb_notices","1655941");
    const xtzContext=await browser.newContext({viewport:{width:360,height:800},isMobile:true,hasTouch:true});
    const xtzPage=await xtzContext.newPage();
    const xtzPath="/?event="+xtzId+"&asset=xtz";
    await xtzPage.goto(base+xtzPath);
    const xtzChart=xtzPage.getByRole("region",{name:"사건 가격 차트"});
    await xtzChart.getByText(/^조회 시작 /).waitFor();
    const xtzDetail=await (await fetch(base+"/api/event-feed?asset=xtz&event="+xtzId)).json();
    assert.equal(xtzDetail.releases[0].sourceUrl,"https://feed.bithumb.com/notice/1655941");
    assert.ok(xtzDetail.trace.points.length);
    const baseline=Math.floor(xtzDetail.trace.eventAt/300000)*300000;
    if (!xtzDetail.trace.points.some(point=>point.at===baseline)) {
      await xtzChart.getByText(/발표 직전 마감된 5분봉이 없어/).waitFor();
      assert.equal(await xtzChart.getByText(/20분간 현물 종가 변화/).count(),0);
    }
    const xtzWatch=xtzPage.getByRole("region",{name:"테조스 XTZ 빗썸 관심 종목과 알림"});
    await xtzWatch.getByRole("button",{name:"테조스 XTZ 빗썸 관심 추가"}).click();
    await xtzWatch.getByText("테조스 XTZ 빗썸 · 이 기기의 관심 종목").waitFor();
    const signInToSave=xtzWatch.getByRole("link",{name:"로그인하고 계정에 저장"});
    await signInToSave.click();
    await xtzPage.getByRole("link",{name:"보던 사건으로"}).click();
    await xtzPage.waitForURL(base+xtzPath);
    await xtzPage.reload();
    await xtzWatch.getByText("테조스 XTZ 빗썸 · 이 기기의 관심 종목").waitFor();
    await signInToSave.click();
    await xtzPage.getByRole("link",{name:"개발 계정으로 로그인"}).click();
    await xtzPage.getByLabel("개발 이메일").fill(b.credentials.email);
    await xtzPage.getByLabel("비밀번호").fill(b.credentials.password);
    await xtzPage.getByRole("button",{name:"로그인",exact:true}).click();
    await xtzPage.waitForURL(base+xtzPath);
    const saveToAccount=xtzWatch.getByRole("button",{name:"테조스 XTZ 빗썸 계정에 저장",exact:true});
    await saveToAccount.waitFor();
    await xtzChart.getByRole("img").waitFor();
    await xtzWatch.screenshot({path:output+"/mobile-event-login-import.png"});
    assert.deepEqual((await watch(b.login)).assets,[]);
    await saveToAccount.click();
    const xtzOffer=xtzWatch.getByRole("link",{name:"차트레이더 Pro에서 여러 종목 알림 받기"});
    await xtzOffer.waitFor();
    await xtzWatch.getByRole("button",{name:/중요 알림 받기/}).click();
    await xtzWatch.getByRole("button",{name:/중요 알림 해제/}).waitFor();
    assert.equal((await watch(b.login)).focus,"xtz");
    assert.equal((await watch(a.login)).focus,null);
    assert.deepEqual((await watch(b.login)).assets,["xtz"]);
    assert.deepEqual((await watch(a.login)).assets,[]);
    await xtzPage.reload();
    await xtzOffer.click();
    await xtzPage.waitForURL(url=>url.pathname==="/pro");
    const xtzPricing=new URL(xtzPage.url());
    assert.equal(xtzPricing.pathname,"/pro");
    assert.equal(xtzPricing.searchParams.get("market"),"crypto");
    assert.equal(xtzPricing.searchParams.get("returnTo"),xtzPath);
    await xtzPage.getByRole("heading",{name:"차트레이더 Pro 월간 구독"}).waitFor();
    await xtzPage.getByRole("link",{name:"보던 사건으로",exact:true}).click();
    await xtzChart.getByRole("img").waitFor();
    assert.equal(xtzPage.url(),base+xtzPath);
    await xtzContext.close();
    assert.equal((await fetch(base+"/api/event-watchlist?asset=xtz",{method:"DELETE",headers:headers(b.login)})).status,200);
    console.log("Guest XTZ save, cancelled login, local account login, explicit import, pricing and original chart passed.");

    // Exercise the app's actual callback with a session issued by the loopback GoTrue server.
    // The external identity provider is outside this test. Keep credentials out of test URLs in logs.
    const callbackContext=await browser.newContext({viewport:{width:390,height:844},isMobile:true,hasTouch:true});
    const callback=await callbackContext.newPage();
    const filingPath="/?event=sec-0001045810-26-000075&asset=nvda";
    const callbackPath="/auth/callback?"+new URLSearchParams({returnTo:filingPath});
    await callback.goto(base+callbackPath);
    await callback.getByText("로그인 정보를 확인하지 못했습니다. 다시 로그인해 주세요.").waitFor();
    await callback.getByRole("link",{name:"로그인으로 돌아가기"}).click();
    await callback.waitForURL(url=>url.pathname==="/login");
    assert.equal(new URL(callback.url()).searchParams.get("returnTo"),filingPath);
    await callback.getByRole("link",{name:"보던 사건으로"}).waitFor();
    await callback.evaluate(({path,token})=>{
      sessionStorage.setItem("chartRadar.auth.returnTo","/?asset=btc");
      location.replace(path+"#"+new URLSearchParams({access_token:token,token_type:"bearer",expires_in:"1800"}));
    },{path:callbackPath,token:b.login.access_token});
    await callback.waitForURL(base+filingPath);
    await callback.getByText("2.46 USD/주",{exact:true}).waitFor();
    assert.equal(await callback.evaluate(()=>JSON.parse(localStorage.getItem("chartRadar.supabase.session"))?.userId),b.login.user.id);
    assert.deepEqual((await watch(b.login)).assets,[]);
    await callbackContext.close();
    console.log("Missing-session retry and verified local session callback returned to the selected NVDA filing.");
    const bitcoin=catalog.find(a=>a.id==="btc");
    assert.ok(Date.parse(bitcoin.activity?.checked) && Date.parse(bitcoin.activity?.published),"stored source checks and original publication");
    const sales=await guest.newPage();
    await sales.goto(base+"/pro");
    await sales.getByText("관심 종목의 사건과 알림",{exact:true}).waitFor();
    await sales.getByRole("link",{name:"정보원과 데이터 지원 범위"}).waitFor();
    await sales.getByText(/코인·주식 합산 관심 종목 10개 · 종목별 사건 최대 50건/).first().waitFor();
    assert.ok(await sales.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
    await sales.goto(base+"/faq");
    await sales.getByText("사건 알림과 기존 가격 조건 알림은 어떻게 다른가요?",{exact:true}).waitFor();
    await sales.close();
    await landing.bringToFront();
    const linksByAsset=new Map();
    for(let offset=0;;offset+=500) {
      const resp=await fetch(gateway+"/rest/v1/event_radar_links?select=asset_id,release:event_radar_releases!inner(source_id)&order=asset_id,event_id&limit=500&offset="+offset,
        {headers:{apikey:adminKey,Authorization:"Bearer "+adminKey}});
      assert.equal(resp.status,200);
      const links=await resp.json();
      for(const row of links) {
        if(!linksByAsset.has(row.asset_id)) linksByAsset.set(row.asset_id,new Set());
        linksByAsset.get(row.asset_id).add(row.release.source_id);
      }
      if(links.length<500) break;
    }
    let populated=0,empty=0;
    for(let offset=0;offset<catalog.length;offset+=3) {
      await Promise.all(catalog.slice(offset,offset+3).map(async asset=>{
        const url=base+"/api/event-feed?asset="+asset.id;
        const response=await fetch(url);
        assert.equal(response.status,200,asset.id+" feed");
        const feed=await response.json();
        assert.equal(feed.selectedAsset,asset.id);
        const latest=feed.releases[0];
        if (!latest) {
          assert.notEqual(asset.scope,"stocks",asset.id+" expected issuer filing");
          assert.ok(!asset.sources.some(source=>linksByAsset.get(asset.id)?.has(source)),asset.id+" stored event missing from feed");
          assert.ok(feed.sources.some(source=>asset.sources.includes(source.id)),asset.id+" expected supported source");
          empty++;
          return;
        }
        populated++;
        assert.ok(latest.assets.includes(asset.id),asset.id+" development collection");
        const detail=await (await fetch(url+"&event="+latest.id)).json();
        assert.equal(detail.releases[0].sourceUrl,latest.sourceUrl);
        assert.equal(detail.releases[0].id,latest.id);
      }));
    }
    await landing.getByRole("link",{name:"관심 종목 선택"}).click();
    for(const [id,query] of [["AAPL","애플"],["SOL","솔라나"],["REI","레이"]]) {
      await landing.getByLabel("종목 검색").fill(query);
      await landing.locator('a[href="/?asset='+id.toLowerCase()+'"]').click();
      await landing.getByRole("heading",{name:id+" 소식"}).waitFor();
      const card=landing.locator("article").first();
      const original=await card.locator("a[target='_blank']").getAttribute("href");
      await card.locator("h2 a").click();
      await landing.getByRole("heading",{name:"사건 상세",exact:true}).waitFor();
      const detail=landing.locator("article a[target='_blank']").first();
      await detail.waitFor();
      assert.equal(await detail.getAttribute("href"),original);
      assert.equal(new URL(landing.url()).searchParams.get("asset"),id.toLowerCase());
      if(id==="REI") {
        const chart=landing.getByRole("region",{name:"사건 가격 차트"});
        await chart.getByText("빗썸 REI/KRW 현물 · 5분봉 종가").waitFor();
        await chart.getByRole("img").waitFor();
        assert.match(original,/^https:\/\/feed\.bithumb\.com\/notice\//);
        const payload=await (await fetch(base+"/api/event-feed?asset=rei&event="+new URL(landing.url()).searchParams.get("event"))).json();
        assert.ok(payload.trace.points.length>0 && payload.trace.points.every(p=>[-1,0,1].includes(p.value) && p.volume===undefined));
        await chart.screenshot({path:output+"/bithumb-notice-chart.png"});
      }
      assert.ok(await landing.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
      await tab(landing,"관심 종목").click();
    }
    await tab(landing,"영향 요인").click();
    await landing.getByRole("heading",{name:"가격 영향 요인",exact:true}).waitFor();
    await landing.locator("article h2 a").first().waitFor();
    const calendarPage=await guest.newPage();
    async function viewCalendar(asset) {
      await calendarPage.goto(base+"/?view=factors&asset="+asset);
      await Promise.all([
        calendarPage.waitForResponse(res=>new URL(res.url()).pathname==="/api/event-factors" && new URL(res.url()).searchParams.get("source")==="binance_notices" && res.ok()),
        calendarPage.getByLabel("정보원").selectOption("binance_notices")
      ]);
      await calendarPage.getByText("공식 자료를 확인하고 있습니다.",{exact:true}).waitFor({state:"hidden"});
      await calendarPage.getByRole("button",{name:"최근 확인",pressed:true}).waitFor();
      await Promise.all([
        calendarPage.waitForResponse(res=>{const q=new URL(res.url()).searchParams;return q.get("asset")===asset && q.get("source")==="binance_notices" && q.get("mode")==="upcoming" && res.ok();}),
        calendarPage.getByRole("button",{name:"다가오는 일정"}).click()
      ]);
      await calendarPage.getByRole("button",{name:"다가오는 일정",pressed:true}).waitFor();
    }
    async function openCalendarCard(original) {
      const card=calendarPage.locator("article").filter({has:calendarPage.locator('a[href="'+original+'"]')});
      const href=await card.locator("h2 a").getAttribute("href");
      await card.locator("h2 a").click();
      await calendarPage.getByRole("heading",{name:"사건 상세",exact:true}).waitFor();
      assert.equal(new URL(calendarPage.url()).search,new URL(href,base).search);
      const sourceLink=calendarPage.locator('article a[href="'+original+'"]');
      await sourceLink.waitFor({state:"visible"});
      assert.equal(await sourceLink.count(),1);
      assert.ok(await calendarPage.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
    }
    const binanceOriginal="https://www.binance.com/en/support/announcement/detail/";
    await viewCalendar("binance-ttwob");
    const ttwob=binanceOriginal+"515fd08935bd4b9c92096f0e1a18dc8c";
    if (Date.now()<Date.parse("2026-11-30T12:00:00Z")) {
      await calendarPage.getByRole("link",{name:"TTWOB/USDT 현물 거래지원 공지",exact:true}).waitFor();
      await calendarPage.getByText("가격 영향 판단 보류",{exact:true}).waitFor();
      await calendarPage.getByText(/현물 거래 시작 예정 시각/).waitFor();
      await calendarPage.screenshot({path:output+"/mobile-factor-upcoming-listing.png"});
      await openCalendarCard(ttwob);
      const futureChart=calendarPage.getByRole("region",{name:"사건 이후 현물 가격 추적"});
      await futureChart.waitFor();
      assert.equal(await futureChart.getByText(/예정 시각 이후 체결 확인/).count(),0);
    } else {
      assert.equal(await calendarPage.locator('a[href="'+ttwob+'"]').count(),0);
    }
    await viewCalendar("binance-soxxb");
    await calendarPage.getByRole("button",{name:"최근 확인"}).click();
    const soxxbCard=calendarPage.locator("article").filter({has:calendarPage.getByRole("link",{name:/SOXXB\/USDT/})}).first();
    const soxxbOriginal=await soxxbCard.locator("a[target='_blank']").getAttribute("href");
    await openCalendarCard(soxxbOriginal);
    await calendarPage.getByRole("region",{name:"사건 이후 현물 가격 추적"}).getByText(/SOXXB.*예정 시각 이후 체결 확인/).waitFor();
    await viewCalendar("predict");
    await calendarPage.getByRole("button",{name:"최근 확인"}).click();
    await calendarPage.getByText(/추가 발표 있음/).first().waitFor();
    await openCalendarCard(binanceOriginal+"a259777ee4104befa3daba5c1eadc7b5");
    await calendarPage.getByRole("link",{name:"바이낸스 연기 공지 원문"}).waitFor();
    await viewCalendar("binance-etc");
    await calendarPage.getByRole("button",{name:"최근 확인"}).click();
    await calendarPage.getByText(/정정 이력 있음/).first().waitFor();
    await openCalendarCard(binanceOriginal+"de45689cbd7b4e1fa87055cdf5a85997");
    const previous=calendarPage.locator("details").filter({has:calendarPage.getByText("당시 앱이 연결한 종목 1개",{exact:true})});
    await previous.locator("summary").click();
    await previous.getByText("ATOM/BTC",{exact:true}).waitFor();
    const corrected=calendarPage.locator("details").filter({has:calendarPage.getByText("당시 앱이 연결한 종목 12개",{exact:true})});
    await corrected.locator("summary").click();
    await corrected.getByText("ETC/BTC",{exact:true}).waitFor();
    await corrected.scrollIntoViewIfNeeded();
    await calendarPage.screenshot({path:output+"/mobile-factor-market-correction.png"});
    await calendarPage.close();
    console.log("Mobile Binance schedule, linked postponement, and original vs corrected markets passed.");
    await landing.getByLabel("정보원").selectOption("xrp_escrows");
    const escrow=landing.locator("article").filter({hasText:"XRP 에스크로"}).first();
    await escrow.getByText(/중요도 (보통|높음)/).waitFor();
    await escrow.getByText("가격 영향 판단 보류",{exact:true}).waitFor();
    await escrow.getByText(/실제 매도 여부는 별도 근거가 필요합니다/).waitFor();
    const target=await escrow.locator("h2 a").getAttribute("href");
    const evidence=await escrow.locator("a[target='_blank']").getAttribute("href");
    await escrow.locator("h2 a").click();
    await landing.getByRole("heading",{name:"가능한 영향 · 판단 보류"}).waitFor();
    assert.equal(new URL(landing.url()).searchParams.get("event"),new URL(target,base).searchParams.get("event"));
    assert.equal(await landing.locator("article a[target='_blank']").first().getAttribute("href"),evidence);
    await tab(landing,"영향 요인").click();
    await landing.getByLabel("정보원").selectOption("fed_monetary");
    await landing.locator("article h2 a").first().waitFor();
    assert.match(await landing.locator("article a[target='_blank']").first().getAttribute("href"),/federalreserve\.gov/);
    const macroOriginal=landing.locator("article a[data-radar-source]").first();
    const macroId=await macroOriginal.getAttribute("data-radar-source");
    await macroOriginal.evaluate(link=>link.addEventListener("click",ev=>ev.preventDefault(),{once:true}));
    const [macroAction]=await Promise.all([
      landing.waitForResponse(res=>res.url()===base+"/api/product-events" && res.request().postDataJSON()?.properties?.action==="source"),
      macroOriginal.click()
    ]);
    assert.ok(macroAction.ok());
    const metrics=await fetch(gateway+"/rest/v1/product_events?event_name=eq.radar_activity&properties->>action=eq.source&properties->>reference=eq."+macroId+"&select=properties,traffic_class",
      {headers:{apikey:adminKey,Authorization:"Bearer "+adminKey}});
    assert.ok(metrics.ok);
    assert.ok((await metrics.json()).some(row=>row.properties.instrument==="macro" && row.traffic_class==="internal"));
    await landing.locator("article h2 a").first().click();
    await landing.getByRole("heading",{name:"가능한 영향 · 판단 보류"}).waitFor();
    assert.ok(await landing.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
    await tab(landing,"관심 종목").click();
    await tab(landing,"영향 요인").click();
    await landing.getByLabel("정보원").selectOption("arb_vesting_releases");
    await landing.getByRole("button",{name:"최근 확인",exact:true,pressed:true}).waitFor();
    const payout=landing.locator("article").filter({hasText:"ARB 재단 베스팅 지갑에서 지급"}).first();
    const payoutLink=await payout.locator("h2 a").getAttribute("href");
    const txLink=await payout.getByRole("link",{name:/Arbitrum One.*재단 지급 원문/}).getAttribute("href");
    assert.match(txLink,/^https:\/\/arbiscan\.io\/tx\/0x[a-f0-9]{64}$/);
    await payout.locator("h2 a").click();
    await landing.getByRole("heading",{name:"사건 상세",exact:true}).waitFor();
    assert.equal(new URL(landing.url()).searchParams.get("event"),new URL(payoutLink,base).searchParams.get("event"));
    assert.equal(await landing.getByRole("link",{name:/Arbitrum One.*재단 지급 원문/}).getAttribute("href"),txLink);
    await landing.getByRole("region",{name:"사건 이후 현물 가격 추적"}).locator("svg").getByText("원장 실행",{exact:true}).waitFor();
    await tab(landing,"영향 요인").click();
    await landing.getByLabel("정보원").selectOption("bls_macro");
    const statistics=landing.locator("article").filter({hasText:"공식 통계 확인"}).first();
    await statistics.getByRole("link",{name:"비농업 고용",exact:true}).waitFor();
    assert.equal(await statistics.locator("dl dd").count(),7);
    assert.match(await statistics.getByRole("link",{name:"실업률",exact:true}).getAttribute("href"),/bls\.gov\/timeseries\/LNS14000000$/);
    await tab(landing,"관심 종목").click();
    console.log("Upcoming XRP calendar, monetary policy and seven BLS series verified on mobile.");
    console.log("Catalog verified",catalog.length,"identities,",populated,"with events,",empty,"with empty feeds");
    await landing.getByLabel("종목 검색").fill("BTC");
    await landing.getByRole("button",{name:"BTC 관심 추가",exact:true}).waitFor();

    await landing.getByRole("button",{name:"BTC 관심 추가",exact:true}).click();
    await landing.getByRole("button",{name:"BTC 관심 해제",exact:true}).waitFor();
    await tab(landing,"사건 피드").click();
    await landing.locator('article h2 a').first().waitFor();
    await landing.reload();
    await landing.locator("article h2 a").first().waitFor();
    await tab(landing,"관심 종목").click();
    await landing.getByLabel("종목 검색").fill("BTC");
    await landing.getByRole("button",{name:"BTC 관심 해제",exact:true}).click();
    await landing.getByRole("button",{name:"BTC 관심 추가",exact:true}).waitFor();
    await tab(landing,"사건 피드").click();
    await landing.getByText(/관심 종목을 추가하면/).waitFor();
    await searchFeed(landing,"btc",{authenticated:false,expanded:false});
    await guest.close();
    const recovery = await loggedInPage(b.login, 360);
    const authUserUrl = gateway + "/auth/v1/user";
    await recovery.page.route(authUserUrl, route => route.fulfill({status:402,contentType:"application/json",body:'{"message":"exceed_db_size_quota"}'}));
    await recovery.page.goto(base+"/pro");
    const reconnect = recovery.page.getByRole("button",{name:"계정 연결 다시 확인"});
    await reconnect.waitFor();
    assert.equal(await recovery.page.evaluate(()=>JSON.parse(localStorage.getItem("chartRadar.supabase.session"))?.userId), b.login.user.id);
    await recovery.page.unroute(authUserUrl);
    const [healthy] = await Promise.all([
      recovery.page.waitForResponse(res=>res.url()===authUserUrl && res.ok()),
      reconnect.click()
    ]);
    assert.equal(healthy.status(),200);
    await reconnect.waitFor({state:"detached"});
    const selectedDetail="/?event="+xtzId+"&asset=xtz";
    await recovery.page.goto(base+selectedDetail);
    const follow=recovery.page.getByRole("region",{name:"테조스 XTZ 빗썸 관심 종목과 알림"});
    await follow.getByRole("button",{name:"테조스 XTZ 빗썸 관심 추가"}).click();
    const offer=follow.getByRole("link",{name:"차트레이더 Pro에서 여러 종목 알림 받기"});
    await offer.waitFor();
    await follow.screenshot({path:output+"/mobile-event-subscription.png"});
    assert.deepEqual((await watch(b.login)).assets,["xtz"]);
    assert.deepEqual((await watch(a.login)).assets,[]);
    await Promise.all([recovery.page.waitForURL(url=>url.pathname==="/pro"),offer.click()]);
    assert.equal(new URL(recovery.page.url()).searchParams.get("returnTo"),selectedDetail);
    assert.equal(new URL(recovery.page.url()).searchParams.get("market"),"crypto");
    await recovery.page.getByRole("heading",{name:"차트레이더 Pro 월간 구독"}).waitFor();
    const cryptoInstall=recovery.page.locator('a[href^="https://play.google.com/store/apps/details"]').first();
    const cryptoCampaign=new URLSearchParams(new URL(await cryptoInstall.getAttribute("href")).searchParams.get("referrer"));
    assert.equal(cryptoCampaign.get("market"),"crypto");
    assert.equal(cryptoCampaign.get("returnTo"),selectedDetail);
    await recovery.page.getByRole("link",{name:"보던 사건으로",exact:true}).click();
    await offer.waitFor();
    assert.equal(new URL(recovery.page.url()).search,selectedDetail.slice(1));
    assert.equal(await fetch(base+"/api/event-watchlist?asset=xtz",{method:"DELETE",headers:headers(b.login)}).then(v=>v.status),200);
    await recovery.ctx.close();
    console.log("Mobile subscription page retained the test session across HTTP 402 and recovered on retry.");
    const first = await loggedInPage(a.login, 360);
    await first.page.getByLabel("종목 검색").fill("ETH");
    await first.page.getByRole("button",{name:"ETH 관심 추가",exact:true}).waitFor();
    await first.page.getByLabel("종목 검색").fill("NOT-SUPPORTED");
    await first.page.getByText("지원 목록에 없는 종목입니다.").waitFor();
    await first.page.getByLabel("종목 검색").fill("BTC");
    await first.page.evaluate(()=>localStorage.setItem("chartRadar.guest.eventWatchlist.v1",JSON.stringify(["btc"])));
    await first.page.reload();
    await first.page.getByRole("button",{name:/BTC 계정에 추가/}).waitFor();
    assert.deepEqual((await watch(a.login)).assets,[]);
    await first.page.getByRole("button",{name:/BTC 계정에 추가/}).click();
    await first.page.getByLabel("종목 검색").fill("BTC");
    await first.page.getByRole("button",{name:"BTC 관심 해제",exact:true}).waitFor();
    await first.page.getByLabel("종목 검색").fill("NVDA");
    await first.page.getByRole("button",{name:"NVDA 관심 추가",exact:true}).click();
    await first.page.getByRole("button",{name:"NVDA 관심 해제",exact:true}).waitFor();
    assert.deepEqual((await watch(a.login)).assets,["btc","nvda"]);
    assert.deepEqual((await watch(b.login)).assets,[]);
    await searchFeed(first.page,"btc",{authenticated:true,expanded:false});
    await tab(first.page,"사건 피드").click();
    const filingCard=first.page.locator("article").filter({has:first.page.locator("h2 a").filter({hasText:/NVIDIA|엔비디아/})}).first();
    await filingCard.getByText("영향 판단 보류",{exact:true}).waitFor();
    await filingCard.locator("h2 a").click();
    await first.page.getByRole("heading",{name:"사건 상세",exact:true}).waitFor();
    await first.page.getByRole("link",{name:"SEC 공시 원문"}).waitFor();
    await first.page.getByText(/공시 접수 .*최초 감지/).waitFor();
    await first.page.goto(base+"/?event=sec-0001045810-26-000075&asset=nvda");
    await first.page.getByText("희석 주당순이익",{exact:true}).waitFor();
    await first.page.getByText("2.46 USD/주",{exact:true}).waitFor();
    assert.equal(await first.page.getByRole("region",{name:"사건 가격 차트"}).count(),0);
    await tab(first.page,"관심 종목").click();
    await first.page.getByLabel("종목 검색").fill("NVDA");
    await first.page.getByRole("button",{name:"NVDA 관심 해제",exact:true}).click();
    await first.page.getByRole("button",{name:"NVDA 관심 추가",exact:true}).waitFor();
    await tab(first.page,"사건 피드").click();
    const release = first.page.locator('article h2 a').first();
    await release.waitFor();
    assert.deepEqual((await watch(a.login)).assets, ["btc"]);
    await first.page.reload();
    await release.waitFor();
    await first.ctx.close();
    const second = await loggedInPage(b.login, 390);
    await second.page.getByRole("button",{name:"BTC 관심 추가",exact:true}).waitFor();
    await tab(second.page,"사건 피드").click();
    await second.page.getByText(/관심 종목을 추가하면/).waitFor();
    await second.ctx.close();
    const resumed = await loggedInPage(again, 390);
    await resumed.page.getByRole("button",{name:"BTC 관심 해제",exact:true}).waitFor();
    await tab(resumed.page,"사건 피드").click();
    const list = resumed.page.getByRole("region",{name:"관심 종목 사건"});
    await resumed.page.locator('article h2 a').first().waitFor();
    await list.screenshot({path:output + "/feed.png"});
    const selected=list.locator("article h2 a").first();
    const displayedId=new URL(await selected.getAttribute("href"),base).searchParams.get("event");
    const displayed=(await (await fetch(base+"/api/event-feed?event="+displayedId,{headers:headers(again)})).json()).releases[0];
    await selected.click();
    await resumed.page.getByRole("heading",{name:"함께 볼 시장 데이터"}).waitFor();
    await resumed.page.getByText(/RUNE\/BTC · 스왑 거래량/).waitFor();
    const original = resumed.page.locator("article a").first();
    assert.equal(await original.getAttribute("href"),displayed.sourceUrl);
    await resumed.page.getByText(/원문 게시 .*최초 감지/).waitFor();
    await resumed.page.getByText(/영향 (판단 보류|긍정|혼재|부정)|분석 중|분석 지연|해석 미확보/).first().waitFor();
    await list.screenshot({path:output + "/detail.png"});
    assert.ok(await resumed.page.evaluate(()=>document.documentElement.scrollWidth <= innerWidth));
    await tab(resumed.page,"관심 종목").click();
    await resumed.page.getByLabel("종목 검색").fill("BTC");
    await resumed.page.getByRole("button",{name:"BTC 관심 해제",exact:true}).click();
    await resumed.page.getByRole("button",{name:"BTC 관심 추가",exact:true}).waitFor();
    await tab(resumed.page,"사건 피드").click();
    await resumed.page.getByText(/관심 종목을 추가하면/).waitFor();
    assert.deepEqual((await watch(again)).assets, []);
    console.log("Mobile 360/390px search, add, reload, second owner, fresh login, sourced market detail and removal passed");
    // Subscriptions below exist only for this invocation's disposable loopback accounts.
    const serviceKey=process.env.EVENT_RADAR_DEV_SERVICE_KEY;
    assert.ok(serviceKey);
    const service={apikey:serviceKey,Authorization:"Bearer "+serviceKey,"Content-Type":"application/json"};
    async function grantLocalSubscription(login,plan,market) {
      const subscription={user_id:login.user.id,provider:"manual",plan,market_scope:market,status:"active",current_period_end:new Date(Date.now()+3600000).toISOString()};
      const response=await fetch(gateway+"/rest/v1/subscriptions",{method:"POST",headers:service,body:JSON.stringify(subscription)});
      assert.ok(response.ok,"local Pro fixture HTTP "+response.status);
    }
    await grantLocalSubscription(again,"crypto_monthly","crypto");
    await watch(again,"PUT");
    await resumed.page.reload();
    await searchFeed(resumed.page,"eth",{authenticated:false,expanded:false});
    const searchIds=await searchFeed(resumed.page,"btc",{authenticated:true,expanded:true});
    const btcFollow=resumed.page.getByRole("region",{name:"BTC 관심 종목과 알림"});
    await btcFollow.getByText("BTC 알림 설정",{exact:true}).click();
    await btcFollow.getByRole("checkbox",{name:"정식 릴리스",exact:true}).waitFor();
    assert.equal(await btcFollow.getByRole("link",{name:/Pro/}).count(),0);
    await tab(resumed.page,"사건 피드").click();
    const homeCards=resumed.page.locator("article h2 a");
    await homeCards.nth(searchIds.length-1).waitFor({state:"attached"});
    assert.deepEqual(await homeCards.evaluateAll(links=>links.map(link=>new URL(link.href).searchParams.get("event")).sort()),searchIds);
    console.log("BTC guest and Basic 3, unsaved ETH preview 3, saved BTC Pro search and home match",searchIds.length);
    await tab(resumed.page,"관심 종목").click();
    await resumed.page.getByLabel("종목 검색").fill("NVDA");
    await resumed.page.getByRole("button",{name:"NVDA 관심 추가",exact:true}).click();
    await resumed.page.getByRole("button",{name:"NVDA 관심 해제",exact:true}).waitFor();
    await searchFeed(resumed.page,"nvda",{authenticated:true,expanded:true});
    await resumed.page.getByText("NVDA 알림 설정",{exact:true}).click();
    await resumed.page.getByRole("checkbox",{name:"분기·연간 공시",exact:true}).waitFor();
    await resumed.page.goto(base+"/pro?market=stocks&returnTo="+encodeURIComponent("/?event=sec-0001045810-26-000075&asset=nvda"));
    assert.equal(await resumed.page.getByRole("button",{name:"현재 권한으로 이용 중"}).isDisabled(),true);
    await resumed.page.getByRole("link",{name:"보던 사건으로",exact:true}).click();
    await resumed.page.getByText("희석 주당순이익",{exact:true}).waitFor();
    assert.equal((await fetch(base+"/api/event-watchlist?asset=nvda",{method:"DELETE",headers:headers(again)})).status,200);
    await resumed.page.route("**/api/event-watchlist",route=>route.fulfill({status:503}));
    await resumed.page.goto(base+"/?asset=btc");
    await resumed.page.getByText("관심 종목을 불러오지 못했습니다. 새로고침해 주세요.").waitFor();
    assert.equal(await resumed.page.getByText("사건을 불러오는 중입니다.").count(),0);
    assert.equal(await resumed.page.locator("article h2 a").count(),0);
    await resumed.page.unroute("**/api/event-watchlist");
    await tab(resumed.page,"알림함").click();
    await resumed.page.getByText("BTC 알림 설정",{exact:true}).click();
    await resumed.page.getByLabel("정식 릴리스",{exact:true}).check();
    await resumed.page.getByLabel("정정·공식 버전 태그 변경",{exact:true}).check();
    await resumed.page.getByRole("button",{name:"설정 저장"}).click();
    await resumed.page.getByText("알림 설정을 저장했습니다.").waitFor();
    const tokenRes=await fetch(base+"/api/push-tokens",{method:"POST",headers:{...headers(again),"Content-Type":"application/json"},body:JSON.stringify({token:"local-qa-fictional-"+randomUUID(),platform:"android",markets:["crypto"]})});
    assert.ok(tokenRes.ok,"local token registration HTTP "+tokenRes.status);
    const registration=await tokenRes.json();
    const device=registration.id;
    assert.match(registration.radarBinding,/^[0-9a-f]{64}$/);
    for (const table of ["event_radar_alert_settings","push_tokens"]) {
      const path=gateway+"/rest/v1/"+table+"?select=user_id&user_id=eq."+a.login.user.id;
      assert.equal((await (await fetch(path,{headers:{apikey:key,...headers(again)}})).json()).length,1);
      assert.deepEqual(await (await fetch(path,{headers:{apikey:key,...headers(b.login)}})).json(),[]);
    }
    const feed=await (await fetch(base+"/api/event-feed?asset=btc",{headers:headers(again)})).json();
    const both=feed.releases.find(r=>r.assets.includes("btc") && r.assets.includes("eth"));
    assert.ok(both,"Expected a stored official event linked to BTC and ETH");
    {
      const unrelated=await fetch(base+"/api/event-feed?asset=doge&event="+both.id,{headers:headers(again)});
      if (!both.assets.includes("doge")) assert.equal(unrelated.status,404);
      await resumed.page.goto(base+"/crypto/news?feed=events&event="+both.id+"&asset=eth");
      await resumed.page.getByRole("heading",{name:/THORChain ETH/}).waitFor();
      await resumed.page.getByRole("link",{name:"BTC 시장 데이터"}).click();
      await resumed.page.getByRole("heading",{name:/THORChain BTC/}).waitFor();
      const path=new URL(resumed.page.url());
      assert.equal(path.searchParams.get("event"),both.id);
      assert.equal(path.searchParams.get("asset"),"btc");
      const detail=await (await fetch(base+"/api/event-feed?asset=btc&event="+both.id,{headers:headers(again)})).json();
      assert.equal(detail.selectedAsset,"btc");
      assert.deepEqual(detail.releases.map(r=>[r.id,r.source]),[[both.id,both.source]]);
      console.log("Shared official event retains its identity across ETH and BTC instrument panels",both.source,both.id);
    }
    const historical=feed.releases.find(r=>r.source==="bitcoin_core" && r.history.length && Date.parse(r.publishedAt)<Date.now()-3600000);
    const event=historical?.id;
    assert.ok(historical?.history.length);
    const rpc=async(name,body)=>{
      const res=await fetch(gateway+"/rest/v1/rpc/"+name,{method:"POST",headers:service,body:JSON.stringify(body)});
      assert.ok(res.ok,"RPC "+name+" HTTP "+res.status);return res.json();
    };
    const ids={p_owner:a.login.user.id,p_token:device,p_replay_event:null};
    assert.ok(Date.parse(historical.publishedAt)<Date.now()-3600000,"past release expected for historical replay");
    assert.equal(await rpc("claim_event_radar_notice",ids),null);
    assert.equal(await rpc("deliver_event_radar_inbox",{p_sources:["bitcoin_core"],p_owner:a.login.user.id,p_replay:event}),1);
    assert.equal(await rpc("deliver_event_radar_inbox",{p_sources:["bitcoin_core"],p_owner:a.login.user.id,p_replay:event}),0);
    const inbox=async session=>(await (await fetch(base+"/api/event-alert-inbox",{headers:headers(session)})).json()).items;
    const delivered=await inbox(again);
    assert.equal(delivered.length,1); assert.equal(delivered[0].eventId,event);
    assert.equal(delivered[0].readAt,null);
    assert.deepEqual(await inbox(b.login),[]);
    assert.equal((await fetch(base+"/api/event-alert-inbox?id="+delivered[0].id,{method:"POST",headers:headers(b.login)})).status,404);
    await resumed.page.reload();
    await tab(resumed.page,"알림함").click();
    await resumed.page.getByText(/내 사건 알림함/).click();
    const pausedReads=[];
    const observeReads=req=>{
      if (!req.url().endsWith("/api/product-events") || req.method()!=="POST") return;
      const payload=req.postDataJSON();
      if (payload?.eventName==="radar_activity" && payload.properties?.reference===event) pausedReads.push(payload.properties.action);
    };
    resumed.page.on("request",observeReads);
    await resumed.page.evaluate(()=>document.dispatchEvent(new Event("pause")));
    await resumed.page.getByRole("button",{name:/개발 재생/}).click();
    await resumed.page.getByRole("heading",{name:"사건 상세"}).waitFor();
    const replayedOriginal=resumed.page.getByRole("link",{name:"Bitcoin Core 원문",exact:true});
    await replayedOriginal.waitFor();
    const chart=resumed.page.getByRole("region",{name:"사건 가격 차트"});
    await chart.getByRole("img").waitFor();
    const trace=(await (await fetch(base+"/api/event-feed?event="+event,{headers:headers(again)})).json()).trace;
    assert.equal(trace.precise,true);
    assert.ok(trace.points.length>=2 && trace.start<=Date.parse(historical.publishedAt) && trace.end>=Date.parse(historical.publishedAt));
    assert.equal(trace.eventAt,Date.parse(historical.publishedAt));
    const basicTrace=(await (await fetch(base+"/api/event-feed?event="+event)).json()).trace;
    assert.equal(basicTrace.precise,false);
    assert.ok(basicTrace.points.every(p=>[-1,0,1].includes(p.value)));
    await resumed.page.bringToFront();
    await chart.locator("svg[data-radar-chart]").scrollIntoViewIfNeeded();
    assert.deepEqual(pausedReads,[],"WebView paused, even though document remained visible");
    resumed.page.off("request",observeReads);
    await resumed.page.evaluate(()=>document.dispatchEvent(new Event("resume")));
    await chart.screenshot({path:output+"/event-price-chart.png"});
    await replayedOriginal.evaluate(link=>link.addEventListener("click",e=>e.preventDefault(),{once:true}));
    await replayedOriginal.click();
    const reads=gateway+"/rest/v1/product_events?select=traffic_class,properties&event_name=eq.radar_activity&user_id=eq."+a.login.user.id;
    let complete=false;
    for (let attempt=0;attempt<35 && !complete;attempt++) {
      const stored=await fetch(reads,{headers:service});
      assert.equal(stored.status,200);
      const rows=await stored.json();
      assert.ok(rows.every(row=>row.traffic_class==="internal"));
      const has=action=>rows.some(row=>row.properties.action===action && row.properties.instrument==="btc" &&
        (action==="save" || row.properties.reference===event));
      complete=rows.some(row=>row.properties.action==="visit") && ["save","detail","chart","source"].every(has);
      if (!complete) await new Promise(resolve=>setTimeout(resolve,200));
    }
    assert.ok(complete,"saved asset, event-open, original-link and visible chart actually stored as internal activity");
    console.log("Mobile pricing, explicit guest import, coverage dates and stored internal activity passed");
    await chart.getByRole("button",{name:"최초 감지"}).click();
    await chart.getByRole("button",{name:"최초 감지",pressed:true}).waitFor();
    await chart.getByRole("button",{name:"최근 관측"}).click();
    await chart.getByRole("button",{name:"최근 관측",pressed:true}).waitFor();
    assert.equal(await replayedOriginal.getAttribute("href"),historical.sourceUrl);
    await resumed.page.getByText(/RUNE\/BTC · 스왑 거래량/).waitFor();
    assert.equal(new URL(resumed.page.url()).searchParams.get("event"),event);
    await resumed.page.getByRole("region",{name:"관심 종목 사건"}).screenshot({path:output+"/inbox-event.png"});
    console.log("Historical event confirmed in browser",historical.tag,historical.id,historical.publishedAt,historical.firstSeenAt);
    assert.ok((await inbox(again))[0].readAt);
    console.log("Historical official release delivered once to the test account inbox, opened on mobile, isolated from account B");
    // Development browser responses only. No synthetic market values are written to the database.
    const timed=await loggedInPage(again,360);
    try {
      const page=timed.page;
      await page.clock.install();
      const sourceFeed=await (await fetch(base+"/api/event-feed?event="+event+"&asset=btc",{headers:headers(again)})).json();
      let phase="initial", reads=0;
      const initial=Date.now();
      await page.route("**/api/event-feed?event=*",async route=>{
        reads++;
        const response=structuredClone(sourceFeed);
        const stamp=new Date(await page.evaluate(()=>Date.now())).toISOString();
        const end=new Date(phase==="initial"?initial-14.5*60000:Date.parse(stamp)).toISOString();
        response.window=phase==="missing"?null:{start:new Date(Date.parse(end)-300000).toISOString(),end,fetchedAt:stamp,runePerAsset:phase==="outage"?"3":"2",nativeVolumeRune:"0",changePercent:null};
        response.sources=response.sources.map(s=>({...s,ok:phase!=="outage" || s.id!=="midgard_btc",lastSuccess:stamp}));
        await route.fulfill({json:response});
      });
      await page.goto(base+"/crypto/news?feed=events&event="+event+"&asset=btc");
      const pool=page.getByText(/Midgard \/ Liquify/);
      await pool.filter({hasText:"닫힌 구간"}).waitFor();
      await page.getByText("직전 연속 5분 구간 미확보").waitFor();
      const initialReads=reads;
      await page.clock.fastForward(60000);
      await pool.filter({hasText:"갱신 지연"}).waitFor();
      assert.equal(reads,initialReads,"age label advances without another database request");
      phase="outage";
      await Promise.all([page.waitForResponse(r=>r.url().includes("/api/event-feed?event=")),page.clock.fastForward(300000)]);
      await pool.filter({hasText:"갱신 지연"}).waitFor();
      await page.getByText(/풀 가격 3 RUNE\/BTC/).waitFor();
      const outageReads=reads;
      phase="recovered";
      await page.evaluate(()=>Object.defineProperty(document,"visibilityState",{configurable:true,value:"hidden"}));
      await page.clock.fastForward(300000);
      assert.equal(reads,outageReads,"a background page does not poll");
      await page.evaluate(()=>{
        delete document.visibilityState;
        document.dispatchEvent(new Event("visibilitychange"));
      });
      await pool.filter({hasText:"닫힌 구간"}).waitFor();
      await page.getByText(/스왑 거래량 0 RUNE/).waitFor();
      phase="missing";
      await page.clock.fastForward(300000);
      await page.getByText("시장 수치 미확보",{exact:true}).waitFor();
      assert.equal(await page.getByText(/스왑 거래량 0 RUNE/).count(),0);
      console.log("Mobile market status: stale open screen, source outage, recovery, zero vs unavailable and missing comparison passed");
    } finally {await timed.ctx.close();}
    const attempted=[];
    let noticeReceipt;
    const replay={env:{EVENT_RADAR_MODE:"local",EVENT_RADAR_TEST_PUSH:"enabled",EVENT_RADAR_TEST_USER_ID:a.login.user.id,
      EVENT_RADAR_TEST_TOKEN_ID:device,EVENT_RADAR_TEST_FIREBASE_PROJECT_ID:"qa-local",EVENT_RADAR_TEST_FIREBASE_ACCOUNT_JSON:JSON.stringify({project_id:"qa-local",client_email:"fixture@example.test",private_key:"fixture"})},
      replayEvent:event,send:async (message)=>{
        noticeReceipt={id:message.data.noticeId,receipt:message.data.receipt};
        assert.equal(message.dataOnly,true);
        assert.equal(message.data.binding,registration.radarBinding);
        assert.equal(message.data.asset,"btc");
        attempted.push({event:message.data.eventId,title:message.title});
        throw new Error("isolated provider double; no network"); }};
    assert.equal(await sendTestNotice(rpc,replay),"unknown");
    assert.equal(await sendTestNotice(rpc,replay),"no_eligible_event");
    assert.equal(attempted.length,1); assert.equal(attempted[0].event,event); assert.ok(attempted[0].title.startsWith("[개발 재생]"));
    const observedAt=new Date().toISOString();
    const ack=session=>fetch(base+"/api/event-alert-receipt",{method:"POST",headers:{...headers(session),"Content-Type":"application/json"},
      body:JSON.stringify({...noticeReceipt,kind:"opened",observedAt})});
    assert.equal((await ack(b.login)).status,404);
    assert.equal((await ack(again)).status,204);
    assert.equal((await ack(again)).status,204);
    const ledger=await (await fetch(gateway+"/rest/v1/event_radar_notices?select=opened_at,client_opened_at,received_at,provider_accepted_at&id=eq."+noticeReceipt.id,{headers:service})).json();
    assert.equal(Date.parse(ledger[0].client_opened_at),Date.parse(observedAt));
    assert.ok(ledger[0].opened_at);assert.equal(ledger[0].received_at,null);assert.equal(ledger[0].provider_accepted_at,null);
    console.log("Synthetic tap in disposable account: client vs server acknowledgement clocks and foreign-account denial verified");
    console.log("Local Pro preferences and A/B settings/token isolation passed. Historical release replay reached provider double once; actual FCM calls: 0");
    await grantLocalSubscription(b.login,"stocks_monthly","stocks");
    await watch(b.login,"PUT");
    const globalPro=await loggedInPage(b.login,390);
    await globalPro.page.getByLabel("종목 검색").fill("NVDA");
    await globalPro.page.getByRole("button",{name:"NVDA 관심 추가",exact:true}).click();
    await globalPro.page.getByRole("button",{name:"NVDA 관심 해제",exact:true}).waitFor();
    const stockIds=await searchFeed(globalPro.page,"nvda",{authenticated:true,expanded:true});
    const stockSettings=globalPro.page.getByRole("region",{name:"NVDA 관심 종목과 알림"});
    await stockSettings.getByText("NVDA 알림 설정",{exact:true}).click();
    await stockSettings.getByRole("checkbox",{name:"분기·연간 공시",exact:true}).waitFor();
    assert.equal(await stockSettings.getByRole("link",{name:/Pro/}).count(),0);
    await searchFeed(globalPro.page,"btc",{authenticated:true,expanded:true});
    console.log("Global Pro saved NVDA search",stockIds.length,"filings, and expanded BTC history");
    await globalPro.ctx.close();
  } finally { await browser.close(); }
}
} finally {
// The two test accounts are unique to this invocation, on the loopback-only Auth service.
if (process.env.EVENT_RADAR_DEV_SERVICE_KEY) {
  const admin=process.env.EVENT_RADAR_DEV_SERVICE_KEY;
  for (const who of fixtures) {
    const res=await fetch(gateway+"/auth/v1/admin/users/"+who.login.user.id,{method:"DELETE",headers:{apikey:admin,Authorization:"Bearer "+admin}});
    assert.ok(res.ok,"local QA account cleanup HTTP "+res.status);
  }
}
}
