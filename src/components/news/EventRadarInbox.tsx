"use client";
import { eventAssetSymbol } from "@/lib/eventRadar";
import { useEffect,useState } from "react";
import { useRouter } from "next/navigation";
import type { RadarFacts } from "@/lib/eventRadar";
import { changes,eventTitle,time } from "./radarPresentation";

interface Item {id:string;eventId:string;asset:string;tag:string;source:string;facts:RadarFacts;replay:boolean;change:string;deliveredAt:string;readAt:string|null}
export function EventRadarInbox({token,reload}:{token:string;reload:number}) {
  const [items,setItems]=useState<Item[]>([]);
  const [message,setMessage]=useState("");
  const router=useRouter();
  useEffect(()=>{
    const ctrl=new AbortController();
    fetch("/api/event-alert-inbox",{headers:{Authorization:"Bearer "+token},cache:"no-store",signal:ctrl.signal}).then(async res=>{
      if (!res.ok) throw new Error();
      const list=await res.json();
      if (!ctrl.signal.aborted) {setItems(list.items);setMessage("");}
    }).catch(()=>{if(!ctrl.signal.aborted)setMessage("알림함을 불러오지 못했습니다.");});
    return ()=>ctrl.abort();
  },[token,reload]);
  async function open(item:Item) {
    try {
      const res=await fetch("/api/event-alert-inbox?id="+item.id,{method:"POST",headers:{Authorization:"Bearer "+token}});
      if (!res.ok) throw new Error();
      router.push("/?event="+item.eventId+"&asset="+encodeURIComponent(item.asset));
    } catch {setMessage("알림 열람을 기록하지 못했습니다. 다시 시도해 주세요.");}
  }
  return <details className="rounded border border-ui-line px-3 py-2 text-sm"><summary className="cursor-pointer font-semibold">내 사건 알림함{items.length ? " · "+items.filter(item=>!item.readAt).length+"개 안 읽음" : ""}</summary>
    {message && <p role="alert">{message}</p>}
    {!message && !items.length && <p className="py-2 text-ui-muted">받은 사건 알림이 없습니다.</p>}
    {items.map(item=><button type="button" key={item.id} onClick={()=>open(item)} className="block w-full border-t border-ui-line py-3 text-left">
      {item.replay && "[개발 재생] "}{eventTitle(item.source,item.tag,item.facts,eventAssetSymbol(item.asset))}<span className="block text-xs text-ui-muted">{changes[item.change]} · {time(item.deliveredAt)} · {item.readAt?"읽음":"안 읽음"}</span></button>)}
  </details>;
}
