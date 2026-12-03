import { HomePerpetualDecisionFlow } from "@/components/coin/HomePerpetualDecisionFlow";
import { Header } from "@/components/Header";
import { RadarTopNav } from "@/components/RadarTopNav";
import { perpetualRevenueCoreMode } from "@/lib/server/perpetualRevenueCore";

import { EventWorkspace } from "@/components/news/EventWorkspace";

export default async function CryptoHomePage({searchParams}:{searchParams:Promise<{view?:string}>}) {
  const events=(await searchParams).view!=="markets";
  if (events) return <EventWorkspace/>;
  const mode = perpetualRevenueCoreMode();
  return (
    <main className="min-h-screen max-w-full overflow-x-hidden px-3 pb-0 sm:px-5">
      <div className="mx-auto flex w-full max-w-6xl flex-col gap-0">
        <Header market="crypto" />
        <RadarTopNav market="crypto" newsImpactEnabled />
        <HomePerpetualDecisionFlow mode={mode} />
      </div>
    </main>
  );
}
