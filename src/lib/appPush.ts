// Android 앱 푸시 권한, FCM 토큰, 서버 동기화를 관리합니다.
import { Capacitor, registerPlugin } from "@capacitor/core";
import { getActiveSupabaseSession, getSupabaseSession } from "@/lib/supabase";
import { resolvePushTargetPath } from "@/lib/pushTargetPath";
import { rememberPerpetualAlertContext } from "@/lib/perpetualAlertContext";
import type { PushTestKind } from "@/lib/pushTestMessages";
import type { SetupAlertPreset } from "@/lib/setupAlertPresets";

export type AppPushPermission = "unsupported" | "prompt" | "prompt-with-rationale" | "granted" | "denied";
export type AppPushPlatform = "android";
export type AppPushMarket = "crypto" | "stocks";
export type AppPushRegistrationStage =
  | "idle"
  | "checking_permission"
  | "requesting_permission"
  | "registering_device"
  | "saving_token"
  | "enabled"
  | "denied"
  | "failed";

export interface AppPushDeviceState {
  supported: boolean;
  platform: AppPushPlatform | "web";
  permission: AppPushPermission;
  token: string | null;
  ownerId?: string | null;
  radarBinding?: string;
  markets: AppPushMarket[];
  synced: boolean;
  registrationStage: AppPushRegistrationStage;
  lastFailureStage: AppPushRegistrationStage | null;
  updatedAt: string | null;
  lastError: string | null;
  lastNotificationTitle: string | null;
  lastReceiptAt?: string | null;
}

export interface AppPushPreferences {
  market: AppPushMarket;
  ruleIds: string[];
  presets?: SetupAlertPreset[];
  /** Register a newly created monitor without replacing alert-rule choices. */
  preserveRuleIds?: boolean;
  allEventMarkets?: boolean;
}

const appPushStorageKey = "chartRadar.appPush.device.v1";
const appPushChangedEvent = "chartRadar:appPushChanged";
const appPushRegistrationTimeoutMs = 10000;
const activeAppPushStages = new Set<AppPushRegistrationStage>([
  "checking_permission",
  "requesting_permission",
  "registering_device",
  "saving_token"
]);
const appPushTimeoutMessage = "앱 푸시 연결이 완료되지 않았습니다. 앱을 다시 실행하거나 알림 권한을 확인해 주세요.";
export const radarPushChannelId = "radar-alerts";
let pushListenersRegistered = false;
let registrationGeneration = 0;
let detaching = false;
const pushGate=registerPlugin<{setReceiving(options:{enabled:boolean;binding?:string}):Promise<void>}>("PushDeliveryGate");
const retiredTokenKey="chartRadar.appPush.retiredFingerprint";
async function tokenFingerprint(value:string) {
  const digest=await crypto.subtle.digest("SHA-256",new TextEncoder().encode(value));
  return Array.from(new Uint8Array(digest),b=>b.toString(16).padStart(2,"0")).join("");
}
const activeTokenWrites = new Set<Promise<Response>>();

interface PushNotificationActionEvent {
  data?: Record<string, unknown> | null;
  notification?: {
    data?: Record<string, unknown> | null;
    notification?: {
      data?: Record<string, unknown> | null;
    } | null;
  } | null;
}

function emptyAppPushState(): AppPushDeviceState {
  return {
    supported: isAndroidNativeApp(),
    platform: isAndroidNativeApp() ? "android" : "web",
    permission: isAndroidNativeApp() ? "prompt" : "unsupported",
    token: null,
    markets: [],
    synced: false,
    registrationStage: "idle",
    lastFailureStage: null,
    updatedAt: null,
    lastError: null,
    lastNotificationTitle: null
  };
}

function canUseStorage() {
  return typeof window !== "undefined" && typeof window.localStorage !== "undefined";
}

function normalizeAppPushMarkets(values: unknown): AppPushMarket[] {
  if (!Array.isArray(values)) return [];
  return Array.from(
    new Set(
      values
        .filter((item): item is string => typeof item === "string")
        .map((item) => (item.trim() === "global" ? "stocks" : item.trim()))
        .filter((item): item is AppPushMarket => item === "crypto" || item === "stocks")
    )
  );
}

