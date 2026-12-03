import { jsonRequest } from "./event-radar-sources.mjs";
import { factor,units } from "./event-radar-factors.mjs";

const rpcUrl="https://arb1.arbitrum.io/rpc";
export const wallet="0x15533b77981cda0f85c4f9a485237df4285d6844";
export const token="0x912ce59144191c1204e64559fe8253a0e49e6548";
const word=hex=>hex.slice(2).padStart(64,"0");
export async function collectArbVesting(_state,now=Date.now(),fetcher=fetch) {
  const rpc=async(method,params)=>{
    const payload={jsonrpc:"2.0",id:1,method,params};
    const {data}=await jsonRequest(rpcUrl,{"Content-Type":"application/json"},(url,options)=>
      fetcher(url,{...options,method:"POST",body:JSON.stringify(payload)}),now,2*1024*1024);
    if (data.error || !data.result) throw Error("arb_read_unavailable");
    return data.result;
  };
  if ((await rpc("eth_chainId",[]))!=="0xa4b1") throw Error("wrong_arb_chain");
  const head=await rpc("eth_getBlockByNumber",["finalized",false]);
  const stamp=Number(BigInt(head.timestamp))*1000;
  if (!/^0x[a-f0-9]{64}$/i.test(head.hash) || !(now>=stamp && now-stamp<2*3600000)) throw Error("unverified_arb_block");
  const call=async(to,data)=>{
    const raw=await rpc("eth_call",[{to,data},head.number]);
    if (!/^0x[a-f0-9]{64}$/i.test(raw)) throw Error("invalid_vesting_result");
    return BigInt(raw);
  };
  // Function selectors correspond to released(address), vestedAmount(address,uint64), start(), duration() and decimals().
  const released=await call(wallet,"0x9852595c"+word(token));
  const vested=await call(wallet,"0x810ec23b"+word(token)+word(head.timestamp));
  const start=await call(wallet,"0xbe9a6555"), duration=await call(wallet,"0x0fb5a6b4");
  if (await call(token,"0x313ce567")!==18n || vested<released || duration===0n) throw Error("invalid_vesting_state");
  if ((await rpc("eth_getBlockByNumber",[head.number,false])).hash!==head.hash) throw Error("arb_block_changed");
  const end=new Date(Number(start+duration)*1000).toISOString();
  const row=factor("arb",wallet,"Arbitrum Foundation","https://arbiscan.io/address/"+wallet+"#readContract",new Date(stamp).toISOString(),
    {factor:"vesting",status:"observed",amount:units((vested-released).toString(),18),vested:units(vested.toString(),18),released:units(released.toString(),18),
      effectiveAt:end,height:BigInt(head.number).toString(),blockHash:head.hash,observationOnly:true});
  return {items:[row]};
}
