// PWA 설치와 앱 아이콘 정보를 제공하는 매니페스트입니다.
import type { MetadataRoute } from "next";

const icon = "/brand/chart-radar-icon.png";

export default function manifest(): MetadataRoute.Manifest {
  return {
    id: "/",
    name: "차트 레이더",
    short_name: "차트 레이더",
    description: "관심 종목의 사건과 공시, 알림, 가격 흐름을 추적합니다.",
    start_url: "/?source=pwa",
    scope: "/",
    display: "standalone",
    orientation: "portrait",
    background_color: "#0a0a0d",
    theme_color: "#0a0a0d",
    categories: ["finance", "productivity", "education"],
    lang: "ko-KR",
    shortcuts: [
      {name: "사건 피드",url:"/"},
      {name: "관심 종목",url:"/?view=assets"},
      {name: "알림함",url:"/?view=alerts"}
    ],
    icons: [
      { src: icon, sizes: "1024x1024", type: "image/png", purpose: "any" },
      { src: icon, sizes: "1024x1024", type: "image/png", purpose: "maskable" }
    ]
  };
}