function mergeAppPushMarkets(current: unknown, next: AppPushMarket) {
  return normalizeAppPushMarkets([...normalizeAppPushMarkets(current), next]);
}

export function isAndroidNativeApp() {
  return Capacitor.isNativePlatform() && Capacitor.getPlatform() === "android";
}

function isAppPushRegistrationStage(value: unknown): value is AppPushRegistrationStage {
  return (
    value === "idle" ||
    value === "checking_permission" ||
    value === "requesting_permission" ||
    value === "registering_device" ||
    value === "saving_token" ||
    value === "enabled" ||
    value === "denied" ||
    value === "failed"
  );
}

function inferRegistrationStage(parsed: Partial<AppPushDeviceState>) {
  if (isAppPushRegistrationStage(parsed.registrationStage)) return parsed.registrationStage;
  if (parsed.permission === "granted" && parsed.synced && parsed.token) return "enabled";
  if (parsed.permission === "denied") return "denied";
  if (parsed.lastError) return "failed";
  return "idle";
}

function normalizeStaleRegistrationStage(stage: AppPushRegistrationStage, updatedAt: string | null | undefined) {
  if (!activeAppPushStages.has(stage)) return stage;
  if (!updatedAt) return "failed";
  const updatedTime = new Date(updatedAt).getTime();
  if (!Number.isFinite(updatedTime)) return "failed";
  return Date.now() - updatedTime > appPushRegistrationTimeoutMs ? "failed" : stage;
}

export function readAppPushState(): AppPushDeviceState {
  if (!canUseStorage()) return emptyAppPushState();

  try {
    const isAndroidApp = isAndroidNativeApp();
    const raw = window.localStorage.getItem(appPushStorageKey);
    if (!raw) return emptyAppPushState();
    const parsed = JSON.parse(raw) as Partial<AppPushDeviceState>;
    if (parsed.ownerId && parsed.ownerId!==getSupabaseSession()?.userId) return emptyAppPushState();
    if (!isAndroidApp) {
      return {
        ...emptyAppPushState(),
        supported: false,
        platform: "web",
        permission: "unsupported",
        token: null,
        markets: [],
        synced: false,
        registrationStage: "idle",
        lastFailureStage: null,
        updatedAt: parsed.updatedAt ?? null,
        lastError: null,
        lastNotificationTitle: null
      };
    }

    const inferredStage = inferRegistrationStage(parsed);
    const registrationStage = normalizeStaleRegistrationStage(inferredStage, parsed.updatedAt);

    return {
      ...emptyAppPushState(),
      ...parsed,
      supported: true,
      platform: "android",
      permission: parsed.permission ?? "prompt",
      token: parsed.token ?? null,
      markets: normalizeAppPushMarkets(parsed.markets),
      synced: Boolean(parsed.synced && parsed.token),
      registrationStage,
      lastFailureStage:
        registrationStage === "failed"
          ? isAppPushRegistrationStage(parsed.lastFailureStage)
            ? parsed.lastFailureStage
            : activeAppPushStages.has(inferredStage)
              ? inferredStage
              : null
          : null,
      updatedAt: parsed.updatedAt ?? null,
      lastError: registrationStage === "failed" ? parsed.lastError ?? appPushTimeoutMessage : parsed.lastError ?? null,
      lastNotificationTitle: parsed.lastNotificationTitle ?? null
    };
  } catch {
    return emptyAppPushState();
  }
}

function writeAppPushState(next: AppPushDeviceState) {
  const sanitized = isAndroidNativeApp()
    ? next
    : {
        ...emptyAppPushState(),
        supported: false,
        platform: "web" as const,
        permission: "unsupported" as const,
        token: null,
        markets: [],
        synced: false,
        registrationStage: "idle" as const,
        lastFailureStage: null,
        updatedAt: next.updatedAt,
        lastError: next.lastError,
        lastNotificationTitle: null
      };
  if (!canUseStorage()) return sanitized;
  window.localStorage.setItem(appPushStorageKey, JSON.stringify(sanitized));
  window.dispatchEvent(new CustomEvent(appPushChangedEvent, { detail: sanitized }));
  return sanitized;
}

