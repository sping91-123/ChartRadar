// Firebase Cloud Messaging HTTP v1 발송을 위한 최소 서버 유틸입니다.
import { createSign } from "node:crypto";

interface FirebaseServiceAccount {
  project_id?: string;
  client_email?: string;
  private_key?: string;
}

interface FcmMessageParams {
  token: string;
  title: string;
  body: string;
  data?: Record<string, string>;
  dataOnly?: boolean;
  channelId?: string;
  tag?: string;
  ttlSeconds?: number;
}

let cachedAccessToken: { value: string; expiresAt: number } | null = null;
let accessTokenRequest: Promise<string> | null = null;
const FIREBASE_REQUEST_TIMEOUT_MS = 15_000;

function base64Url(value: string) {
  return Buffer.from(value)
    .toString("base64")
    .replace(/=/g, "")
    .replace(/\+/g, "-")
    .replace(/\//g, "_");
}

function getFirebaseServiceAccount(): Required<FirebaseServiceAccount> | null {
  const rawJson = process.env.FIREBASE_SERVICE_ACCOUNT_JSON;
  if (rawJson) {
    try {
      const parsed = JSON.parse(rawJson) as FirebaseServiceAccount;
      if (parsed.project_id && parsed.client_email && parsed.private_key) {
        return {
          project_id: parsed.project_id,
          client_email: parsed.client_email,
          private_key: parsed.private_key
        };
      }
    } catch {
      return null;
    }
  }

  const projectId = process.env.FIREBASE_PROJECT_ID;
  const clientEmail = process.env.FIREBASE_CLIENT_EMAIL;
  const privateKey = process.env.FIREBASE_PRIVATE_KEY?.replace(/\\n/g, "\n");
  if (!projectId || !clientEmail || !privateKey) return null;

  return {
    project_id: projectId,
    client_email: clientEmail,
    private_key: privateKey
  };
}

export function isFirebaseMessagingConfigured() {
  return Boolean(getFirebaseServiceAccount());
}

async function requestFirebaseAccessToken(serviceAccount = getFirebaseServiceAccount(), cache = true) {
  const now = Math.floor(Date.now() / 1000);
  if (!serviceAccount) throw new Error("Firebase 서비스 계정 환경변수가 설정되지 않았습니다.");

  const header = base64Url(JSON.stringify({ alg: "RS256", typ: "JWT" }));
  const claims = base64Url(
    JSON.stringify({
      iss: serviceAccount.client_email,
      scope: "https://www.googleapis.com/auth/firebase.messaging",
      aud: "https://oauth2.googleapis.com/token",
      iat: now,
      exp: now + 3600
    })
  );
  const unsignedJwt = `${header}.${claims}`;
  const signature = createSign("RSA-SHA256").update(unsignedJwt).sign(serviceAccount.private_key, "base64url");
  const assertion = `${unsignedJwt}.${signature}`;

  const response = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer",
      assertion
    }),
    cache: "no-store",
    signal: AbortSignal.timeout(FIREBASE_REQUEST_TIMEOUT_MS)
  });

  if (!response.ok) throw new Error("Firebase access token 발급에 실패했습니다.");
  const payload = (await response.json()) as { access_token?: string; expires_in?: number };
  if (!payload.access_token) throw new Error("Firebase access token 응답이 올바르지 않습니다.");

  if (cache) cachedAccessToken = {
    value: payload.access_token,
    expiresAt: now + (payload.expires_in ?? 3600)
  };
  return payload.access_token;
}

async function getFirebaseAccessToken() {
  const now = Math.floor(Date.now() / 1000);
  if (cachedAccessToken && cachedAccessToken.expiresAt - 60 > now) return cachedAccessToken.value;
  if (!accessTokenRequest) {
    accessTokenRequest = requestFirebaseAccessToken().finally(() => {
      accessTokenRequest = null;
    });
  }
  return accessTokenRequest;
}

