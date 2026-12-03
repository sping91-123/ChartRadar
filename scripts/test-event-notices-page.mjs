import assert from "node:assert/strict";
import { mkdir } from "node:fs/promises";
import { createRequire } from "node:module";

const base = new URL(process.env.EVENT_RADAR_TEST_APP_URL || process.env.NEXT_PUBLIC_SITE_URL);
assert.ok(["127.0.0.1", "localhost"].includes(base.hostname) && process.env.EVENT_RADAR_MODE === "local");
const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_MODULE || "playwright");
const browser = await chromium.launch({ channel: process.env.PLAYWRIGHT_CHANNEL });
const output = "output/playwright/event-radar";
await mkdir(output, { recursive: true });
try {
  const read = await browser.newContext({ javaScriptEnabled: false, viewport: { width: 360, height: 800 } });
  const page = await read.newPage();
  await page.goto(new URL("/notices", base).href);
  await page.getByRole("heading", { name: "거래소 공지", exact: true }).waitFor();
  assert.equal(new URL(await page.locator('link[rel="canonical"]').getAttribute("href")).pathname, "/notices");
  const sitemap = await (await page.request.get(new URL("/sitemap.xml", base).href)).text();
  assert.match(sitemap, /<loc>[^<]+\/notices<\/loc>/);
  const invalid = await page.request.get(new URL("/notices?type=unsupported", base).href);
  assert.equal(invalid.status(), 404);
  const checked = {};
  let example;
  for (const [type, label] of [["", "전체"], ["listing", "상장·마켓 추가"], ["ending", "거래지원 종료"], ["warning", "거래유의"]]) {
    await page.getByRole("navigation", { name: "거래소 공지 유형" }).getByRole("link", { name: label, exact: true }).click();
    assert.equal(await page.getByRole("link", { name: label, exact: true }).getAttribute("aria-current"), "page");
    const q = new URLSearchParams({ mode: "recent" });
    if (type) q.set("notice", type);
    const expected = [];
    for (const source of ["upbit_notices", "binance_notices", "bithumb_notices"]) {
      q.set("source", source);
      const response = await page.request.get(new URL("/api/event-factors?" + q, base).href);
      assert.equal(response.status(), 200);
      const { items } = await response.json();
      assert.ok(items.length <= 3, "guest limit per exchange");
      expected.push(...items);
    }
    const articles = await page.locator("article").evaluateAll(cards => cards.map(card => {
      const url = new URL(card.querySelector("h2 a").href);
      return { id: url.searchParams.get("event"), asset: url.searchParams.get("asset"), original: card.querySelector("a[data-radar-source]").href };
    }));
    for (const item of expected) {
      assert.deepEqual(articles.find(r => r.id === item.id), { id: item.id, asset: item.assets[0], original: item.sourceUrl });
    }
    assert.equal(articles.length, expected.length);
    assert.equal(new Set(articles.map(r => r.id)).size, articles.length);
    checked[label] = articles.length;
    if (type === "ending") {
      await page.screenshot({ path: output + "/public-exchange-endings.png" });
      for (const item of articles) {
        const q = new URLSearchParams({ asset: item.asset, event: item.id });
        const response = await page.request.get(new URL("/api/event-feed?" + q, base).href);
        assert.equal(response.status(), 200);
        const detail = await response.json();
        if (detail.trace?.points?.length && detail.releases[0]?.sourceUrl === item.original) {
          example = item;
          break;
        }
      }
    }
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  }
  await read.close();
  assert.ok(example, "requires a stored official ending notice with measured chart data");
  const guest = await browser.newContext({ viewport: { width: 360, height: 800 }, isMobile: true, hasTouch: true });
  const mobile = await guest.newPage();
  await mobile.goto(base.href);
  await mobile.getByRole("link", { name: "최근 거래소 공지" }).click();
  await mobile.getByRole("link", { name: "거래지원 종료", exact: true }).click();
  const href = "/?event=" + example.id + "&asset=" + example.asset;
  await mobile.locator('article h2 a[href="' + href + '"]').click();
  await mobile.getByRole("heading", { name: "사건 상세", exact: true }).waitFor();
  const detailUrl = new URL(mobile.url());
  assert.equal(detailUrl.searchParams.get("event"), example.id);
  assert.equal(detailUrl.searchParams.get("asset"), example.asset);
  await mobile.locator('article a[data-radar-source][href="' + example.original + '"]').first().waitFor();
  await mobile.getByRole("region", { name: "사건 가격 차트" }).getByRole("img").waitFor();
  await mobile.goBack();
  await mobile.locator('article h2 a[href="' + href + '"]').waitFor();
  assert.equal(new URL(mobile.url()).searchParams.get("type"), "ending");
  await mobile.locator('article h2 a[href="' + href + '"]').click();
  await mobile.getByRole("button", { name: /관심 추가$/ }).click();
  await mobile.getByRole("link", { name: "로그인하고 계정에 저장" }).click();
  await mobile.waitForURL(url => url.pathname === "/login");
  assert.equal(new URL(mobile.url()).searchParams.get("returnTo"), href);
  await mobile.getByRole("link", { name: "보던 사건으로" }).click();
  await mobile.getByRole("region", { name: "사건 가격 차트" }).getByRole("img").waitFor();
  assert.equal(new URL(mobile.url()).searchParams.get("event"), example.id);
  console.log("PASS anonymous HTML, guest limits, originals, mobile chart, filters and login return path", checked, example);
} finally {
  await browser.close();
}