export function subscribeAppPushState(listener: (state: AppPushDeviceState) => void) {
  if (typeof window === "undefined") return () => {};
  const handler = () => listener(readAppPushState());
  window.addEventListener(appPushChangedEvent, handler);
  return () => window.removeEventListener(appPushChangedEvent, handler);
}

function createAndroidAppPushState(patch: Partial<AppPushDeviceState>): AppPushDeviceState {
  return {
    ...readAppPushState(),
    supported: true,
    platform: "android",
    updatedAt: new Date().toISOString(),
    ...patch
  };
}

function writeAndroidAppPushStage(stage: AppPushRegistrationStage, patch: Partial<AppPushDeviceState> = {}) {
  console.info("[app-push] registration stage", stage);
  return writeAppPushState(
    createAndroidAppPushState({
      registrationStage: stage,
      lastFailureStage: stage === "failed" ? patch.lastFailureStage ?? readAppPushState().lastFailureStage : null,
      lastError: stage === "failed" ? patch.lastError ?? appPushTimeoutMessage : patch.lastError ?? null,
      ...patch
    })
  );
}

function userFacingPushError(error: unknown) {
  if (error instanceof Error && error.message) return error.message;
  return "앱 푸시 알림 연결에 실패했습니다.";
}

function withAppPushTimeout<T>(promise: Promise<T>, stage: AppPushRegistrationStage, message = appPushTimeoutMessage) {
  let timeoutHandle: ReturnType<typeof setTimeout> | null = null;
  const timeoutPromise = new Promise<never>((_, reject) => {
    timeoutHandle = setTimeout(() => {
      console.warn("[app-push] registration stage timeout", { stage });
      reject(new Error(message));
    }, appPushRegistrationTimeoutMs);
  });

  return Promise.race([promise, timeoutPromise]).finally(() => {
    if (timeoutHandle) clearTimeout(timeoutHandle);
  });
}

async function loadPushNotifications() {
  if (!isAndroidNativeApp()) return null;
  const pushNotificationsModule = await import("@capacitor/push-notifications");
  return { plugin: pushNotificationsModule.PushNotifications };
}

type PushNotificationsPlugin = NonNullable<Awaited<ReturnType<typeof loadPushNotifications>>>["plugin"];

function pushActionData(event: PushNotificationActionEvent) {
  return {
    ...(event.notification?.notification?.data ?? {}),
    ...(event.notification?.data ?? {}),
    ...(event.data ?? {})
  };
}

function pushDebugValue(value: unknown) {
  return typeof value === "string" ? value.slice(0, 120) : undefined;
}

function pushActionDebugData(data: Record<string, unknown>) {
  return {
    type: pushDebugValue(data.type),
    alertKind: pushDebugValue(data.alertKind ?? data.alert_kind),
    market: pushDebugValue(data.market),
    symbol: pushDebugValue(data.symbol),
    targetPath: pushDebugValue(data.targetPath)
  };
}

async function waitForPushRegistration(PushNotifications: PushNotificationsPlugin) {
  return new Promise<string>((resolve, reject) => {
    let settled = false;
    let registrationHandle: { remove: () => Promise<void> } | null = null;
    let errorHandle: { remove: () => Promise<void> } | null = null;
    const timeoutHandle = setTimeout(() => {
      finish(() => reject(new Error("기기 푸시 연결 정보를 받지 못했습니다. 최신 앱으로 다시 설치한 뒤 시도해 주세요.")));
    }, appPushRegistrationTimeoutMs);

    function cleanup() {
      clearTimeout(timeoutHandle);
      void registrationHandle?.remove();
      void errorHandle?.remove();
    }

    function finish(callback: () => void) {
      if (settled) return;
      settled = true;
      cleanup();
      callback();
    }

    void (async () => {
      try {
        registrationHandle = await PushNotifications.addListener("registration", (registration) => {
          const value = typeof registration.value === "string" ? registration.value.trim() : "";
          console.info("[app-push] registration event received", { hasValue: Boolean(value) });
          finish(() => {
            if (value) resolve(value);
            else reject(new Error("기기 푸시 연결 정보를 받지 못했습니다. 최신 앱으로 다시 설치한 뒤 시도해 주세요."));
          });
        });
        if (settled) {
          void registrationHandle.remove();
          return;
        }
        errorHandle = await PushNotifications.addListener("registrationError", (error) => {
          console.warn("[app-push] registrationError event", error);
          finish(() => reject(new Error(appPushTimeoutMessage)));
        });
        if (settled) {
          void errorHandle.remove();
          return;
        }
        console.info("[app-push] register called");
        await PushNotifications.register();
      } catch (error) {
        console.warn("[app-push] registration call failed", error);
        finish(() => reject(error instanceof Error ? error : new Error("앱 푸시 알림 연결에 실패했습니다.")));
      }
    })();
  });
}