export function fcmPayload(params: FcmMessageParams) {
  const notification = { title: params.title, body: params.body };
  return {
    message: {
      token: params.token,
      ...(params.dataOnly ? {} : { notification }),
      data: params.dataOnly ? { ...params.data, ...notification } : params.data ?? {},
      android: {
        priority: "HIGH",
        ...(params.ttlSeconds !== undefined ? { ttl: `${Math.max(0, Math.min(86400, Math.floor(params.ttlSeconds)))}s` } : {}),
        ...(params.dataOnly ? {} : {
          notification: {
            channel_id: params.channelId ?? "radar-alerts",
            icon: "ic_stat_chart_radar",
            color: "#0284c7",
            click_action: "OPEN_ALERTS",
            ...(params.tag ? { tag: params.tag } : {})
          }
        })
      }
    }
  };
}

export function fcmRetrySeconds(retryAfter:string|null,now=Date.now()) {
  const seconds=retryAfter && /^\d+$/.test(retryAfter)?Number(retryAfter):Math.ceil((Date.parse(retryAfter??"")-now)/1000);
  return Number.isFinite(seconds)?Math.max(0,seconds):60;
}

export async function sendFcmMessage(params: FcmMessageParams, dedicatedAccount?: Required<FirebaseServiceAccount>) {
  const serviceAccount = dedicatedAccount ?? getFirebaseServiceAccount();
  if (!serviceAccount) throw new Error("Firebase 서비스 계정 환경변수가 설정되지 않았습니다.");

  let accessToken: string;
  try { accessToken = dedicatedAccount ? await requestFirebaseAccessToken(dedicatedAccount, false) : await getFirebaseAccessToken(); }
  catch {
    console.warn("[fcm] authorization unavailable", { code: "AUTH_UNAVAILABLE" });
    throw new Error("FCM authorization unavailable");
  }
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), FIREBASE_REQUEST_TIMEOUT_MS);
  let response: Response;
  try {
    response = await fetch(`https://fcm.googleapis.com/v1/projects/${serviceAccount.project_id}/messages:send`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${accessToken}`,
        "Content-Type": "application/json"
      },
      body: JSON.stringify(fcmPayload(params)),
      cache: "no-store",
      signal: controller.signal
    });
  } catch {
    const code = controller.signal.aborted ? "REQUEST_TIMEOUT" : "TRANSPORT_ERROR";
    console.warn("[fcm] transport failed", { code });
    throw new Error("FCM " + code);
  } finally {
    clearTimeout(timeout);
  }

  if (!response.ok) {
    const text = await response.text();
    // Provider responses may contain identifiers. Log only fixed error codes, never raw text or tokens.
    const allowedCodes = new Set(["UNREGISTERED", "INVALID_ARGUMENT", "SENDER_ID_MISMATCH", "QUOTA_EXCEEDED", "UNAVAILABLE", "INTERNAL", "THIRD_PARTY_AUTH_ERROR", "UNAUTHENTICATED", "PERMISSION_DENIED", "NOT_FOUND", "RESOURCE_EXHAUSTED"]);
    let code = "UNKNOWN";
    try {
      const error = (JSON.parse(text) as { error?: { status?: string; details?: Array<{ errorCode?: string }> } }).error;
      const providerCode = error?.details?.find(detail => allowedCodes.has(detail.errorCode ?? ""))?.errorCode;
      code = providerCode ?? (allowedCodes.has(error?.status ?? "") ? error!.status! : "UNKNOWN");
    } catch { /* Keep malformed or unrecognized provider text out of logs. */ }
    console.warn("[fcm] delivery rejected", { httpStatus: response.status, code });
    const retrySeconds=fcmRetrySeconds(response.headers.get("retry-after"));
    throw Object.assign(new Error("FCM HTTP " + response.status + " " + code), {
      httpStatus:response.status, providerCode:code, retrySeconds
    });
  }

  return (await response.json()) as { name?: string };
}
