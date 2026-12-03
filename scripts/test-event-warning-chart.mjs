import assert from "node:assert/strict";
import {createRequire} from "node:module";

const base="http://127.0.0.1:56435";
const first="987abcb7-325f-4aff-8f2e-02918c6147ec", next="355d08cf-d798-4445-9799-add9ce3b8913";
const browser=await createRequire(import.meta.url)(process.env.PLAYWRIGHT_MODULE || "playwright").chromium.launch();
try {
  const page=await browser.newPage({viewport:{width:390,height:844}});
  await page.route("**/api/event-feed?event="+first+"*",async route=>{
    const response=await route.fetch(),feed=await response.json();
    const follow=feed.releases[0].warningFollowups.find(item=>item.id===next);
    assert.ok(follow && feed.spotHistory);
    // Simulate an announcement 48 hours after the original without writing to the DB.
    follow.published=new Date(feed.spotHistory.anchor+48*3600000).toISOString();
    feed.spotHistory.related=[{id:next,title:"동일 사건",source:"upbit_notices",time_basis:"published",at_time:follow.published}];
    if (!feed.spotHistory.points.length) feed.spotHistory.points=[{at:feed.spotHistory.anchor,value:1,volume:1,observed:follow.published}];
    await route.fulfill({json:feed});
  });
  await page.goto(base+"/?event="+first+"&asset=upbit-init");
  const chart=page.getByRole("region",{name:"사건 이후 현물 가격 추적"});
  await chart.getByText("차트 구간 밖의 후속 발표 · 1건").waitFor();
  await chart.getByRole("button",{name:"7일"}).click();
  const marker=chart.locator('svg a[href*="'+next+'"]');
  await marker.waitFor();
  assert.equal(await marker.count(),1);
  assert.equal(await chart.getByText(/차트 구간 밖의 후속 발표/).count(),0);
  await marker.click();
  await page.waitForURL(base+"/?event="+next+"&asset=upbit-init");
  await page.getByRole("link",{name:"이 공지가 인용한 거래유의 지정 원문"}).waitFor();
  console.log("Simulated 48-hour follow-up moved from list to one chart marker; tap opened the actual matching event.");
} finally {await browser.close();}
