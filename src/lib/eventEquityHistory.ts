export type EquityVenue="alpaca_iex"|"alpaca_sip";

export function equityVenue(env:NodeJS.ProcessEnv=process.env):EquityVenue|null {
  const feed=env.EVENT_RADAR_ALPACA_FEED;
  const mode=env.EVENT_RADAR_MODE==="local" && !env.VERCEL ||
    env.EVENT_RADAR_MODE==="published" && env.EVENT_RADAR_ALPACA_DISPLAY_RIGHTS==="enabled";
  return mode && env.EVENT_RADAR_ALPACA_STORAGE_RIGHTS==="enabled" && env.APCA_API_KEY_ID && env.APCA_API_SECRET_KEY &&
    (feed==="iex" || feed==="sip")?"alpaca_"+feed as EquityVenue:null;
}
