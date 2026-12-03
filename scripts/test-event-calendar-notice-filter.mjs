import assert from "node:assert/strict";
import {createRequire} from "node:module";
const {chromium}=createRequire(import.meta.url)(process.env.PLAYWRIGHT_MODULE || "playwright");
const browser=await chromium.launch();
try {
  const page=await browser.newPage({viewport:{width:390,height:844}});
  await page.goto("http://127.0.0.1:56435/?view=factors");
  const filter=page.getByLabel("거래소 공지 유형");
  for (const [value,statuses] of [["ending",["spot_pair_removal","delisting_notice"]],["listing",["krw_listing","spot_listing"]],
    ["pause",["wallet_pause_notice","deposit_pause_notice","withdrawal_pause_notice"]],
    ["resume",["wallet_resumption_notice","deposit_resumption_notice","withdrawal_resumption_notice"]],
    ["warning",["warning","warning_extended","warning_lifted"]]]) {
    const [response]=await Promise.all([
      page.waitForResponse(r=>new URL(r.url()).searchParams.get("notice")===value && r.ok()),
      filter.selectOption(value)
    ]);
    const {items}=await response.json();
    assert.ok(items.length);
    assert.ok(items.every(r=>statuses.includes(r.facts.status)));
    const counts=new Map();
    for (const item of items) counts.set(item.source,(counts.get(item.source)??0)+1);
    assert.ok([...counts.values()].every(n=>n<=3));
    await page.locator('article h2 a[href*="'+items[0].id+'"]').waitFor();
    console.log(value,Object.fromEntries(counts));
  }
  const source=page.getByLabel("정보원");
  const supply=(mode)=>page.waitForResponse(r=>{
    const q=new URL(r.url()).searchParams;
    return q.get("group")==="supply" && q.get("mode")===mode && r.ok();
  });
  const [recent]=await Promise.all([supply("recent"),source.selectOption("supply")]);
  const [future]=await Promise.all([supply("upcoming"),page.getByRole("button",{name:"다가오는 일정"}).click()]);
  for (const response of [recent,future]) {
    const {items}=await response.json();
    assert.ok(new Set(items.map(item=>item.source)).size>=2);
    assert.ok(items.every(item=>["foundation_unlock","op_supply","vesting_release","vesting","escrow","circulation","stake","cliff"].includes(item.facts.factor)));
    console.log("Supply",new URL(response.url()).searchParams.get("mode"),items.length);
  }
  assert.equal(await filter.count(),0);
  const [binance]=await Promise.all([
    page.waitForResponse(r=>{
      const q=new URL(r.url()).searchParams;
      return q.get("source")==="binance_notices" && q.get("mode")==="recent" && r.ok();
    }),
    source.selectOption("binance_notices")
  ]);
  assert.equal(await page.getByRole("button",{name:"최근 확인"}).getAttribute("aria-pressed"),"true");
  assert.ok((await binance.json()).items.every(item=>item.source==="binance_notices"));
  await page.goto("http://127.0.0.1:56435/?view=factors&asset=binance-vana");
  await page.getByRole("button",{name:"최근 확인"}).click();
  const vana=page.locator("article").filter({hasText:"VANA 외 1종목"});
  const link=vana.locator("h2 a");
  const target=new URL(await link.getAttribute("href"),page.url());
  assert.equal(target.searchParams.get("asset"),"binance-vana");
  await link.click();
  await page.getByRole("heading",{name:"사건 상세",exact:true}).waitFor();
  assert.equal(new URL(page.url()).searchParams.get("event"),target.searchParams.get("event"));
  await page.getByRole("region",{name:"사건 가격 차트"}).getByText(/바이낸스 VANA\//).waitFor();
} finally {await browser.close();}
