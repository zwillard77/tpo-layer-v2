/**
 * GET /api/health: is TPO Layer healthy? Used by the uptime monitor and `npm run health`.
 * Answers 200 when the app works (even with warnings), 503 when brokers can't use it.
 */
import { connection } from "next/server";
import { getSyncEngine } from "@/lib/los/runtime";
import { healthReport } from "@/lib/ops/health";
import { lastChecked } from "@/lib/ops/events";

export async function GET() {
  await connection(); // always check live, never cached
  const report = await healthReport(getSyncEngine(), { lastCheck: lastChecked(), now: Date.now() });
  return Response.json(report, { status: report.status === "down" ? 503 : 200, headers: { "Cache-Control": "no-store" } });
}
