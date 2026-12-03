import type { AppProps } from "next/app";
import Head from "next/head";
import { AppShell } from "@/components/AppShell";
import "@/app/globals.css";

export default function PublicApp({ Component, pageProps }: AppProps) {
  return <>
    <Head>
      <meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover"/>
      <meta name="theme-color" content="#0a0a0d"/>
      <link rel="icon" href="/brand/chart-radar-icon.png"/>
    </Head>
    <AppShell><Component {...pageProps}/></AppShell>
  </>;
}
