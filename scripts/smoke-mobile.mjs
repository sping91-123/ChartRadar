// 모바일 앱 출시 포장 파일을 빠르게 점검하는 로컬 스모크 테스트입니다.
import { existsSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";

const root = process.cwd();
const checks = [];

function pass(label, detail = "") {
  checks.push({ ok: true, label, detail });
}

function fail(label, detail = "") {
  checks.push({ ok: false, label, detail });
}

function expectFile(relativePath, label, minBytes = 1) {
  const absolutePath = join(root, relativePath);
  if (!existsSync(absolutePath)) {
    fail(label, `${relativePath} 파일이 없습니다.`);
    return null;
  }

  const size = statSync(absolutePath).size;
  if (size < minBytes) {
    fail(label, `${relativePath} 파일 크기가 너무 작습니다. 현재 ${size} bytes입니다.`);
    return null;
  }

  pass(label, `${relativePath} ${size} bytes`);
  return absolutePath;
}

function readText(relativePath) {
  const absolutePath = join(root, relativePath);
  return existsSync(absolutePath) ? readFileSync(absolutePath, "utf8") : "";
}

function readPngSize(relativePath) {
  const absolutePath = join(root, relativePath);
  if (!existsSync(absolutePath)) return null;

  const buffer = readFileSync(absolutePath);
  const pngSignature = "89504e470d0a1a0a";
  if (buffer.subarray(0, 8).toString("hex") !== pngSignature) return null;

  return {
    width: buffer.readUInt32BE(16),
    height: buffer.readUInt32BE(20)
  };
}

expectFile("public/brand/chart-radar-icon.png", "앱 아이콘 원본", 100000);
expectFile("public/brand/chart-radar-mark.png", "브랜드 마크", 10000);
expectFile("public/offline.html", "오프라인 안내 화면", 500);
expectFile("public/sw.js", "PWA 서비스 워커", 500);
expectFile("mobile-shell/index.html", "Capacitor 모바일 shell", 500);
expectFile("src/app/manifest.ts", "PWA manifest 소스", 500);
expectFile("capacitor.config.ts", "Capacitor 설정", 200);
expectFile("android/app/src/main/res/drawable/ic_stat_chart_radar.xml", "Android 푸시 알림 아이콘", 200);
expectFile("supabase/legacy-migrations/20260519_push_tokens.sql", "보관된 앱 푸시 토큰 마이그레이션", 500);
expectFile("supabase/legacy-migrations/20260519_android_push_platform_guard.sql", "보관된 앱 푸시 플랫폼 가드 마이그레이션", 500);

const iconSize = readPngSize("public/brand/chart-radar-icon.png");
if (!iconSize) {
  fail("앱 아이콘 PNG 형식", "chart-radar-icon.png가 PNG로 읽히지 않습니다.");
} else if (iconSize.width !== 1024 || iconSize.height !== 1024) {
  fail("앱 아이콘 크기", `1024x1024가 필요합니다. 현재 ${iconSize.width}x${iconSize.height}입니다.`);
} else {
  pass("앱 아이콘 크기", "1024x1024");
}

const manifestSource = readText("src/app/manifest.ts");
if (
  manifestSource.includes('name: "차트 레이더"') &&
  manifestSource.includes('name: "사건 피드"') &&
  manifestSource.includes('name: "관심 종목"') && manifestSource.includes('name: "알림함"') &&
  manifestSource.includes("/brand/chart-radar-icon.png")
) {
  pass("manifest 브랜드 연결", "한글 앱 이름과 사건 메뉴과 앱 아이콘을 포함합니다.");
} else {
  fail("manifest 브랜드 연결", "한글 앱 이름과 사건 메뉴 또는 앱 아이콘 경로가 빠져 있습니다.");
}

const serviceWorker = readText("public/sw.js");
if (serviceWorker.includes('const CACHE_NAME = "chart-radar-shell-v7"') && serviceWorker.includes("/offline.html")) {
  pass("서비스 워커 오프라인 fallback", "최신 브랜드 캐시와 offline 화면을 포함합니다.");
} else {
  fail("서비스 워커 오프라인 fallback", "최신 브랜드 캐시 이름 또는 /offline.html이 빠져 있습니다.");
}

if (serviceWorker.includes('"/global"')) {
  pass("서비스 워커 글로벌 경로 캐시", "글로벌 레이더 시작 경로를 캐시에 포함합니다.");
} else {
  fail("서비스 워커 글로벌 경로 캐시", "글로벌 레이더 시작 경로가 캐시에 없습니다.");
}

const offlineHtml = readText("public/offline.html");
if (offlineHtml.includes("차트 레이더") && offlineHtml.includes('href="/"')) {
  pass("오프라인 화면 복귀 링크", "차트 레이더 문구와 홈 복귀 링크를 포함합니다.");
} else {
  fail("오프라인 화면 복귀 링크", "차트 레이더 문구 또는 홈 복귀 링크가 빠져 있습니다.");
}

const capacitorConfig = readText("capacitor.config.ts");
if (
  capacitorConfig.includes('appId: "com.staronlabs.chartradar"') &&
  capacitorConfig.includes('appName: "차트 레이더"') &&
  capacitorConfig.includes('webDir: "mobile-shell"') &&
  capacitorConfig.includes("PushNotifications")
) {
  pass("Capacitor 앱 식별자", "앱 ID, 앱 이름, webDir, 푸시 플러그인이 연결되어 있습니다.");
} else {
  fail("Capacitor 앱 식별자", "appId, appName, webDir, PushNotifications 중 하나가 예상값과 다릅니다.");
}

const packageJson = readText("package.json");
if (packageJson.includes('"@capacitor/push-notifications"')) {
  pass("Capacitor 푸시 의존성", "@capacitor/push-notifications가 설치되어 있습니다.");
} else {
  fail("Capacitor 푸시 의존성", "@capacitor/push-notifications가 package.json에 없습니다.");
}

if (packageJson.includes('"@capawesome/capacitor-google-sign-in"')) {
  pass("Capacitor Google Sign-In 의존성", "@capawesome/capacitor-google-sign-in이 설치되어 있습니다.");
} else {
  fail("Capacitor Google Sign-In 의존성", "@capawesome/capacitor-google-sign-in이 package.json에 없습니다.");
}

const appPush = readText("src/lib/appPush.ts");
if (
  appPush.includes("Capacitor.isNativePlatform()") &&
  appPush.includes('Capacitor.getPlatform() === "android"') &&
  appPush.includes('if (!isAndroidNativeApp()) return null;')
) {
  pass("Android 앱 푸시 환경 가드", "일반 웹브라우저에서는 PushNotifications 플러그인을 로드하지 않습니다.");
} else {
  fail("Android 앱 푸시 환경 가드", "Android 앱 환경 감지 또는 PushNotifications 로드 가드가 빠져 있습니다.");
}

const nativeGoogleSignIn = readText("src/lib/nativeGoogleSignIn.ts");
if (
  nativeGoogleSignIn.includes("@capawesome/capacitor-google-sign-in") &&
  nativeGoogleSignIn.includes("GoogleSignIn.signIn") &&
  nativeGoogleSignIn.includes("exchangeGoogleIdToken")
) {
  pass("Android 네이티브 Google 로그인", "네이티브 ID token을 Supabase 세션으로 교환합니다.");
} else {
  fail("Android 네이티브 Google 로그인", "GoogleSignIn.signIn 또는 Supabase id_token 교환이 빠져 있습니다.");
}

const pushPlatformGuard = readText("supabase/legacy-migrations/20260519_android_push_platform_guard.sql");
if (
  pushPlatformGuard.includes("push_tokens_provider_platform_check") &&
  pushPlatformGuard.includes("platform = 'android' and provider = 'fcm'") &&
  pushPlatformGuard.includes("push_tokens_android_fcm_enabled_idx")
) {
  pass("Android FCM 토큰 DB 구분", "platform/provider 제약과 Android FCM 조회 인덱스를 포함합니다.");
} else {
  fail("Android FCM 토큰 DB 구분", "platform/provider 제약 또는 Android FCM 인덱스가 빠져 있습니다.");
}

const androidManifest = readText("android/app/src/main/AndroidManifest.xml");
if (
  androidManifest.includes("android.permission.POST_NOTIFICATIONS") &&
  androidManifest.includes("com.google.firebase.messaging.default_notification_channel_id") &&
  androidManifest.includes("@drawable/ic_stat_chart_radar")
) {
  pass("Android 푸시 Manifest", "Android 13 권한, 기본 채널, 알림 아이콘이 연결되어 있습니다.");
} else {
  fail("Android 푸시 Manifest", "POST_NOTIFICATIONS, 기본 채널, 알림 아이콘 중 하나가 빠져 있습니다.");
}

const androidBuildGradle = readText("android/app/build.gradle");
if (androidBuildGradle.includes("google-services.json") && androidBuildGradle.includes("com.google.gms.google-services")) {
  pass("Firebase 설정 연결", "google-services.json이 있으면 Google Services 플러그인이 적용됩니다.");
} else {
  fail("Firebase 설정 연결", "Android 빌드가 google-services.json과 Google Services 플러그인을 확인하지 않습니다.");
}

const mobileShell = readText("mobile-shell/index.html");
if (mobileShell.includes("차트 레이더") && mobileShell.includes("CAPACITOR_SERVER_URL")) {
  pass("모바일 shell 안내", "차트 레이더와 CAPACITOR_SERVER_URL 안내를 포함합니다.");
} else {
  fail("모바일 shell 안내", "모바일 shell에 앱 이름 또는 서버 URL 안내가 빠져 있습니다.");
}

const androidStrings = readText("android/app/src/main/res/values/strings.xml");
if (
  androidStrings.includes('<string name="app_name">차트 레이더</string>') &&
  androidStrings.includes('<string name="title_activity_main">차트 레이더</string>')
) {
  pass("Android 런처 이름", "설치 아이콘과 메인 화면 이름을 차트 레이더로 표시합니다.");
} else {
  fail("Android 런처 이름", "app_name 또는 title_activity_main이 차트 레이더와 다릅니다.");
}

const marketSwitcher = readText("src/components/HeaderMarketSwitcher.tsx");
if (
  marketSwitcher.includes('label: "코인 레이더"') &&
  marketSwitcher.includes('label: "글로벌 레이더"') &&
  !marketSwitcher.includes('label: "Coin Radar"') &&
  !marketSwitcher.includes('label: "Global Radar"')
) {
  pass("시장 전환 이름", "코인 레이더와 글로벌 레이더를 한글로 표시합니다.");
} else {
  fail("시장 전환 이름", "시장 전환 메뉴에 영문 Radar 이름이 남아 있습니다.");
}

const rootLayout = readText("src/app/layout.tsx");
const pwaPrompt = readText("src/components/PwaInstallPrompt.tsx");
if (rootLayout.includes('import { PwaInstallPrompt }') && rootLayout.includes("<PwaInstallPrompt />")) {
  pass("PWA prompt root 연결", "root layout이 설치 안내를 렌더링합니다.");
} else {
  fail("PWA prompt root 연결", "root layout import 또는 render가 빠져 있습니다.");
}

if (!rootLayout.includes("maximumScale") && rootLayout.includes('viewportFit: "cover"')) {
  pass("모바일 화면 확대 허용", "maximumScale 제한 없이 safe-area viewport를 사용합니다.");
} else {
  fail("모바일 화면 확대 허용", "viewport 확대 제한이 남아 있거나 viewportFit이 빠졌습니다.");
}

if (
  pwaPrompt.includes("Capacitor.isNativePlatform()") &&
  pwaPrompt.includes('document.readyState === "complete"') &&
  pwaPrompt.includes('navigator.serviceWorker.register("/sw.js")') &&
  pwaPrompt.includes('bottom-[calc(env(safe-area-inset-bottom)+5.5rem)]')
) {
  pass("PWA web-only 등록과 safe area", "native guard, 즉시 등록, safe-area 위치를 포함합니다.");
} else {
  fail("PWA web-only 등록과 safe area", "native guard, readyState 등록, safe-area 중 하나가 빠졌습니다.");
}

const pullToRefresh = readText("src/components/PullToRefresh.tsx");
const homeDecisionFlow = readText("src/components/coin/HomePerpetualDecisionFlow.tsx");
const majorsApp = readText("src/components/MajorsApp.tsx");
if (
  pullToRefresh.includes('document.querySelector<HTMLElement>(".app-scroll-root")') &&
  pullToRefresh.includes('touchmove", onTouchMove, { passive: false }') &&
  pullToRefresh.includes("[role='dialog'][aria-modal='true']") &&
  pullToRefresh.includes('"[role=\'img\']"') &&
  pullToRefresh.includes('aria-live="polite"')
) {
  pass("모바일 당겨서 새로고침 제스처 안전장치", "실제 스크롤 루트, 비수동 move, dialog·차트 제외, 상태 안내를 포함합니다.");
} else {
  fail("모바일 당겨서 새로고침 제스처 안전장치", "스크롤 루트, 제스처 제외 또는 접근성 상태가 빠져 있습니다.");
}

if (
  homeDecisionFlow.includes("<PullToRefresh>") &&
  homeDecisionFlow.includes("usePullToRefreshRegistration(refreshFromPull)") &&
  majorsApp.includes("<PullToRefresh enabled={pullRefreshEnabled}>")
) {
  pass("코인 핵심 화면 당겨서 새로고침 연결", "Home과 BTC·ETH 상세 화면이 실제 client refetch handler에 연결됩니다.");
} else {
  fail("코인 핵심 화면 당겨서 새로고침 연결", "Home 또는 BTC·ETH 상세 화면의 refresh 연결이 빠져 있습니다.");
}

const failures = checks.filter((check) => !check.ok);
for (const check of checks) {
  const mark = check.ok ? "PASS" : "FAIL";
  console.log(`${mark.padEnd(4)} ${check.label}${check.detail ? ` - ${check.detail}` : ""}`);
}

if (failures.length > 0) {
  console.error(`\n${failures.length}개 모바일 출시 항목을 다시 확인해야 합니다.`);
  process.exit(1);
}

console.log("\n모바일/PWA 출시 포장 파일이 기본 점검을 통과했습니다.");