async function syncTokenToServer(token: string, preferences: AppPushPreferences, owner: string | undefined, generation: number) {
  const session = await getActiveSupabaseSession();
  if (!owner || session?.userId!==owner || !session.accessToken || generation!==registrationGeneration) {
    return { synced: false, error: "로그인 후 앱 푸시 알림을 계정에 연결할 수 있습니다.", markets: readAppPushState().markets };
  }

  const write = fetch("/api/push-tokens", {
    method: "POST", signal: AbortSignal.timeout(9000),
    headers: {
      Authorization: `Bearer ${session.accessToken}`,
      "Content-Type": "application/json"
    },
    body: JSON.stringify({
      token,
      platform: "android",
      appId: "com.staronlabs.chartradar",
      markets: preferences.allEventMarkets ? ["crypto","stocks"] : [preferences.market],
      ruleIds: preferences.ruleIds,
      ...(preferences.preserveRuleIds ? {} : { presets: preferences.presets ?? [] }),
      preserveRuleIds: preferences.preserveRuleIds === true,
      enabled: true
    })
  });

  activeTokenWrites.add(write);
  const response=await write.finally(()=>activeTokenWrites.delete(write));
  if (!response.ok) {
    const payload = (await response.json().catch(() => ({}))) as { error?: string };
    return { synced: false, error: payload.error ?? "앱 푸시 알림 연결에 실패했습니다.", markets: readAppPushState().markets };
  }

  const payload = (await response.json().catch(() => ({}))) as { markets?: unknown;radarBinding?:string };
  return { synced: true, binding:payload.radarBinding, error: null, markets: normalizeAppPushMarkets(payload.markets) };
}

async function ensureRadarPushChannel() {
  const pushNotifications = await loadPushNotifications();
  const PushNotifications = pushNotifications?.plugin;
  if (!PushNotifications) return;

  await PushNotifications.createChannel({
    id: radarPushChannelId,
    name: "차트 레이더 알림",
    description: "레이더 조건, 뉴스, 시장 변화 알림",
    importance: 4,
    visibility: 1,
    lights: true,
    lightColor: "#0284c7",
    vibration: true
  });
}

