// 전역 메타데이터와 테마 초기화를 담당하는 루트 레이아웃.
import type { Metadata, Viewport } from "next";
import { AppShell } from "@/components/AppShell";
import { getSiteUrlWithLocalFallback } from "@/lib/siteUrl";
import "./globals.css";

const siteUrl = getSiteUrlWithLocalFallback();
const appIcon = "/brand/chart-radar-icon.png";

export const metadata: Metadata = {
  metadataBase: new URL(siteUrl),
  manifest: "/manifest.webmanifest",
  title: {
    default: "차트 레이더",
    template: "%s | 차트 레이더"
  },
  description: "관심 종목의 공식 발표와 정정을 확인하고 사건 시점의 차트와 시장 반응을 추적하세요.",
  applicationName: "차트 레이더",
  keywords: [
    "Chart Radar",
    "차트 레이더",
    "코인 분석",
    "글로벌 시장 분석",
    "미국주식 분석",
    "미국주식",
    "ETF",
    "기업 공시",
    "사건 알림",
    "가격 차트"
  ],
  openGraph: {
    title: "차트 레이더",
    description: "관심 종목의 공식 발표와 정정을 확인하고 사건 시점의 차트와 시장 반응을 추적하세요.",
    type: "website",
    locale: "ko_KR",
    images: [{ url: appIcon, width: 1024, height: 1024, alt: "차트 레이더 앱 아이콘" }]
  },
  robots: {
    index: true,
    follow: true
  },
  twitter: {
    card: "summary_large_image",
    title: "차트 레이더",
    description: "관심 종목의 공식 발표와 정정을 확인하고 사건 시점의 차트와 시장 반응을 추적하세요.",
    images: [appIcon]
  },
  appleWebApp: {
    capable: true,
    title: "차트 레이더",
    statusBarStyle: "black-translucent"
  },
  formatDetection: {
    telephone: false
  },
  icons: {
    icon: appIcon,
    apple: appIcon
  }
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
  themeColor: [
    { media: "(prefers-color-scheme: dark)", color: "#0a0a0d" },
    { media: "(prefers-color-scheme: light)", color: "#0a0a0d" }
  ]
};

export default function RootLayout({
  children
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="ko" suppressHydrationWarning>
      <body>
        <AppShell>{children}</AppShell>
      </body>
    </html>
  );
}
