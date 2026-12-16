import { Suspense } from "react";
import { connection } from "next/server";
import { getLos } from "@/lib/los";
import { MOCK_PARTNER, MOCK_SETTINGS } from "@/lib/los/mockEncompass";
import { nowCT, ymd } from "@/lib/domain/calendar";
import Pipeline from "./pipeline/Pipeline";

async function PipelineData() {
  await connection(); // pipeline is live data: render per request
  const loans = await getLos().listLoans();
  const now = nowCT();
  return <Pipeline loans={loans} settings={MOCK_SETTINGS} partner={MOCK_PARTNER} initialNow={{ day: ymd(now.day), mins: now.mins }} />;
}

export default function Page() {
  return (
    <Suspense fallback={<main className="wrap"><h1>Pipeline</h1><p className="sub">Loading loans…</p></main>}>
      <PipelineData />
    </Suspense>
  );
}
