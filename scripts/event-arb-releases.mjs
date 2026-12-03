import { factor, readRpc, units } from "./event-radar-factors.mjs";
import { wallet, token } from "./event-radar-arb-vesting.mjs";

const releaseTopic = "0xc0e523490dd523c33b1878c9eb14ff46991e3f5b2cd33710918618f2a39cba1b";
const transferTopic = "0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef";
const hash = /^0x[0-9a-f]{64}$/;
const word = address => "0x" + address.slice(2).padStart(64,"0");
const hex = n => "0x" + n.toString(16);
const iso = ms => new Date(ms).toISOString();
const fault = code => Object.assign(Error(code),{code});
function integer(value) {
  if (!/^0x(?:0|[1-9a-f][0-9a-f]*)$/.test(value)) throw fault("invalid_arb_quantity");
  const n = Number(BigInt(value));
  if (!Number.isSafeInteger(n)) throw fault("unsafe_arb_quantity");
  return n;
}

async function readRange({rpc,block,head,now},start,end,live=false,onlyHeight=null) {
  const last = end===head.height ? head : await block(hex(end));
  const items = [];
  if (start<=end) {
    const logs = async (address,topics) => {
      const rows = await rpc("eth_getLogs",[{address,topics,fromBlock:hex(start),toBlock:hex(end)}]);
      if (!Array.isArray(rows) || rows.length>1000) throw fault("invalid_arb_log_range");
      for (const log of rows) {
        const height=integer(log.blockNumber);
        if (height<start || height>end || log.removed!==false || log.address!==address || !hash.test(log.blockHash) ||
            !hash.test(log.transactionHash) || !hash.test(log.data) || !Array.isArray(log.topics) ||
            !topics.every((topic,i)=>log.topics[i]===topic)) throw fault("invalid_arb_log");
      }
      return rows;
    };
    const releases = (await logs(wallet,[releaseTopic,word(token)])).filter(l=>onlyHeight===null || integer(l.blockNumber)===onlyHeight);
    if (releases.length) {
      const transfers = await logs(token,[transferTopic,word(wallet)]);
      const blocks = new Map([[end,last]]);
      const matched = new Set();
      for (const release of releases) {
        const height=integer(release.blockNumber), index=integer(release.logIndex), tx=release.transactionHash;
        if (!blocks.has(height)) blocks.set(height,await block(release.blockNumber));
        const b=blocks.get(height);
        if (release.topics.length!==2 || b.hash!==release.blockHash || b.txs[integer(release.transactionIndex)]!==tx || b.stamp>head.stamp) throw fault("unverified_arb_release");
        // This pinned contract emits ERC20Released immediately before the ARB Transfer.
        const pairs=transfers.filter(t=>t.blockHash===b.hash && t.blockNumber===release.blockNumber && t.transactionHash===tx &&
          t.transactionIndex===release.transactionIndex && integer(t.logIndex)===index+1 && t.data===release.data);
        if (pairs.length!==1 || matched.has(tx+":"+index)) throw fault("unmatched_arb_transfer");
        const transfer=pairs[0], dest=transfer.topics[2];
        if (transfer.topics.length!==3 || !/^0x0{24}[a-f0-9]{40}$/.test(dest) || BigInt(dest)===0n || dest===word(wallet)) throw fault("invalid_arb_destination");
        matched.add(tx+":"+index);
        const raw=BigInt(release.data);
        if (!raw) continue;
        const item=factor("arb",tx+":"+index,"ARB","https://arbiscan.io/tx/"+tx,iso(b.stamp),{
          factor:"vesting_release",status:"executed",amount:units(raw.toString(),18),height:String(height),blockHash:b.hash,
          chainId:42161,owner:wallet,destination:"0x"+dest.slice(-40),tokenContract:token,tx,releaseIndex:index,transferIndex:index+1
        });
        item.live=live && b.stamp>=now-3600000;
        items.push(item);
      }
    }
  }
  if ((await block(hex(end))).hash!==last.hash) throw fault("arb_range_changed");
  return {items,last};
}

