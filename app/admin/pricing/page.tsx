import { Suspense } from "react";
import { connection } from "next/server";
import { nowCT, ymd } from "@/lib/domain/calendar";
import LenderPricing from "./LenderPricing";

export const metadata = { title: "TPO Layer · Lender pricing settings" };

async function Body() {
  await connection();
  return <LenderPricing initialDay={ymd(nowCT().day)} />;
}
export default function Page() {
  return <Suspense fallback={<main className="wrap"><h1>Lender pricing settings</h1><p className="sub">Loading…</p></main>}><Body /></Suspense>;
}
