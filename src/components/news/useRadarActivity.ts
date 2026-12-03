"use client";
import { useEffect, useRef, useSyncExternalStore } from "react";
import { useSupabaseAuth } from "@/lib/useSupabaseAuth";
import { trackProductEvent } from "@/lib/trackProductEvent";
import type { RadarRelease } from "@/lib/eventRadar";

// Android can keep document.visibilityState visible after the native app pauses.
let nativePaused=false;
const inForeground=()=>!nativePaused && document.visibilityState==="visible";
const listeners=new Set<()=>void>();
let initialized=false;
function subscribeForeground(changed:()=>void) {
  if (!initialized) {
    initialized=true;
    const notify=()=>listeners.forEach(listener=>listener());
    document.addEventListener("pause",()=>{nativePaused=true;notify();});
    document.addEventListener("resume",()=>{nativePaused=false;notify();});
    document.addEventListener("visibilitychange",notify);
  }
  listeners.add(changed);
  return ()=>{listeners.delete(changed);};
}
export function useRadarForeground() {
  return useSyncExternalStore(subscribeForeground,inForeground,()=>false);
}
type Action = "visit" | "save" | "remove" | "detail" | "source" | "chart";
export function radarActivity(action:Action,instrument?:string,release?:RadarRelease) {
  void trackProductEvent({eventName:"radar_activity",surface:"news",properties:{
    action,...(instrument?{instrument}:{}),...(release?{reference:release.id,revision:release.revision}:{})
  }});
}

export function RadarVisit() {
  const foreground=useRadarForeground();
  const {session,isLoading}=useSupabaseAuth();
  const account=session?.userId??"guest";
  const lastVisit=useRef("");
  useEffect(()=>{
    if (isLoading || !foreground) return;
    const day=new Intl.DateTimeFormat("en-CA",{timeZone:"Asia/Seoul"}).format(new Date());
    if (lastVisit.current===account+day) return;
    lastVisit.current=account+day;
    try {
      const key="chartRadar.eventVisit."+account;
      if (sessionStorage.getItem(key)===day) return;
      sessionStorage.setItem(key,day);
    } catch {}
    radarActivity("visit");
  },[account,isLoading,foreground]);
  return null;
}

export function useRadarActivity(detail:RadarRelease|undefined,instrument:string|undefined) {
  const root=useRef<HTMLElement>(null);
  const seen=useRef<string|null>(null);
  const chartSeen=useRef<string|null>(null);
  const foreground=useRadarForeground();
  useEffect(()=>{
    if (!foreground || !detail || !instrument || seen.current===detail.id) return;
    seen.current=detail.id;
    radarActivity("detail",instrument,detail);
  },[detail,instrument,foreground]);
  useEffect(()=>{
    if (!foreground || !detail || !instrument || chartSeen.current===detail.id || !root.current || typeof IntersectionObserver==="undefined") return;
    const observer=new IntersectionObserver(entries=>{
      if (inForeground() && chartSeen.current!==detail.id && entries.some(e=>e.isIntersecting)) {
        chartSeen.current=detail.id;
        radarActivity("chart",instrument,detail);
        observer.disconnect();
      }
    });
    root.current.querySelectorAll("svg[data-radar-chart]").forEach(el=>observer.observe(el));
    return ()=>observer.disconnect();
  },[detail,instrument,foreground]);
  return root;
}