export async function collectArbReleases(state, now=Date.now(), fetcher=fetch, historicalBlock=null) {
  const endpoint = process.env.EVENT_RADAR_ARBITRUM_RPC_URL || "https://arb1.arbitrum.io/rpc";
  const rpc = (method,params) => readRpc(endpoint,method,params,fetcher);
  if (await rpc("eth_chainId",[]) !== "0xa4b1") throw fault("wrong_arb_chain");
  const block = async tag => {
    const b = await rpc("eth_getBlockByNumber",[tag,false]);
    if (!hash.test(b.hash) || !Array.isArray(b.transactions) || (tag!=="finalized" && b.number!==tag)) throw fault("invalid_arb_block");
    return {height:integer(b.number),hash:b.hash,stamp:integer(b.timestamp)*1000,txs:b.transactions};
  };
  const head = await block("finalized");
  if (head.stamp>now || head.stamp<now-7200000) throw fault("stale_arb_finality");
  const cursor = state.etag?.match(/^arb-v1:([1-9][0-9]{0,14}):(0x[a-f0-9]{64})$/);
  if (state.etag && !cursor) throw fault("invalid_arb_checkpoint");
  if (cursor && (Number(cursor[1])>head.height || (await block(hex(Number(cursor[1])))).hash!==cursor[2])) throw fault("arb_checkpoint_changed");
  if (historicalBlock!==null && (!Number.isSafeInteger(historicalBlock) || historicalBlock<2 || historicalBlock>head.height)) throw fault("invalid_historical_block");
  const start = historicalBlock!==null ? historicalBlock-1 : cursor ? Number(cursor[1])+1 : Math.max(0,head.height-20000);
  const end = historicalBlock ?? Math.min(head.height,start+99999);
  const context={rpc,block,head,now};
  const {items,last}=await readRange(context,start,end,historicalBlock===null && !!cursor,historicalBlock);
  const result={items,etag:"arb-v1:"+end+":"+last.hash,coveredUntil:iso(last.stamp)};
  if (historicalBlock!==null) return result;
  const priorHeight=cursor?Number(cursor[1]):0;
  // cursor_page is this source's next historical block, 2 is uninitialized and 1 is complete.
  const historyEnd=state.page>2?state.page:priorHeight;
  if (!cursor) return {...result,page:Math.max(1,start-1)};
  if (end<head.height) return {...result,gap:true,gapFrom:iso(last.stamp),gapUntil:iso(head.stamp),retryAt:iso(now+60000)};
  // Deliver a newly verified payout before spending a request on older history.
  if (items.some(item=>item.live) || state.page==null || state.page===1) return result;
  if (!Number.isSafeInteger(historyEnd) || historyEnd>priorHeight || historyEnd<1) throw fault("invalid_arb_history_cursor");
  const historyStart=Math.max(0,historyEnd-199999);
  const floor=now-90*86400000;
  let gapUntil=last.stamp;
  try {
    const high=await block(hex(historyEnd));
    gapUntil=high.stamp;
    if (high.stamp<floor) return {...result,page:1};
    const low=await block(hex(historyStart));
    if (low.stamp>high.stamp || high.stamp>head.stamp) throw fault("invalid_arb_history_range");
    const older=await readRange(context,historyStart,historyEnd);
    if (older.last.hash!==high.hash) throw fault("arb_range_changed");
    // A node without historical receipts may still serve canonical range logs.
    // Only committed and paired transfers enter the feed. Backfill is always silent.
    result.items.push(...older.items.filter(item=>Date.parse(item.published)>=floor));
    return {...result,page:low.stamp<=floor?1:Math.max(1,historyStart-1)};
  } catch (error) {
    if (error?.code==="http_429" || error?.code==="http_403") {
      return {...result,gap:true,gapFrom:iso(floor),gapUntil:iso(gapUntil),retryAt:error.retryAt??iso(now+600000)};
    }
    return {...result,gap:true,gapFrom:iso(floor),gapUntil:iso(gapUntil)};
  }
}