export async function registerAndroidAppPush(preferences: AppPushPreferences) {
  if (detaching) return readAppPushState();
  const owner=getSupabaseSession()?.userId, generation=registrationGeneration;
  let currentStage: AppPushRegistrationStage = "checking_permission";
  try {
    writeAndroidAppPushStage("checking_permission");
    const pushNotifications = await withAppPushTimeout(loadPushNotifications(), "checking_permission");
    const PushNotifications = pushNotifications?.plugin;
    if (!PushNotifications) {
      return writeAppPushState({
        ...emptyAppPushState(),
        permission: "unsupported",
        registrationStage: "failed",
        lastFailureStage: "checking_permission",
        lastError: "앱에서만 푸시 알림을 켤 수 있습니다."
      });
    }

    let permission = await withAppPushTimeout(PushNotifications.checkPermissions(), "checking_permission");

    if (permission.receive === "prompt" || permission.receive === "prompt-with-rationale") {
      currentStage = "requesting_permission";
      writeAndroidAppPushStage("requesting_permission", { permission: permission.receive });
      permission = await withAppPushTimeout(PushNotifications.requestPermissions(), "requesting_permission");
    }

    if (permission.receive !== "granted") {
      return writeAndroidAppPushStage("denied", {
        permission: permission.receive,
        token: null,
        synced: false,
        lastFailureStage: null,
        lastError: "알림 권한이 거부되었습니다. 휴대폰 설정에서 알림을 허용해주세요.",
      });
    }

    currentStage = "registering_device";
    writeAndroidAppPushStage("registering_device", { permission: "granted", synced: false });
    await withAppPushTimeout(ensureRadarPushChannel(), "registering_device");
    const token = await waitForPushRegistration(PushNotifications);

    if (owner!==getSupabaseSession()?.userId || generation!==registrationGeneration) return readAppPushState();
    const retired=localStorage.getItem(retiredTokenKey);
    if (retired && retired===await tokenFingerprint(token)) {
      await PushNotifications.unregister();
      throw new Error("이전 계정 기기 등록을 해제 중입니다. 잠시 후 다시 연결해 주세요.");
    }
    currentStage = "saving_token";
    writeAndroidAppPushStage("saving_token", { permission: "granted", token, ownerId:owner, synced: false });
    const syncResult = await withAppPushTimeout(syncTokenToServer(token, preferences, owner, generation), "saving_token");
    if (owner!==getSupabaseSession()?.userId || generation!==registrationGeneration) return readAppPushState();
    if (!syncResult.synced) {
      return writeAndroidAppPushStage("failed", {
        permission: "granted",
        token,
        synced: false,
        lastFailureStage: "saving_token",
        lastError: syncResult.error ?? "앱 푸시 알림 연결에 실패했습니다."
      });
    }

    if (Capacitor.isPluginAvailable("PushDeliveryGate")) {
      if (!syncResult.binding) throw new Error("기기 등록을 다시 확인해 주세요.");
      await pushGate.setReceiving({enabled:true,binding:syncResult.binding});
    }
    if (generation!==registrationGeneration) return readAppPushState();
    localStorage.removeItem(retiredTokenKey);
    return writeAndroidAppPushStage("enabled", {
      permission: "granted",
      token,
      radarBinding:syncResult.binding,
      markets: syncResult.markets.length > 0 ? syncResult.markets : mergeAppPushMarkets(readAppPushState().markets, preferences.market),
      synced: true,
      lastFailureStage: null,
      lastError: null,
      lastNotificationTitle: readAppPushState().lastNotificationTitle
    });
  } catch (error) {
    if (owner!==getSupabaseSession()?.userId || generation!==registrationGeneration) return readAppPushState();
    console.warn("[app-push] registration failed", { stage: currentStage, error });
    return writeAndroidAppPushStage("failed", {
      synced: false,
      lastFailureStage: currentStage,
      lastError: userFacingPushError(error)
    });
  }
}

export async function syncAndroidAppPushPreferences(preferences: AppPushPreferences) {
  if (!isAndroidNativeApp()) return readAppPushState();
  const state = readAppPushState();
  if (!state.supported || !state.token || state.permission !== "granted") return state;

  const owner=state.ownerId, generation=registrationGeneration;
  if (!owner || owner!==getSupabaseSession()?.userId) return emptyAppPushState();
  const syncResult = await syncTokenToServer(state.token, preferences, owner, generation);
  if (owner!==getSupabaseSession()?.userId || generation!==registrationGeneration) return readAppPushState();
  if (syncResult.synced && syncResult.binding && Capacitor.isPluginAvailable("PushDeliveryGate")) await pushGate.setReceiving({enabled:true,binding:syncResult.binding});
  return writeAppPushState({
    ...state,
    synced: syncResult.synced,
    radarBinding:syncResult.synced?syncResult.binding:state.radarBinding,
    markets: syncResult.synced ? (syncResult.markets.length > 0 ? syncResult.markets : mergeAppPushMarkets(state.markets, preferences.market)) : state.markets,
    registrationStage: syncResult.synced ? "enabled" : "failed",
    lastFailureStage: syncResult.synced ? null : "saving_token",
    lastError: syncResult.error,
    updatedAt: new Date().toISOString()
  });
}

