import assert from "node:assert/strict";
import { createRequire } from "node:module";

// Exercise the production paywall with an isolated Android billing bridge.
// No store, real user, payment provider or production backend is contacted.
const app = new URL(process.env.EVENT_RADAR_TEST_APP_URL);
const gateway = new URL(process.env.NEXT_PUBLIC_SUPABASE_URL);
for (const endpoint of [app, gateway]) {
  assert.equal(endpoint.hostname, "127.0.0.1");
  assert.equal(endpoint.protocol, "http:");
}
assert.equal(process.env.EVENT_RADAR_MODE, "local");
const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_MODULE || "playwright");
const browser = await chromium.launch({channel: process.env.PLAYWRIGHT_CHANNEL || "chrome", headless: true});
try {
  const page = await browser.newPage({viewport:{width:360,height:800}, isMobile:true, hasTouch:true});
  const account = "30000000-0000-4000-8000-000000000001";
  await page.route("**/*", route => {
    const url = new URL(route.request().url());
    if (url.origin === gateway.origin) {
      const body = url.pathname === "/auth/v1/user" ? {id:account} : [];
      return route.fulfill({json:body});
    }
    if (url.origin !== app.origin) return route.abort();
    if (url.pathname === "/api/billing/app-store/sync") return route.fulfill({json:{active:false,status:"not_active"}});
    if (url.pathname.startsWith("/api/")) return route.fulfill({json:{}});
    return route.continue();
  });
  await page.addInitScript(({account,origin}) => {
    if (location.origin !== origin) return;
    localStorage.setItem("chartRadar.supabase.session", JSON.stringify({
      accessToken:"local-browser-test", userId:account, expiresAt:Math.floor(Date.now()/1000)+3600, tokenType:"bearer"
    }));
    window.androidBridge = {};
    window.billingTest = {mode:"weekly-trial", price:"€19.99", chosen:[], offerings:0};
    const names = ["configure","logIn","getProducts","getOfferings","purchaseSubscriptionOption"];
    window.Capacitor = {
      PluginHeaders:[{name:"Purchases",methods:names.map(name=>({name,rtype:"promise"}))}],
      async nativePromise(plugin, method, args) {
        if (plugin !== "Purchases") throw Error("Unexpected plugin");
        const state = window.billingTest;
        if (method === "configure" || method === "logIn") return {};
        if (method === "getOfferings") { state.offerings++; return {all:{},current:null}; }
        if (method === "purchaseSubscriptionOption") {
          state.chosen.push(args.subscriptionOption.id);
          state.purchasedProduct=args.subscriptionOption.productId;
          throw {code:1};
        }
        const id = args.productIdentifiers[0], store = id + ":monthly";
        const foreign = id === "chart_radar_global_monthly" ? "chart_radar_crypto_monthly" : "chart_radar_global_monthly";
        const base = {id:"monthly",isBasePlan:true,productId:id,storeProductId:store,freePhase:null,
          fullPricePhase:{price:{formatted:state.price}}};
        const trial = { ...base, id:"monthly:new-subscriber", isBasePlan:false,
          freePhase:{price:{amountMicros:0}, billingPeriod:{iso8601:state.mode==="daily-trial"?"P14D":"P2W"},billingCycleCount:1}};
        const wrong = {...trial,productId:foreign,storeProductId:foreign+":monthly"};
        const options = state.mode==="missing" ? [wrong] : state.mode==="base" ? [wrong,base] : [wrong,base,trial];
        return {products:[{identifier:store,priceString:"€99.99",subscriptionOptions:options,defaultOption:wrong}]};
      }
    };
  }, {account,origin:app.origin});
  await page.goto(new URL("/pro?market=crypto",app).href);
  await page.locator("article h3").first().waitFor();
  if (await page.getByRole("heading",{name:"차트레이더 Pro 월간 구독"}).count()) {
    const card=page.locator("article").filter({has:page.getByRole("heading",{name:"차트레이더 Pro 월간 구독"})});
    await card.getByText("€19.99",{exact:true}).waitFor();
    const buy=card.getByRole("button",{name:"차트레이더 Pro 구독하기"});
    assert.equal(await page.locator("article").count(),1);
    assert.equal(await page.getByRole("button",{name:/체험 시작/}).count(),0);
    await page.evaluate(()=>{window.billingTest.price="€21.99";});
    await buy.click();
    await card.getByText("€21.99",{exact:true}).waitFor();
    assert.deepEqual(await page.evaluate(()=>window.billingTest.chosen),[]);
    await buy.click();
    await page.waitForFunction(()=>window.billingTest.chosen.length===1);
    assert.equal(await page.evaluate(()=>window.billingTest.purchasedProduct),"chart_radar_global_monthly");
    await page.evaluate(()=>{window.billingTest.mode="missing";});
    await buy.click();
    await page.getByText(/Google Play 상품 정보를 불러오지 못했습니다/).first().waitFor();
    assert.equal(await page.evaluate(()=>window.billingTest.chosen.length),1);
    console.log("PASS unified event Pro: one product, localized price change reconfirmed, exact SKU, foreign option rejected.");
  } else {
  const card = page.locator("article").filter({has:page.getByRole("heading",{name:"Coin Pro 월간 구독",exact:true})});
  const trial = card.getByRole("button",{name:"14일 무료 체험 시작"});
  await trial.waitFor();
  await card.getByText(/14일 무료, 이후 월 €19\.99 자동 갱신/).waitFor();
  assert.equal(await page.evaluate(()=>window.billingTest.offerings),0);
  await page.evaluate(()=>{window.billingTest.mode="base";});
  await trial.click();
  const buy = card.getByRole("button",{name:"Coin Pro 월간 시작"});
  await buy.waitFor();
  await card.getByText("14일 무료 체험 가능 여부와 갱신일은 Google Play 결제 화면에서 확인됩니다.").waitFor();
  assert.deepEqual(await page.evaluate(()=>window.billingTest.chosen),[]);
  await page.evaluate(()=>{window.billingTest.price="€21.99";});
  await buy.click();
  await card.getByText("€21.99",{exact:true}).waitFor();
  assert.deepEqual(await page.evaluate(()=>window.billingTest.chosen),[]);
  await buy.click();
  await page.waitForFunction(()=>window.billingTest.chosen.length===1);
  await page.evaluate(()=>{window.billingTest.mode="daily-trial";});
  await buy.click();
  await trial.waitFor();
  assert.deepEqual(await page.evaluate(()=>window.billingTest.chosen),["monthly"]);
  await trial.click();
  await page.waitForFunction(()=>window.billingTest.chosen.length===2);
  assert.deepEqual(await page.evaluate(()=>window.billingTest.chosen),["monthly","monthly:new-subscriber"]);
  await page.evaluate(()=>{window.billingTest.mode="missing";});
  await trial.click();
  await page.getByText(/Google Play 상품 정보를 불러오지 못했습니다/).first().waitFor();
  assert.equal(await page.evaluate(()=>window.billingTest.chosen.length),2);
  assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
  console.log("PASS mobile paywall: exact Play product, localized recurring price, two weeks and 14 days, trial lost, price changed, foreign SKU rejected, no real purchases.");
  }
} finally {
  await browser.close();
}
