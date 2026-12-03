import assert from "node:assert/strict";
import { eventRadarSourceIds } from "../src/lib/eventRadar.ts";
import { collectArbReleases } from "./event-arb-releases.mjs";
import { wallet, token } from "./event-radar-arb-vesting.mjs";

const published={EVENT_RADAR_MODE:"published",EVENT_RADAR_PUBLIC_SOURCES:"arb_vesting_releases"};
assert.deepEqual(eventRadarSourceIds(published),[]);
assert.deepEqual(eventRadarSourceIds({...published,EVENT_RADAR_ARBITRUM_RPC_URL:"https://node.example.test"}),["arb_vesting_releases"]);
const now=Date.UTC(2026,10,1), height=30000, hex=n=>"0x"+n.toString(16);
const word=a=>"0x"+a.slice(2).padStart(64,"0"), hash=v=>"0x"+v.repeat(64);
const tx=hash("a"), dest="0x"+"c".repeat(40);
const releaseTopic="0xc0e523490dd523c33b1878c9eb14ff46991e3f5b2cd33710918618f2a39cba1b";
const transferTopic="0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef";
const data=word(hex(1000000000000000001n));
const released={transactionHash:tx,blockHash:hash("b"),blockNumber:hex(height),transactionIndex:"0x0",logIndex:"0xb",
  data,removed:false,address:wallet,topics:[releaseTopic,word(token)]};
const transferred={...released,logIndex:"0xc",address:token,topics:[transferTopic,word(wallet),word(dest)]};
function provider(overrides={}) {
  let lastRead=0;
  return async (_url,options)=>{
    const {method,params}=JSON.parse(options.body);
    let result;
    if (method==="eth_chainId") result=overrides.chain??"0xa4b1";
    else if (method==="eth_getBlockByNumber") {
      const n=params[0]==="finalized"?(overrides.head??height):Number(BigInt(params[0]));
      const h=overrides.reorg && params[0]===hex(height) && ++lastRead===1?hash("d"):n===height?hash("b"):hash("e");
      result={number:hex(n),hash:h,timestamp:hex(now/1000-(overrides.lag??60)-((overrides.head??height)-n)),transactions:overrides.txs??[tx]};
    } else if (method==="eth_getLogs") {
      const filter=params[0];
      assert.ok(filter.fromBlock && filter.toBlock);
      if (overrides.failHistory && Number(BigInt(filter.toBlock))<height) return Response.json({error:{code:-1}});
      const coversHeight=Number(BigInt(filter.fromBlock))<=height && Number(BigInt(filter.toBlock))>=height;
      result=filter.address===wallet?(overrides.releases??(coversHeight?[released]:[])):(overrides.transfers??(coversHeight?[transferred]:[]));
    } else assert.fail(method);
    return Response.json({jsonrpc:"2.0",id:1,result});
  };
}
const fetchState=(state,changes,historical)=>collectArbReleases(state,now,provider(changes),historical);
const state={etag:"arb-v1:"+(height-1)+":"+hash("e")};
const first=await fetchState({},{}), event=first.items[0];
assert.equal(event.live,false);
assert.equal(event.facts.amount,"1.000000000000000001");
assert.equal(event.facts.destination,dest);
assert.equal(event.externalId,tx+":11");
assert.equal(event.facts.transferIndex,12);
assert.equal(event.published,new Date(now-60000).toISOString());
assert.equal((await fetchState(state,{})).items[0].live,true);
assert.equal((await fetchState({}, {},height)).items[0].live,false);
assert.deepEqual((await fetchState({etag:first.etag},{})).items,[]);
for(const change of [{chain:"0x1"},{lag:7201},{lag:-2},{txs:[hash("1")]},{reorg:true},{releases:[{...released,removed:true}]},
  {releases:[{...released,topics:[releaseTopic,word(dest)]}]},{transfers:[]},{transfers:[transferred,transferred]},
  {transfers:[{...transferred,data:word("0x01")}]},{transfers:[{...transferred,logIndex:"0xa"}]},
  {transfers:[{...transferred,topics:[transferTopic,word(dest),word(wallet)]}]},{transfers:[{...transferred,transactionHash:hash("0")}]}]) {
  await assert.rejects(fetchState(state,change));
}
await assert.rejects(fetchState({etag:"arb-v1:"+(height-1)+":"+hash("f")},{}),/checkpoint_changed/);
await assert.rejects(fetchState(state,{},height+1),/invalid_historical_block/);
assert.equal(first.page,height-20001);
const backfill=await fetchState({etag:"arb-v1:259999:"+hash("e"),page:210000},{head:260000});
assert.equal(backfill.items[0].live,false);
assert.equal(backfill.items[0].externalId,tx+":11");
assert.equal(backfill.page,10000);
const priority=await fetchState({...state,page:height-100},{failHistory:true});
assert.equal(priority.gap,undefined);
assert.equal(priority.items[0].live,true);
const unavailable=await fetchState({...state,page:height-100},{failHistory:true,releases:[]});
assert.equal(unavailable.gap,true);
assert.equal(unavailable.page,undefined);
assert.equal(unavailable.items.length,0);
assert.equal(unavailable.etag,first.etag);
const behind=await fetchState({etag:"arb-v1:1000:"+hash("e"),page:900},{head:260000});
assert.equal(behind.gap,true);
assert.ok(behind.etag.startsWith("arb-v1:101000:"));
assert.equal(behind.items[0].live,false);
console.log("ARB finalized transfers, chain/asset identity, exact wei, checkpoint integrity, historical silence and duplicate evidence passed");
