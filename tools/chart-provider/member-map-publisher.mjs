// Chart Radar worker on the market-data host. The membership database is opened read-only.
import { DatabaseSync } from "node:sqlite";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { setTimeout as sleep } from "node:timers/promises";

const home=new URL("./",import.meta.url);
const config=JSON.parse(await readFile(new URL("publisher.json",home),"utf8"));
const credential=(await readFile(new URL("publisher.key",home),"utf8")).trim();
const moduleUrl=name=>pathToFileURL(join(config.serverModules,name)).href;
const {Store}=await import(moduleUrl("store.mjs"));
const {evaluate,trialEndsAt}=await import(moduleUrl("policy.mjs"));
const {createFirstTradeAccess}=await import(moduleUrl("first-trade-access.mjs"));
const {createHeatmapService,liquidationMapAccess}=await import(moduleUrl("heatmap-service.mjs"));
const {sourceIsCurrent}=await import(moduleUrl("heatmap-venue.mjs"));
const heatmap=createHeatmapService({});
const stamps=new Map();
const supabase=new URL(config.supabase);
if(supabase.protocol!=="https:" || supabase.hostname!==config.project+".supabase.co") throw Error("Unexpected publish destination");
const url=new URL("/rest/v1/rpc/chart_radar_map_publish",supabase);
async function request(destination,body,action){
  const resp=await fetch(destination,{method:"POST",headers:{apikey:config.publicKey,"Content-Type":"application/json",
    "x-chart-radar-publisher":credential},body:JSON.stringify(body),signal:AbortSignal.timeout(18000)});
  if(!resp.ok){const code=await resp.json().then(e=>String(e.code??"unknown").slice(0,20)).catch(()=>"transport");throw Error("Publisher HTTP "+resp.status+" ("+action+", "+code+")");}
  return resp.json();
}
function publish(action,payload){return request(url,{p_action:action,p_payload:payload},action);}
const itemUrl=new URL("/rest/v1/rpc/chart_radar_map_publish_item",supabase);
function publishItem(asset,venue,snapshot,data){
  return request(itemUrl,{p_asset:asset,p_venue:venue,p_snapshot:snapshot,p_data:data},asset+"/"+venue);
}
async function membership(inputs){
  const env={};
  for(const line of (await readFile(config.memberSettings,"utf8")).split(/\r?\n/)){
    const match=line.trim().match(/^(COTERS_DB_PATH|COTERS_ADMIN_GOOGLE_EMAILS|COTERS_ADMIN_GOOGLE_SUBS)\s*=\s*(.*)$/);
    if(match)env[match[1]]=match[2].trim().replace(/^(["'])(.*)\1$/,"$2");
  }
  if(!env.COTERS_DB_PATH)throw Error("Membership database path unavailable");
  const db=new DatabaseSync(env.COTERS_DB_PATH,{readOnly:true});
  try{
    db.exec("PRAGMA query_only=ON; BEGIN");
    const store=Object.assign(Object.create(Store.prototype),{db});
    const lookup=db.prepare("SELECT * FROM users WHERE subject=?");
    const policy=store.policy(),firstTrade=createFirstTradeAccess(store);
    const split=key=>(env[key]??"").split(",").map(s=>s.trim()).filter(Boolean);
    const adminSubjects=split("COTERS_ADMIN_GOOGLE_SUBS"),adminEmails=split("COTERS_ADMIN_GOOGLE_EMAILS").map(s=>s.toLowerCase());
    return inputs.map(({id,sub})=>{
      const now=Date.now(), user=lookup.get("google:"+sub);
      if(!user)return {id,sub,allowed:false,until:now};
      const claims=store.claims(user.id),override=store.accessOverride(user.id,now);
      const entitlement=override?{allowed:override.mode==="grant",status:override.mode==="grant"?"manual_grant":"manual_block",expiresAt:override.expires_at}
        :evaluate(user,claims,policy,now,policy.assessment==="uid_calendar_month"?firstTrade.state(user,claims,now):null);
      const isAdmin=adminSubjects.includes(sub)||(user.email_verified===1&&user.email_authoritative===1&&adminEmails.includes(user.email?.toLowerCase()));
      const access=liquidationMapAccess({user,claims,entitlement,isAdmin,now});
      const expiry=Math.min(now+145000,entitlement.expiresAt??Infinity,access.status==="trial"?trialEndsAt(user):Infinity);
      return {id,sub,allowed:access.allowed,until:expiry};
    });
  } finally {db.close();}
}
async function pushAsset(asset){
  const all=await heatmap.read("map",asset), now=Date.now();
  if(all.isStale||all.generatedAt>now+30000)return;
  if(stamps.get(asset)===all.generatedAt)return;
  const bundle={all};
  const ready=all.sources.filter(source=>sourceIsCurrent(source,now));
  for(const source of ready){
    try {
      const detail=await heatmap.read("venue",asset,source.venue);
      if(detail.asOf===source.asOf&&detail.times.length)bundle[source.venue]=detail;
    } catch { /* Omit a changing or unavailable venue until its next publication. */ }
  }
  // The source rewrites venue files and its overview at different moments.
  // Keep the last complete generation while a newly advertised venue is changing.
  const missing=ready.filter(source=>!bundle[source.venue]);
  if(missing.length){
    console.log(new Date().toISOString(),asset,"waiting for",missing.map(s=>s.venue).join(","));
    return;
  }
  // Publish the overview last. Readers switch all venues to a single completed snapshot.
  const venues=Object.keys(bundle).filter(key=>key!=="all");
  for(let i=0;i<venues.length;i+=2){
    await Promise.all(venues.slice(i,i+2).map(venue=>publishItem(asset,venue,all.generatedAt,bundle[venue])));
  }
  await publishItem(asset,"all",all.generatedAt,all);
  stamps.set(asset,all.generatedAt);
  console.log(new Date().toISOString(),asset,Object.keys(bundle).filter(k=>k!=="all").join(","));
}
let previousMapPass=0;
async function cycle(){
  const members=await publish("members",{});
  if(!members.length)return;
  const grants=await membership(members);
  await publish("grants",grants);
  const active=grants.some(g=>g.allowed) && (previousMapPass===0 || members.some(m=>Date.parse(m.viewed)>Date.now()-20*60000));
  if(active&&Date.now()-previousMapPass>=90000){
    for(const asset of ["BTC","ETH"]){try{await pushAsset(asset);}catch(error){console.error(new Date().toISOString(),asset,error.message);if(process.argv.includes("--once"))process.exitCode=1;}}
    previousMapPass=Date.now();
  }
}
do {
  try{await cycle();}catch(error){console.error(new Date().toISOString(),error.message);if(process.argv.includes("--once"))process.exitCode=1;}
  if(process.argv.includes("--once"))break;
  await sleep(45000);
}while(true);
