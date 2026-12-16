/**
 * POST /api/ops/vitals: brokers' browsers report page speed here (see app/WebVitals.tsx).
 * Only "poor" loads are kept, for the slow-page alert. Nothing personal is sent: page path, measure, number, rating.
 */
import { recordPageSpeed } from "@/lib/ops/events";

const METRICS = new Set(["LCP", "INP", "TTFB", "FCP", "CLS"]);

export async function POST(request: Request) {
  let b: { page?: unknown; name?: unknown; value?: unknown; rating?: unknown };
  try { b = await request.json(); } catch { return new Response(null, { status: 400 }); }
  const page = typeof b.page === "string" ? b.page.split("?")[0].slice(0, 100) : "";
  if (!page.startsWith("/") || typeof b.name !== "string" || !METRICS.has(b.name) || typeof b.value !== "number" || !Number.isFinite(b.value))
    return new Response(null, { status: 400 });
  if (b.rating === "poor") recordPageSpeed({ page, metric: b.name, value: b.value, rating: "poor" });
  return new Response(null, { status: 204 });
}
