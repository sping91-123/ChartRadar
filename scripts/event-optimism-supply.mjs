import { readBoundedOfficialResponseText } from "../src/lib/server/news/boundedOfficialResponse.ts";
import { checkProviderResponse } from "./event-radar-sources.mjs";
import { factor } from "./event-radar-factors.mjs";

export const opSheet="https://docs.google.com/spreadsheets/d/1qVMhLmmch3s6XSbiBe8hgD4ntMkPIOhc1WrhsYsQc7M";
const months=["Jan","Feb","Mar","Apr","May","Jun","Jul","Aug","Sep","Oct","Nov","Dec"];

function csvRows(text) {
  const rows=[], pattern=/(?:"((?:[^"]|"")*)"|([^,"\r\n]*))(,|\r?\n|$)/gy;
  let row=[];
  while (pattern.lastIndex<text.length) {
    const m=pattern.exec(text);
    if (!m || !m[0].length) throw Error("invalid_op_csv");
    row.push((m[1]??m[2]).replaceAll('""','"').trim());
    if (m[3]!==",") {rows.push(row);row=[];}
  }
  if (row.length) rows.push(row);
  return rows;
}
function quantity(cell) {
  if (typeof cell!=="string" || !/^(?:0|[1-9]\d{0,2}(?:,\d{3})+|[1-9]\d*)$/.test(cell)) throw Error("invalid_op_quantity");
  const n=Number(cell.replaceAll(",",""));
  if (!Number.isSafeInteger(n) || n>1e11) throw Error("invalid_op_quantity");
  return String(n);
}
function asOf(cell,now) {
  const m=/ at - (\d{1,2}) ([A-Z][a-z]{2}) (20\d\d)$/.exec(cell);
  if (!m || !months.includes(m[2])) throw Error("invalid_op_as_of");
  const at=new Date(Date.UTC(+m[3],months.indexOf(m[2]),+m[1]));
  if (at.getUTCDate()!==+m[1] || at>now) throw Error("invalid_op_as_of");
  return at.toISOString().slice(0,10);
}
export function optimismSupply(text,now) {
  const rows=csvRows(text);
  function section(title) {
    const indexes=rows.flatMap((r,i)=>r[0]===title?[i]:[]);
    if (indexes.length!==1) throw Error("invalid_op_section");
    return indexes[0];
  }
  if (rows[section("Total OP Allocated")-1]?.[8]!=="Total Initial Supply" || quantity(rows[section("Total OP Allocated")][8])!=="4294967296") throw Error("wrong_op_sheet");
  const current=section("Current OP Token Circulating Supply & Total OP Token Committed");
  const schedule=section("Estimated Future OP Token Circulating Supply");
  if (schedule<=current || ![current,schedule].every(i=>rows[i+1]?.[8]==="Cumulative Total" && rows[i+1]?.[6]==="Early Core Contributors" && rows[i+1]?.[7]==="Investors")) throw Error("invalid_op_columns");
  const report=rows.slice(current+2,schedule);
  const circulating=report.filter(r=>r[0].startsWith("Circulating Supply at - ")),committed=report.filter(r=>r[0].startsWith("Committed at - "));
  if (circulating.length!==1 || committed.length!==1) throw Error("invalid_op_report");
  const date=asOf(circulating[0][0],now),amount=quantity(circulating[0][8]),commit=quantity(committed[0][8]);
  if (date!==asOf(committed[0][0],now) || BigInt(commit)<BigInt(amount)) throw Error("inconsistent_op_report");
  const observed=new Date(now).toISOString();
  const item=(id,details)=>factor("op",id,"Optimism Foundation",opSheet+"/edit",observed,{factor:"op_supply",observationOnly:true,...details});
  const items=[item("report-"+date,{status:"observed",asOfDate:date,amount,committed:commit})],years=new Set();
  const end=section("NOTES");
  if (end<=schedule+2) throw Error("invalid_op_forecast");
  let actual=false;
  for (const row of rows.slice(schedule+2,end)) {
    if (!row.some(Boolean)) continue;
    const stage=/^FY (\d{1,2}) - (Actual|Forecast)$/.exec(row[0]),range=/^May (20\d\d) - April (20\d\d)$/.exec(row[1]);
    if (!stage || !range || +range[2]!==+range[1]+1 || +range[1]!==2021+Number(stage[1]) || years.has(range[2])) throw Error("invalid_op_fiscal_year");
    years.add(range[2]);
    if (stage[2]==="Actual") {actual=true;continue;}
    items.push(item("fy-"+range[2],{status:"plan",period:range[2]+"-04",fromMonth:range[1]+"-05",amount:quantity(row[8])}));
  }
  if (!actual) throw Error("invalid_op_forecast");
  return {items,snapshotComplete:true};
}
export async function collectOptimismSupply(_state,now=Date.now(),fetcher=fetch) {
  let url=new URL(opSheet+"/export?format=csv");
  for (let n=0;n<3;n++) {
    const res=await fetcher(url,{redirect:"manual",signal:AbortSignal.timeout(9000)});
    if ([301,302,303,307,308].includes(res.status)) {
      const loc=res.headers.get("location");await res.body?.cancel();
      if (!loc) throw Error("invalid_sheet_redirect");
      url=new URL(loc,url);
      if (url.protocol!=="https:" || url.username || url.password || url.port || !/^doc-[a-z0-9-]+-sheets\.googleusercontent\.com$/.test(url.hostname)) throw Error("invalid_sheet_redirect");
      continue;
    }
    checkProviderResponse(res,now);
    const text=await readBoundedOfficialResponseText(res,{maxBytes:200000,contentType:/text\/csv/i,contentTypeError:"unexpected_sheet_type",tooLargeError:"sheet_too_large"});
    return optimismSupply(text,now);
  }
  throw Error("excess_sheet_redirects");
}
