import { AuthHashRescue } from "@/components/AuthHashRescue";
import { PwaInstallPrompt } from "@/components/PwaInstallPrompt";
import { RadarAlertMonitor } from "@/components/RadarAlertMonitor";
import { SystemBarsThemeSync } from "@/components/SystemBarsThemeSync";
import { SupabaseAuthProvider } from "@/lib/useSupabaseAuth";

const initialClientBootScript = `
try {
  var root = document.documentElement;
  var capacitor = window.Capacitor;
  var isNativeApp = Boolean(
    (capacitor && typeof capacitor.isNativePlatform === "function" && capacitor.isNativePlatform()) ||
    window.androidBridge
  );
  if (isNativeApp) root.setAttribute("data-native-app", "true");
  localStorage.removeItem("chart-radar.theme");
  root.classList.remove("theme-light", "theme-system");
  root.classList.add("theme-dark");
  root.style.colorScheme = "dark";
  document.querySelectorAll('meta[name="theme-color"]').forEach(function(m) {
    m.setAttribute("content", "#0a0a0d");
  });
} catch (e) {
  document.documentElement.classList.add("theme-dark");
}
`;

export function AppShell({ children }: { children: React.ReactNode }) {
  return <>
    <script dangerouslySetInnerHTML={{ __html: initialClientBootScript }}/>
    <SupabaseAuthProvider>
      <AuthHashRescue />
      <SystemBarsThemeSync />
      <div className="app-shell"><div className="app-scroll-root">{children}</div></div>
      <RadarAlertMonitor />
      <PwaInstallPrompt />
    </SupabaseAuthProvider>
  </>;
}
