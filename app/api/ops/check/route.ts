/**
 * GET /api/ops/check: the background check Vercel runs every 5 minutes (vercel.json → crons).
 *  1. Retries changes waiting to reach Encompass and pulls Encompass changes (sync engine tick).
 *  2. Works out the business alerts and sends the ones that are new or due again.
 * On staging and production only Vercel may call it: it must send the CRON_SECRET (Vercel does this itself).
 */
import { connection } from "next/server";
import { appEnv } from "@/lib/config/env";
import { getSyncEngine } from "@/lib/los/runtime";
import { dueToSend, evaluateAlerts } from "@/lib/ops/alerts";
import { markChecked, markSent, recentEvents, sentLog } from "@/lib/ops/events";
import { sentryNotifier } from "@/lib/ops/notify";

export async function GET(request: Request) {
  await connection();
  const env = appEnv();
  if ((env === "staging" || env === "production") && request.headers.get("authorization") !== `Bearer ${process.env.CRON_SECRET}`)
    return Response.json({ error: "Not allowed" }, { status: 401 });

  const now = Date.now();
  const engine = getSyncEngine();
  await engine.tick();
  const due = dueToSend(evaluateAlerts(recentEvents(), engine.alerts(), now), sentLog(), now);
  for (const a of due) { await sentryNotifier.send(a); markSent(a.key, now); }
  markChecked(now);
  return Response.json({ checkedAt: new Date(now).toISOString(), alertsSent: due.length }, { headers: { "Cache-Control": "no-store" } });
}
