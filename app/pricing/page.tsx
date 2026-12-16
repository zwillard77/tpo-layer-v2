import { Suspense } from "react";
import { connection } from "next/server";
import { nowCT, ymd } from "@/lib/domain/calendar";
import QuickPricer from "./QuickPricer";

export const metadata = { title: "TPO Layer · Quick Pricer" };

async function Body() {
  await connection();
  return <QuickPricer initialDay={ymd(nowCT().day)} />;
}
export default function Page() {
  return <Suspense fallback={<main className="wrap"><h1>Quick Pricer</h1><p className="sub">Loading…</p></main>}><Body /></Suspense>;
}
