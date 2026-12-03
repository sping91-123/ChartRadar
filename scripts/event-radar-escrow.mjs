import { factor,readRpc,units } from "./event-radar-factors.mjs";
import { readBoundedOfficialResponseText } from "../src/lib/server/news/boundedOfficialResponse.ts";

const manifest="https://ripple.com/.well-known/xrp-ledger.toml";
const publicServer="https://s2.ripple.com:51234/";
const hash=/^[A-F0-9]{64}$/;
const address=/^r[1-9A-HJ-NP-Za-km-z]{24,34}$/;
const rippleEpoch=946684800;
export function escrowWallets(toml) {
  const found=new Set();
  for (const group of toml.split(/^\[\[ACCOUNTS\]\]\s*$/m).slice(1)) {
    const section=group.split(/^\[/m)[0];
    if (!/^desc\s*=\s*"Ripple Escrow Wallet #\d+"\s*$/m.test(section)) continue;
    const owner=/^address\s*=\s*"([^"]+)"\s*$/m.exec(section)?.[1];
    if (!address.test(owner)) throw Error("invalid_wallet");
    found.add(owner);
  }
  if (!found.size || found.size>40) throw Error("invalid_manifest");
  return found;
}
export function escrowRecord(wallet,fields,objectId,tx,ledger,stamp,status) {
  if (fields.Account!==wallet || !address.test(fields.Destination) || typeof fields.Amount!=="string" ||
      !Number.isSafeInteger(fields.FinishAfter) || fields.FinishAfter<=0) return null;
  if (!hash.test(objectId)||!hash.test(tx)||!Number.isSafeInteger(ledger)||ledger<=0) throw Error("invalid_escrow_proof");
  const details={factor:"escrow",status,amount:units(fields.Amount,6),owner:wallet,destination:fields.Destination,
    objectId,tx,height:String(ledger),conditional:Boolean(fields.Condition),observationOnly:status==="scheduled",
    effectiveAt:new Date((rippleEpoch+fields.FinishAfter)*1000).toISOString()};
  if (fields.CancelAfter) details.cancelAfter=new Date((rippleEpoch+fields.CancelAfter)*1000).toISOString();
  return factor("xrp",objectId,objectId,"https://livenet.xrpl.org/transactions/"+tx,stamp,details);
}
export async function collectEscrows(state,now=Date.now(),fetcher=fetch,{endpoint=process.env.EVENT_RADAR_XRPL_RPC_URL,bootstrap=false}={}) {
  if (bootstrap && (process.env.EVENT_RADAR_MODE!=="local" || process.env.VERCEL)) throw Error("local_bootstrap_only");
  const url=new URL(endpoint||(bootstrap?publicServer:"about:blank"));
  if (!["http:","https:"].includes(url.protocol) || (url.protocol==="http:" && !["localhost","127.0.0.1","[::1]"].includes(url.hostname))) throw Error("xrpl_provider_required");
  if (!bootstrap && ["s1.ripple.com","s2.ripple.com","xrplcluster.com","xrpl.ws","honeycluster.io"].includes(url.hostname)) throw Error("dedicated_xrpl_required");
  const response=await fetcher(manifest,{signal:AbortSignal.timeout(10000),redirect:"error"});
  if (!response.ok) throw Error("wallet_manifest_unavailable");
  const wallets=escrowWallets(await readBoundedOfficialResponseText(response,{maxBytes:131072,contentType:/toml|text\/plain/i,contentTypeError:"invalid_manifest",tooLargeError:"invalid_manifest"}));
  const rpc=(method,p)=>readRpc(url.toString(),method,p,fetcher,true);
  const info=await rpc("server_info",{});
  if (Number(info.info?.network_id)!==0) throw Error("wrong_xrpl_network");
  const head=await rpc("ledger",{ledger_index:"validated",transactions:false});
  const stamp=head.ledger?.close_time_iso;
  if (head.validated!==true || !hash.test(head.ledger_hash) || !(Math.abs(now-Date.parse(stamp))<900000)) throw Error("stale_ledger");
  const records=new Map();
  let gap=false,objectsComplete=true;
  for (const account of wallets) {
    let marker;
    for (let page=0;page<5;page++) {
      const r=await rpc("account_objects",{account,ledger_hash:head.ledger_hash,type:"escrow",limit:200,...(marker?{marker}:{})});
      if (r.validated!==true || r.ledger_hash!==head.ledger_hash || r.account!==account || !Array.isArray(r.account_objects)) throw Error("unverified_objects");
      for (const o of r.account_objects) {
        if (o.LedgerEntryType!=="Escrow") continue;
        const row=escrowRecord(account,o,o.index,o.PreviousTxnID,o.PreviousTxnLgrSeq,stamp,"scheduled");
        if (row) records.set(row.externalId,row);
      }
      marker=r.marker;
      if (!marker) break;
      if (page===4) {gap=true;objectsComplete=false;}
    }
    // At startup read a bounded history. Subsequent scans walk back to the last validated snapshot.
    marker=undefined;
    const since=state.coveredUntil?Date.parse(state.coveredUntil):now-100*86400000;
    for (let page=0;page<(state.coveredUntil?5:1);page++) {
      const r=await rpc("account_tx",{account,ledger_index_min:-1,ledger_index_max:Number(head.ledger_index),limit:50,...(marker?{marker}:{})});
      if (r.validated!==true || r.account!==account || !Array.isArray(r.transactions)) throw Error("unverified_history");
      let covered=false;
      for (const t of r.transactions) {
        const time=Date.parse(t.close_time_iso);
        if (!Number.isFinite(time)||t.validated!==true||t.ledger_index>Number(head.ledger_index)) throw Error("unverified_tx");
        if (time<since) {covered=true;continue;}
        const type=t.tx_json?.TransactionType;
        if (!["EscrowFinish","EscrowCancel"].includes(type) || t.tx_json.Owner!==account || t.meta?.TransactionResult!=="tesSUCCESS") continue;
        for (const change of t.meta.AffectedNodes??[]) {
          const node=change.DeletedNode;
          if (node?.LedgerEntryType!=="Escrow") continue;
          const row=escrowRecord(account,node.FinalFields,node.LedgerIndex,t.hash,t.ledger_index,t.close_time_iso,type==="EscrowFinish"?"executed":"cancelled");
          if (row) {row.live=Boolean(state.coveredUntil);records.set(row.externalId,row);}
        }
      }
      marker=r.marker;
      if (!marker || covered) break;
      if (page===(state.coveredUntil?4:0)) gap=true;
    }
  }
  return {items:[...records.values()],snapshotComplete:objectsComplete,coveredUntil:stamp,gap,...(gap?{gapFrom:state.coveredUntil??new Date(now-100*86400000).toISOString(),gapUntil:stamp}:{})};
}
