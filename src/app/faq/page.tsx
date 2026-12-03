// 설정 패널에서 분리된 고객지원용 FAQ 페이지입니다.
import type { Metadata } from "next";
import Link from "next/link";
import { Bell, CreditCard, HelpCircle, ShieldCheck, Sparkles } from "lucide-react";
import { AppFooter } from "@/components/AppFooter";
import { Header } from "@/components/Header";
import { HistoryBackButton } from "@/components/HistoryBackButton";

export const metadata: Metadata = {
  title: "자주 묻는 질문",
  description: "관심 종목의 사건, 정정, 차트, 알림과 구독 안내"
};

const faqItems = [
  {
    icon: ShieldCheck,
    question: "관심 종목에서 무엇을 확인할 수 있나요?",
    answer:
      "종목을 저장하면 지원하는 거래소 공지·프로젝트 발표·기업 공시를 모아 봅니다. 사건 상세에서 원문 게시 시각, 최초 감지 시각, 후속 발표와 정정을 확인할 수 있습니다."
  },
  {
    icon: HelpCircle,
    question: "사건 차트의 가격과 표식은 어떤 의미인가요?",
    answer:
      "표식은 사건의 기준 시점을 가리킵니다. 거래소·거래쌍·집계 구간은 차트에 표시합니다. 사건 전후에 관측한 가격은 여러 요인의 영향을 받으며, 자료가 없는 구간은 미확보로 표시합니다."
  },
  {
    icon: Sparkles,
    question: "Pro에서는 무엇이 더 열리나요?",
    answer:
      "무료는 관심 종목 2개와 종목별 최근 사건 3건, 그중 한 종목의 중요 공식 사건 알림을 제공합니다. 차트레이더 Pro는 코인과 주식을 합쳐 10개까지 저장하고 종목별 최근 사건 최대 50건, 세부 알림과 가격 이력을 확인합니다. 기존 유료 구독자도 사건 Pro를 이용할 수 있습니다."
  },
  {
    icon: Bell,
    question: "사건 알림과 기존 가격 조건 알림은 어떻게 다른가요?",
    answer:
      "사건 알림은 관심 종목에 설정한 유형과 중요도의 공식 발표가 있을 때 보냅니다. 알림을 누르면 해당 사건이 열립니다. 가격 조건 알림은 지정한 시세 조건을 검사하며, 기존 상품의 조건 20개는 이 가격 감시의 한도입니다."
  },
  {
    icon: CreditCard,
    question: "결제와 환불은 어디서 확인하나요?",
    answer:
      "구독 관리는 결제한 스토어 또는 결제 화면에서 확인합니다. 해지와 환불 기준은 별도 안내 페이지에서 확인할 수 있습니다."
  }
];

export default function FaqPage() {
  return (
    <main className="min-h-screen px-4 pb-10">
      <div className="mx-auto flex w-full max-w-4xl flex-col gap-5">
        <Header />
        <HistoryBackButton className="w-fit" />

        <section className="border-y border-surface-line py-5">
          <div className="flex items-start gap-3">
            <div className="grid h-10 w-10 shrink-0 place-items-center text-accent-blue">
              <HelpCircle size={20} aria-hidden />
            </div>
            <div>
              <h1 className="text-2xl font-black text-white">자주 묻는 질문</h1>
              <p className="mt-2 text-sm leading-6 text-slate-400 [word-break:keep-all]">
                차트 레이더를 사용할 때 자주 확인하는 서비스 성격, 데이터 기준, Pro와 결제 안내를 모았습니다.
              </p>
            </div>
          </div>

          <div className="mt-6 divide-y divide-surface-line border-y border-surface-line">
            {faqItems.map(({ icon: Icon, question, answer }) => (
              <section key={question} className="py-4">
                <div className="flex items-start gap-3">
                  <Icon className="mt-0.5 shrink-0 text-accent-blue" size={18} aria-hidden />
                  <div>
                    <h2 className="text-base font-black text-white">{question}</h2>
                    <p className="mt-2 text-sm leading-7 text-slate-400 [word-break:keep-all]">{answer}</p>
                  </div>
                </div>
              </section>
            ))}
          </div>
        </section>

        <section className="grid gap-3 border-y border-white/10 py-4 text-sm leading-6 text-slate-300 sm:grid-cols-3">
          <Link href="/?view=coverage" className="font-bold hover:text-white">종목별 지원 범위와 출처</Link>
          <Link href="/pro" className="font-bold hover:text-white">상품별 사건 알림과 가격</Link>
          <Link href="/terms" className="font-bold hover:text-white">
            이용약관
          </Link>
          <Link href="/privacy" className="font-bold hover:text-white">
            개인정보 처리방침
          </Link>
          <Link href="/refund" className="font-bold hover:text-white">
            구독 해지·환불 안내
          </Link>
        </section>

        <AppFooter />
      </div>
    </main>
  );
}
