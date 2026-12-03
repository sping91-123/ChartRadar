import { captureDevelopmentScreen } from "./event-device-screenshot.mjs";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdir } from "node:fs/promises";
import { createRequire } from "node:module";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";

const base = "http://127.0.0.1:56435";
const appId = "com.staronlabs.chartradar.eventdev";
const component = appId + "/com.staronlabs.chartradar.MainActivity";
const adb = join(process.env.ANDROID_HOME ?? join(process.env.LOCALAPPDATA, "Android", "Sdk"), "platform-tools", "adb.exe");
const device = (...args) => execFileSync(adb, args, { encoding: "utf8", timeout: 12000, windowsHide: true }).trim();
const chromium = createRequire(import.meta.url)(process.env.PLAYWRIGHT_MODULE || "playwright").chromium;
assert.equal(device("devices").split(/\r?\n/).filter(line => /\sdevice$/.test(line)).length, 1);

device("shell", "input", "keyevent", "KEYCODE_WAKEUP");
device("shell", "am", "start", "-n", component);
let appPid;
for (let i = 0; i < 30; i++) {
  appPid = device("shell", "pidof " + appId + " || true");
  if (/^\d+$/.test(appPid) && device("shell", "cat", "/proc/net/unix").includes("@webview_devtools_remote_" + appPid)) break;
  await delay(250);
}
assert.match(appPid, /^\d+$/);
const port = device("forward", "tcp:0", "localabstract:webview_devtools_remote_" + appPid);
assert.match(port, /^\d+$/);
const output = "output/playwright/event-radar";
let web, phone, app, original;
try {
  await mkdir(output, { recursive: true });
  web = await chromium.launch();
  const guest = await web.newPage();
  phone = await chromium.connectOverCDP("http://127.0.0.1:" + port);
  app = phone.contexts().flatMap(ctx => ctx.pages()).find(page => new URL(page.url()).origin === base);
  assert.ok(app, "Open the development WebView on its loopback origin");
  app.setDefaultTimeout(20000);
  app.setDefaultNavigationTimeout(20000);
  original = app.url();
  const cases = [
    { market: "crypto", asset: "xtz", event: "88a9ce98-5ec4-4cd0-bc07-fbca44d979f5",
      evidence: "빗썸 XTZ/KRW 현물 · 5분봉 종가" },
    { market: "stocks", asset: "nvda", event: "sec-0001045810-26-000075",
      evidence: "희석 주당순이익" }
  ];
  for (const { market, asset, event, evidence } of cases) {
    const target = "/?event=" + event + "&asset=" + asset;
    await guest.goto(base + "/pro?" + new URLSearchParams({ market, returnTo: target }));
    const listing = guest.locator('a[href^="https://play.google.com/store/apps/details"]').first();
    const storeURL = new URL(await listing.getAttribute("href"));
    assert.equal(storeURL.searchParams.get("id"), "com.staronlabs.chartradar");
    const campaign = new URLSearchParams(storeURL.searchParams.get("referrer"));
    assert.equal(campaign.get("campaign"), "event-radar");
    assert.equal(campaign.get("market"), market);
    assert.equal(campaign.get("returnTo"), target);

    // Use the app's Android VIEW handler. Google Play installation is a separate release test.
    const appLink = "https://chartradar.kr/pro?" + campaign.toString();
    assert.ok(!appLink.includes("'"));
    device("shell", "input", "keyevent", "KEYCODE_WAKEUP");
    device("shell", "am", "start", "-W", "-n", component, "-a", "android.intent.action.VIEW", "-d", "'" + appLink + "'");
    await app.waitForURL(url => url.origin === base && url.pathname === "/pro" &&
      url.searchParams.get("market") === market && url.searchParams.get("returnTo") === target);
    await app.getByRole("heading", { name: "차트레이더 Pro 월간 구독", exact: true }).waitFor();
    assert.equal(await app.getByRole("article").count(), 1);
    const back = app.getByRole("link", { name: "보던 사건으로", exact: true });
    assert.equal(await back.getAttribute("href"), target);
    await app.waitForFunction(() => document.visibilityState === "visible");
    if (market === "stocks") device("shell", "input", "keyevent", "KEYCODE_BACK");
    else await back.click();
    await app.waitForURL(base + target);
    await app.getByText(evidence, { exact: true }).waitFor();
    if (asset === "xtz") await app.getByRole("region", { name: "사건 가격 차트" }).getByRole("img").waitFor();
    await captureDevelopmentScreen(output + "/android-store-return-" + asset + ".png");
    console.log(market, asset, "web store link, Android VIEW, original event and market data passed");
  }
} finally {
  if (original && app) await app.goto(original).catch(() => {});
  try { await phone?.close(); } finally {
    try { await web?.close(); } finally { device("forward", "--remove", "tcp:" + port); }
  }
}
