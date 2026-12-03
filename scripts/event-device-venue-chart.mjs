import assert from "node:assert/strict";
import { eventAssetSymbol } from "../src/lib/eventRadar.ts";

export async function inspectOpenVenueChart(page,data,release,asset) {
  await page.getByRole("heading",{name:"사건 상세",exact:true}).waitFor();
  const route=new URL(page.url());
  assert.equal(route.searchParams.get("asset"),asset);
  assert.equal(route.searchParams.get("event"),release.id);
  assert.equal(data.selectedAsset,asset);
  assert.ok(await page.locator("article a").evaluateAll((links,url)=>links.some(a=>a.href===url),release.sourceUrl));
  const symbol=eventAssetSymbol(asset);
  const venue={bithumb_notices:"빗썸",upbit_notices:"업비트",binance_notices:"바이낸스"}[release.source];
  const quote=release.source==="bithumb_notices"?"KRW":release.facts.chartQuotes?.[asset]??"미확보";
  let chart=page.getByRole("region",{name:"사건 가격 차트"});
  let candles=data.trace?.points.length??0;
  let interval=null;
  if (data.marketIdentityPending) {
    assert.equal(candles,0);
    chart=page.getByText("거래소 종목 정보 확인 중 · 가격 차트 보류",{exact:true});
    await chart.waitFor();
  } else {
    await chart.getByText(venue+" "+symbol+"/"+quote+" 현물 · 5분봉 종가",{exact:true}).waitFor();
    assert.equal(await chart.locator("svg circle").count(),candles);
    if (candles) {
      await chart.locator("svg[data-radar-chart]").getByText("발표",{exact:true}).waitFor();
      interval="5m";
    } else {
      await chart.getByText(/미확보|아직|지연|불러오지 못/).first().waitFor();
      const history=data.spotHistory;
      if (history?.market.asset===asset && history.market.venue+"_notices"===release.source && history.market.quote===quote) {
        const hourly=page.getByRole("region",{name:"사건 이후 현물 가격 추적"});
        const hours=await hourly.getByRole("button",{name:"7일",exact:true}).getAttribute("aria-pressed")==="true"?168:24;
        const hour=3600000, end=(Math.floor(history.anchor/hour)+hours)*hour;
        const count=history.points.filter(p=>p.at<=end).length;
        if (count) {
          const graph=hourly.getByRole("img",{name:symbol+"/"+quote+" 시간봉 종가와 사건 시각",exact:true});
          assert.equal(await graph.locator("circle").count(),count);
          await graph.getByText("발표",{exact:true}).waitFor();
          chart=hourly;
          candles=count;
          interval="1h";
        }
      }
    }
  }
  await chart.scrollIntoViewIfNeeded();
  return {candles,interval};
}
