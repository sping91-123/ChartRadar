import { supplyCalendarSources, type RadarFacts, type RadarRelease } from "@/lib/eventRadar";
import { supabaseAdminRest, supabaseAdminRpc } from "@/lib/server/supabaseAdmin";

export const noticeStatuses: Record<string, string[]> = {
  listing: ["spot_listing", "krw_listing"],
  ending: ["spot_pair_removal", "delisting_notice"],
  pause: ["wallet_pause_notice", "deposit_pause_notice", "withdrawal_pause_notice"],
  resume: ["wallet_resumption_notice", "deposit_resumption_notice", "withdrawal_resumption_notice"],
  warning: ["warning", "warning_extended", "warning_lifted"]
};

type FactorRow = {
  id: string; source: string; asset: string; tag: string; facts: RadarFacts;
  original: string; observed: string; updated: string; published: string;
  revision: number; change: string; material_change: string; had_correction: boolean;
};

async function readEventFactorCards(options: {
  sources: string[]; asset: string | null; upcoming: boolean; statuses: string[] | null; perSource: 3 | 50;
}): Promise<RadarRelease[]> {
  if (!options.sources.length) return [];
  const rows = await supabaseAdminRpc<FactorRow[]>("event_factor_cards_v3", {
    p_sources: options.sources, p_asset: options.asset, p_upcoming: options.upcoming,
    p_statuses: options.statuses, p_limit: options.perSource
  }, { timeoutMs: 6000 });
  return rows.map(r => ({
    id: r.id, source: r.source, assets: [r.asset], tag: r.tag, facts: r.facts, sourceUrl: r.original,
    publishedAt: r.published, firstSeenAt: r.observed, sourceUpdatedAt: r.updated, history: [],
    change: r.change, revision: r.revision, materialChange: r.material_change, hadCorrection: r.had_correction
  }));
}

export async function readEventFactors(options: {
  sources: string[]; asset: string | null; source?: string | null; group?: string | null;
  upcoming: boolean; statuses: string[] | null; perSource: 3 | 50;
}) {
  const { sources, asset, source, group } = options;
  if (!sources.length) return { items: [], coverage: [] };
  const catalog = await supabaseAdminRest<{id:string; assets:string[]; interval_minutes:number}[]>(
    "event_radar_source_catalog?enabled=eq.true&id=in.(" + sources.join(",") + ")&select=id,assets,interval_minutes",
    { timeoutMs: 5000 }
  );
  const visible = catalog.filter(c => !asset || c.assets.includes(asset));
  const ids = visible.filter(c => (!source || c.id === source) && (!group || supplyCalendarSources.includes(c.id))).map(c => c.id);
  const [items, states] = await Promise.all([
    readEventFactorCards({ ...options, sources: ids }),
    supabaseAdminRest<{id:string; ok:boolean; last_success:string|null}[]>(
      "event_radar_source_state?id=in.(" + sources.join(",") + ")&select=id,ok,last_success", { timeoutMs: 5000 }
    )
  ]);
  const coverage = visible.map(c => {
    const state = states.find(s => s.id === c.id);
    return {
      id: c.id, at: state?.last_success ?? null,
      snapshot: c.id === "xrp_escrows" && !process.env.EVENT_RADAR_XRPL_RPC_URL,
      delayed: !state?.ok || !state.last_success || Date.now()-Date.parse(state.last_success) > (c.interval_minutes+10)*60000
    };
  });
  return { items, coverage };
}
