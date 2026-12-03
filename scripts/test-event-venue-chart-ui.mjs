// Read one historical notice from the development app. Faults are simulated in the browser only.
import assert from "node:assert/strict";
import { mkdir } from "node:fs/promises";
import { createRequire } from "node:module";
import { inspectOpenVenueChart } from "./event-device-venue-chart.mjs";

const origin = new URL(process.env.EVENT_RADAR_TEST_APP_URL || "http://127.0.0.1:56435");
assert.ok(origin.protocol === "http:" && ["localhost","127.0.0.1"].includes(origin.hostname));
const event = "16d90b90-39fe-4085-82fb-ce8d20ac63d8";
const asset = "stable";
const target = "/?event=" + event + "&asset=" + asset;
const original = "https://feed.bithumb.com/notice/1655851";
const output = "output/playwright/event-radar";
const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_MODULE || "playwright");
const browser = await chromium.launch();
try {
  await mkdir(output,{recursive:true});
  for (const width of [360,390]) {
    const context = await browser.newContext({baseURL:origin.origin,viewport:{width,height:800},locale:"ko-KR"});
    const data = await context.request.get("/api/event-feed?event=" + event + "&asset=" + asset);
    assert.equal(data.status(),200);
    const feed = await data.json();
    assert.equal(feed.selectedAsset,asset);
    assert.equal(feed.releases[0].id,event);
    assert.equal(feed.releases[0].sourceUrl,original);
    assert.ok(feed.trace.venueCollection.complete && !feed.trace.venueCollection.delayed);
    assert.ok(feed.trace.points.length > 0 && !feed.trace.precise);
    const page = await context.newPage();
    const actions = [];
    await page.route("**/api/product-events",route=>{
      const payload=route.request().postDataJSON();
      if (payload.properties?.reference === event) actions.push(payload.properties.action);
      return route.fulfill({status:200,json:{ok:true}});
    });
    await page.goto(target);
    const chart = page.getByRole("region",{name:"사건 가격 차트"});
    const source = page.getByRole("link",{name:"빗썸 공식 공지 원문",exact:true});
    await chart.getByText(/발표 전후 구간 조회 완료/).waitFor();
    assert.equal(await source.getAttribute("href"),original);
    assert.equal(await chart.locator("svg circle").count(),feed.trace.points.length);
    assert.equal(await chart.getByText("발표",{exact:true}).count(),1);
    assert.deepEqual(await inspectOpenVenueChart(page,feed,feed.releases[0],asset),{candles:feed.trace.points.length,interval:"5m"});
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
    if (width===390) await chart.screenshot({path:output+"/venue-chart-observed.png"});

    let state = "empty";
    await page.route("**/api/event-feed?event=*",route=>{
      const testFeed = structuredClone(feed);
      // Isolate the five-minute chart from other independently measured series.
      if (state!=="hourly") testFeed.spotHistory=null;
      if (state === "failed") {
        testFeed.trace=null;
        testFeed.traceFailed=true;
      } else if (state === "empty" || state === "hourly") {
        testFeed.trace.points=[];
        delete testFeed.trace.comparison;
      } else if (state === "delayed") {
        testFeed.trace.venueCollection={...feed.trace.venueCollection,complete:false,delayed:true};
      }
      return route.fulfill({json:testFeed});
    });
    await page.reload();
    await chart.getByText("이 구간의 가격은 미확보입니다.",{exact:true}).waitFor();
    actions.length=0;
    await chart.scrollIntoViewIfNeeded();
    assert.equal(await chart.locator("svg[data-radar-chart]").count(),0);
    assert.equal(await chart.getByText(/20분간.*변화/).count(),0);
    async function refresh(nextState) {
      state=nextState;
      await page.evaluate(()=>{
        document.dispatchEvent(new Event("pause"));
        document.dispatchEvent(new Event("resume"));
      });
    }
    await refresh("failed");
    await chart.getByText("가격 이력을 불러오지 못했습니다.").waitFor();
    assert.equal(await source.getAttribute("href"),original);
    assert.equal(actions.filter(a=>a==="chart").length,0);
    const chartSeen=page.waitForRequest(req=>req.url().endsWith("/api/product-events") &&
      req.method()==="POST" && req.postDataJSON().properties?.action==="chart");
    await refresh("delayed");
    await chart.getByText(/시세 갱신 지연/).waitFor();
    assert.equal(await chart.locator("svg circle").count(),feed.trace.points.length);
    await chart.locator("svg").scrollIntoViewIfNeeded();
    await chartSeen;
    await refresh("recovered");
    await chart.getByText(/발표 전후 구간 조회 완료/).waitFor();
    assert.equal(await chart.getByText(/시세 갱신 지연/).count(),0);
    assert.equal(actions.filter(a=>a==="chart").length,1);
    assert.equal(new URL(page.url()).searchParams.get("event"),event);
    await refresh("hourly");
    await chart.getByText("이 구간의 가격은 미확보입니다.",{exact:true}).waitFor();
    const hourly=await inspectOpenVenueChart(page,{...feed,trace:{...feed.trace,points:[]}},feed.releases[0],asset);
    assert.ok(hourly.interval==="1h" && hourly.candles>0);
    await context.close();
    console.log(width+"px: historical STABLE notice, "+feed.trace.points.length+" five-minute bars, "+hourly.candles+" hourly bars, simulated empty/failure/delay/recovery, one chart view.");
  }
} finally {
  await browser.close();
}
