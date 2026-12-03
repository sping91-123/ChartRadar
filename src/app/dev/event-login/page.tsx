import { notFound } from "next/navigation";
import { eventRadarEnabled } from "@/lib/eventRadar";
import { LocalEventLogin } from "./LocalEventLogin";

export const dynamic="force-dynamic";
export default function Page() {
  if (process.env.EVENT_RADAR_MODE!=="local" || !eventRadarEnabled()) notFound();
  return <main className="mx-auto max-w-md p-5"><h1 className="text-xl font-semibold">개발 계정 로그인</h1><LocalEventLogin/></main>;
}
