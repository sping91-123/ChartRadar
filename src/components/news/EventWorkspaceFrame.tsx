import Link from "next/link";
import { CalendarDays, Bell, Bookmark, CircleUserRound, Newspaper, Radio } from "lucide-react";

export type EventView = "feed"|"assets"|"alerts"|"coverage"|"factors";
const tabs = [
  {view:"feed", href:"/", label:"사건 피드", Icon:Newspaper},
  {view:"factors",href:"/?view=factors",label:"영향 요인",Icon:CalendarDays},
  {view:"assets", href:"/?view=assets", label:"관심 종목", Icon:Bookmark},
  {view:"alerts", href:"/?view=alerts", label:"알림함", Icon:Bell}
] as const;

export function EventWorkspaceHeader() {
  return <header className="border-b border-white/10"><div className="mx-auto flex max-w-3xl items-center justify-between px-4 py-3">
      <Link href="/" className="flex items-center gap-2 font-bold tracking-tight"><Radio aria-hidden size={23} className="text-[#5de1bc]"/>ChartRadar</Link>
      <Link href="/menu" aria-label="계정과 설정" className="p-2"><CircleUserRound size={21}/></Link>
    </div></header>;
}

export function EventWorkspaceFrame({view,children}:{view:EventView|"settings";children:React.ReactNode}) {
  return <main className="min-h-screen bg-[#0c1418] text-[#eaf2f3]">
    <EventWorkspaceHeader/>
    <div className="mx-auto max-w-3xl pb-[calc(6rem+env(safe-area-inset-bottom))]">
      {children}
    </div>
    <nav aria-label="차트레이더 주요 메뉴" className="fixed inset-x-0 bottom-0 z-30 border-t border-white/10 bg-[#101b20] pb-[env(safe-area-inset-bottom)]">
      <div className="mx-auto grid max-w-3xl grid-cols-4">{tabs.map(({view:key,href,label,Icon})=>{
        const active=key===view || (view==="coverage" && key==="assets");
        return <Link key={key} href={href} aria-current={active?"page":undefined} className={"flex flex-col items-center gap-1 py-2.5 text-xs "+(active?"text-[#75ebcb]":"text-slate-400")}>
          <Icon size={20} aria-hidden/>{label}</Link>;
      })}</div></nav>
  </main>;
}
