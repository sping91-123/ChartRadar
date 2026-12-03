export const fiveMinutes = 300_000;
export type TraceAnchor = "published" | "detected" | "latest";
interface ObservationTime {
  start_at: string;
  end_at: string;
  observed_at: string;
  aggregated_until: string | null;
}
export type PriceObservation = ObservationTime & ({ rune_per_asset:number|string } | { venue_close:number; volume:number });
export interface EventTrace {
  anchor: TraceAnchor;
  start: number;
  end: number;
  eventAt: number | null;
  detectedAt: number;
  precise: boolean;
  venueCollection?: { checkedAt: string; complete: boolean; delayed: boolean };
  comparison?: { start:number; end:number; percent:number };
  points: { at: number; value: number; observed: string; volume?: number }[];
}

export interface VenueFrame {
  bars: Record<string, { close: number; volume: number; observed: string }>;
  checked_at: string | null;
  complete: boolean;
  error_code: string | null;
}

export function buildVenueTrace(frame: VenueFrame, eventAt: number, detectedAt: number, precise: boolean, now = Date.now()) {
  const checked = Date.parse(frame.checked_at ?? "");
  if (!frame.checked_at || !Number.isFinite(checked) || checked > now) {
    if (frame.error_code) throw new Error("venue_candles_unavailable");
    return null;
  }
  const rows: PriceObservation[] = [];
  for (const [start, bar] of Object.entries(frame.bars)) {
    const end = Date.parse(start) + fiveMinutes;
    if (!Number.isFinite(end)) continue;
    const endAt = new Date(end).toISOString();
    rows.push({start_at:start, end_at:endAt, observed_at:bar.observed, aggregated_until:endAt, venue_close:bar.close, volume:bar.volume});
  }
  // The worker schedules another attempt five minutes after a partial success.
  const delayed = Boolean(frame.error_code) || (!frame.complete && now - checked >= 2 * fiveMinutes);
  return buildTrace(rows, {
    ...traceRange("published", eventAt), anchor:"published", eventAt, detectedAt, precise,
    venueCollection: { checkedAt:frame.checked_at, complete:frame.complete, delayed }
  }, checked);
}

export function traceRange(anchor: TraceAnchor, at: number) {
  const bucket = Math.floor(at / fiveMinutes) * fiveMinutes;
  return anchor === "latest"
    ? { start: bucket - 24 * fiveMinutes, end: bucket }
    : { start: bucket - 12 * fiveMinutes, end: bucket + 13 * fiveMinutes };
}

export function buildTrace(rows: PriceObservation[], frame: Omit<EventTrace, "points">, now=Date.now()): EventTrace {
  const byEnd = new Map<number, EventTrace["points"][number]>();
  for (const row of rows) {
    const start = Date.parse(row.start_at), at = Date.parse(row.end_at), observed = Date.parse(row.observed_at);
    const aggregated=Date.parse(row.aggregated_until ?? "");
    if ("venue_close" in row && !(Number.isFinite(row.volume) && row.volume>0)) continue;
    const value = Number("venue_close" in row ? row.venue_close : row.rune_per_asset);
    if (start % fiveMinutes !== 0 || at - start !== fiveMinutes || start < frame.start || at > frame.end ||
        !(aggregated >= at && aggregated <= now) || !(observed >= at && observed <= now) || !(value > 0 && Number.isFinite(value))) continue;
    const prior = byEnd.get(at);
    if (!prior || Date.parse(prior.observed) < observed) byEnd.set(at, {at, value, observed: row.observed_at,
      ...(frame.precise && "volume" in row?{volume:row.volume}:{})});
  }
  const points = Array.from(byEnd.values()).sort((a,b) => a.at-b.at);
  const start = frame.anchor === "published" && frame.eventAt !== null ? Math.floor(frame.eventAt / fiveMinutes) * fiveMinutes : null;
  const comparisonBars = start === null ? [] : points.filter(p => p.at >= start && p.at <= start + 4 * fiveMinutes);
  const comparison = comparisonBars.length === 5 ? {
    start: comparisonBars[0].at, end: comparisonBars[4].at,
    percent: (comparisonBars[4].value / comparisonBars[0].value - 1) * 100
  } : undefined;
  // Free charts expose the measured comparison and keep individual historical prices private.
  if (!frame.precise && points.length) {
    const base = points[0].value;
    for (const p of points) p.value = Math.sign(p.value - base);
  }
  return { ...frame, points, comparison };
}
