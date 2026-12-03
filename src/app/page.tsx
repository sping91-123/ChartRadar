import { EventWorkspace } from "@/components/news/EventWorkspace";

export const dynamic="force-dynamic";

export default async function Home({searchParams}:{searchParams:Promise<{view?:string;event?:string;asset?:string}>}) {
  const params = await searchParams;
  const view = params.view==="assets" || params.view==="alerts" || params.view==="factors" || params.view==="coverage" ? params.view : "feed";
  return <EventWorkspace view={params.event?"feed":view} asset={typeof params.asset==="string"?params.asset:null}
    eventId={typeof params.event==="string"?params.event:null}/>;
}