if (typeof window!=="undefined" && isAndroidNativeApp()) {
  window.addEventListener("chartRadar.pushSessionOwner",event=>{
    const raw=window.localStorage.getItem(appPushStorageKey);
    if (!raw) return;
    let registration:Partial<AppPushDeviceState>;
    try {registration=JSON.parse(raw);} catch {return;}
    const owner=(event as CustomEvent<string|null>).detail;
    if (registration.ownerId && owner!==registration.ownerId) {
      registrationGeneration++;
      localStorage.removeItem("chartRadar.eventReceiptQueue.v1");
      if (Capacitor.isPluginAvailable("PushDeliveryGate")) void pushGate.setReceiving({enabled:false}).catch(()=>{});
      writeAppPushState(emptyAppPushState());
    }
  });
}
export async function detachAndroidPushForLogout(accessToken:string) {
  if (!isAndroidNativeApp()) return;
  detaching=true;
  registrationGeneration++;
  try {
    const state=readAppPushState();
    const hasGate=Capacitor.isPluginAvailable("PushDeliveryGate");
    if (hasGate) await pushGate.setReceiving({enabled:false});
    await Promise.allSettled(Array.from(activeTokenWrites));
    const native=await loadPushNotifications();
    if (state.token && accessToken) {
      try {
        const response=await fetch("/api/push-tokens",{method:"DELETE",signal:AbortSignal.timeout(5000),
          headers:{Authorization:"Bearer "+accessToken,"Content-Type":"application/json"},
          body:JSON.stringify({platform:"android",token:state.token})});
        if (!response.ok) throw new Error("push_unregister_failed");
      } catch (error) {
        if (!hasGate) throw error;
        localStorage.setItem(retiredTokenKey,await tokenFingerprint(state.token));
      }
    }
    if (native) await Promise.allSettled([native.plugin.unregister(),native.plugin.removeAllDeliveredNotifications()]);
    localStorage.removeItem(receiptQueueKey);
    writeAppPushState(emptyAppPushState());
  } finally {detaching=false;}
}
export async function disableAndroidAppPush() {
  if (!isAndroidNativeApp()) {
    return writeAppPushState({
      ...emptyAppPushState(),
      permission: "unsupported",
      lastError: "앱에서만 푸시 알림을 끌 수 있습니다."
    });
  }

  const state = readAppPushState();
  if (!state.token) return state;

  const session = await getActiveSupabaseSession();
  if (!session?.accessToken) throw new Error("로그인 후 앱 푸시 알림을 해제할 수 있습니다.");

  const response = await fetch("/api/push-tokens", {
    method: "DELETE",
    headers: {
      Authorization: `Bearer ${session.accessToken}`,
      "Content-Type": "application/json"
    },
    body: JSON.stringify({
      token: state.token,
      platform: "android"
    })
  });

  const payload = (await response.json().catch(() => ({}))) as { error?: string };
  if (!response.ok) throw new Error(payload.error ?? "앱 푸시 알림 해제에 실패했습니다.");

  const pushNotifications = await loadPushNotifications();
  await pushNotifications?.plugin.unregister();

  return writeAppPushState({
    ...emptyAppPushState(),
    supported: true,
    platform: "android",
    permission: "prompt",
    updatedAt: new Date().toISOString()
  });
}

