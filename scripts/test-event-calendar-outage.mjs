import assert from "node:assert/strict";
import { createRequire } from "node:module";

const {chromium}=createRequire(import.meta.url)(process.env.PLAYWRIGHT_MODULE || "playwright");
const browser=await chromium.launch({headless:true});
const page=await browser.newPage({viewport:{width:390,height:844}});
const base="http://127.0.0.1:56435";
try {
  await page.goto(base+"/?view=factors&asset=binance-ttwob");
  await page.getByRole("button",{name:"최근 확인",exact:true}).click();
  const card=page.locator("article h2 a").first();
  const href=await card.getAttribute("href");
  assert.ok(href);
  let status=503;
  await page.route("**/api/event-factors?**",route=>route.fulfill({status,body:"{}"}));
  const resume=()=>page.evaluate(()=>{
    document.dispatchEvent(new Event("pause"));
    document.dispatchEvent(new Event("resume"));
  });
  await resume();
  await page.getByText(/갱신 지연 · 마지막으로/).waitFor();
  assert.equal(await card.getAttribute("href"),href);
  status=403;
  await resume();
  await page.getByText(/자료를 불러오지 못했습니다/).waitFor();
  assert.equal(await card.count(),0);
  await page.unroute("**/api/event-factors?**");
  await page.getByRole("button",{name:"다시 확인"}).click();
  assert.equal(await card.getAttribute("href"),href);
  await Promise.all([
    page.waitForURL(new URL(href,base).href),
    page.waitForResponse(r=>new URL(r.url()).pathname==="/api/event-feed" && r.ok()),
    card.click()
  ]);
  const original=page.locator('article a[href*="binance.com"]').first();
  const officialUrl=await original.getAttribute("href");
  status=503;
  await page.route("**/api/event-feed?**",route=>route.fulfill({status,body:"{}"}));
  await resume();
  await page.getByText(/마지막으로 확인한 사건입니다/).waitFor();
  assert.equal(await original.getAttribute("href"),officialUrl);
  status=403;
  await resume();
  await page.getByText(/일부 사건을 불러오지 못했습니다/).waitFor();
  assert.equal(await original.count(),0);
  await page.unroute("**/api/event-feed?**");
  await resume();
  assert.equal(await original.getAttribute("href"),officialUrl);
  console.log("Detail preserved its official source on 503, cleared on 403 and recovered.");
  console.log("Historical notice retained on 503, removed on 403, recovered from local API.");
} finally {
  await browser.close();
}
