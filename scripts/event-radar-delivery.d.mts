export function drainPublishedNotices(rpc:(name:string,payload:Record<string,unknown>)=>Promise<unknown>,sources:string[]):Promise<{
  status:string; attempted:number; accepted:number; failed:number; unknown:number; retry_pending:number; no_eligible_event:number; stop:string
}>;