export async function sendAndroidAppPushTest(kind: PushTestKind = "default") {
  if (!isAndroidNativeApp()) throw new Error("앱에서만 테스트 알림을 보낼 수 있습니다.");

  const session = await getActiveSupabaseSession();
  if (!session?.accessToken) throw new Error("로그인 후 테스트 알림을 보낼 수 있습니다.");

  const response = await fetch("/api/push-test", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${session.accessToken}`,
      "Content-Type": "application/json"
    },
    body: JSON.stringify({ kind, token: readAppPushState().token })
  });

  const payload = (await response.json().catch(() => ({}))) as { error?: string };
  if (!response.ok) throw new Error(payload.error ?? "테스트 알림 발송에 실패했습니다.");
  return payload;
}

const receiptQueueKey="chartRadar.eventReceiptQueue.v1";
type Receipt={id:string;receipt:string;owner:string;kind:"received"|"opened";observedAt:string};
function receipts():Receipt[] {
  try {
    const rows:Receipt[]=JSON.parse(localStorage.getItem(receiptQueueKey)??"[]");
    return rows.filter(row=>row && Date.now()-Date.parse(row.observedAt)<7*86400000).slice(-32);
  } catch {return [];}
}
let flushing:Promise<void>|null=null;
function flushReceipts() {
  if (!flushing) flushing=(async()=>{
    const session=await getActiveSupabaseSession();
    if (!session?.userId) return;
    for (const row of receipts().filter(item=>item.owner===session.userId)) {
      if (session.userId!==getSupabaseSession()?.userId) return;
      const response=await fetch("/api/event-alert-receipt",{method:"POST",keepalive:true,signal:AbortSignal.timeout(4000),
        headers:{Authorization:"Bearer "+session.accessToken,"Content-Type":"application/json"},
        body:JSON.stringify({id:row.id,receipt:row.receipt,kind:row.kind,observedAt:row.observedAt})});
      if (!response.ok && ![400,404].includes(response.status)) return;
      localStorage.setItem(receiptQueueKey,JSON.stringify(receipts().filter(item=>item.id!==row.id || item.kind!==row.kind || item.owner!==row.owner)));
    }
  })().catch(()=>{}).finally(()=>{flushing=null;});
  return flushing;
}
async function acknowledgeRadarNotice(data: Record<string, unknown> | undefined, kind: "received" | "opened") {
  if (!data || data.type !== "event_radar" || typeof data.noticeId !== "string" || typeof data.receipt !== "string") return;
  const owner=getSupabaseSession()?.userId;
  if (!owner || readAppPushState().ownerId!==owner) return;
  const rows=receipts().filter(row=>row.owner===owner);
  if (!rows.some(row=>row.id===data.noticeId && row.kind===kind)) {
    rows.push({id:data.noticeId,receipt:data.receipt,kind,owner,observedAt:new Date().toISOString()});
    localStorage.setItem(receiptQueueKey,JSON.stringify(rows.slice(-32)));
  }
  await flushReceipts();
}

export async function registerAppPushListeners() {
  const pushNotifications = await loadPushNotifications();
  const PushNotifications = pushNotifications?.plugin;
  if (!PushNotifications) return;
  if (pushListenersRegistered) return;
  pushListenersRegistered = true;
  const flush=()=>{void flushReceipts();};
  window.addEventListener("online",flush);
  window.addEventListener("focus",flush);
  flush();

  await PushNotifications.addListener("pushNotificationReceived", (notification) => {
    if (notification.data?.type==="event_radar" && (!readAppPushState().radarBinding || notification.data.binding!==readAppPushState().radarBinding)) return;
    void acknowledgeRadarNotice(notification.data, "received");
    writeAppPushState({
      ...readAppPushState(),
      lastNotificationTitle: notification.title ?? "차트 레이더 앱 알림",
      lastReceiptAt: new Date().toISOString(),
      updatedAt: new Date().toISOString()
    });
  });

  await PushNotifications.addListener("pushNotificationActionPerformed", async (event) => {
    const pushData = pushActionData(event as PushNotificationActionEvent);
    if (pushData?.type==="event_radar" && (!readAppPushState().radarBinding || pushData.binding!==readAppPushState().radarBinding)) return;
    if (pushData?.type==="event_radar") await Promise.race([acknowledgeRadarNotice(pushData,"opened"), new Promise(resolve=>setTimeout(resolve,1500))]);
    writeAppPushState({ ...readAppPushState(), lastReceiptAt: new Date().toISOString() });
    rememberPerpetualAlertContext(pushData);
    const targetPath = resolvePushTargetPath(pushData);
    console.info("[app-push] notification action performed", {
      targetPath,
      data: pushActionDebugData(pushData)
    });
    if (typeof window !== "undefined") window.location.assign(targetPath);
  });
}
