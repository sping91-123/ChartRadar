/** Poll only visible pages; never overlap requests and refresh immediately on return. */
export function startVisiblePolling(task: (signal: AbortSignal) => Promise<void>, intervalMs = 5_000, timeoutMs = 10_000) {
  let stopped = false;
  let paused = false;
  let pending = false;
  let refreshOnReturn = document.visibilityState === "hidden";
  let controller: AbortController | undefined;
  async function tick() {
    if (document.visibilityState === "hidden") refreshOnReturn = true;
    if (stopped || paused || pending || document.visibilityState === "hidden") return;
    refreshOnReturn = false;
    pending = true;
    controller = new AbortController();
    const timeout = setTimeout(() => controller?.abort(), timeoutMs);
    try {
      await task(controller.signal);
    } catch {
      // Keep the last price and retry on the next visible tick.
    } finally {
      clearTimeout(timeout);
      pending = false;
      if (refreshOnReturn) void tick();
    }
  }
  const timer = setInterval(() => void tick(), intervalMs);
  const onVisibility = () => {
    if (document.visibilityState === "hidden") refreshOnReturn = true;
    else if (refreshOnReturn) void tick();
  };
  document.addEventListener("visibilitychange", onVisibility);
  // Capacitor can keep visibilityState visible while Android backgrounds the Activity.
  const onPause = () => { paused = true; refreshOnReturn = true; };
  const onResume = () => { paused = false; if (refreshOnReturn) void tick(); };
  document.addEventListener("pause", onPause);
  document.addEventListener("resume", onResume);
  void tick();
  return () => {
    stopped = true;
    clearInterval(timer);
    controller?.abort();
    document.removeEventListener("visibilitychange", onVisibility);
    document.removeEventListener("pause", onPause);
    document.removeEventListener("resume", onResume);
  };
}
