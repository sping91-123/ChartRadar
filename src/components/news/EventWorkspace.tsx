import { RadarVisit } from "./useRadarActivity";
import { eventRadarEnabled } from "@/lib/eventRadar";
import { EventRadarPanel } from "./EventRadarPanel";
import { EventFactorCalendar } from "./EventFactorCalendar";
import { EventReferenceData } from "./EventReferenceData";
import { EventWorkspaceFrame, type EventView } from "./EventWorkspaceFrame";

export function EventWorkspace({view="feed",eventId=null,asset=null}:{view?:EventView;eventId?:string|null;asset?:string|null}) {
  return <EventWorkspaceFrame view={view}>
    {eventRadarEnabled() && <RadarVisit/>}
    {view==="factors"?<EventFactorCalendar asset={asset}/>:view==="coverage"?<EventReferenceData/>:<EventRadarPanel view={view} eventId={eventId} eventAsset={asset}/>}
  </EventWorkspaceFrame>;
}
