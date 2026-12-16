"use client";
/**
 * Measures how fast each page feels in the broker's browser (Google's Core Web Vitals, built into Next.js)
 * and reports slow ones to /api/ops/vitals for the slow-page alert.
 */
import { useReportWebVitals } from "next/web-vitals";

type Metric = Parameters<Parameters<typeof useReportWebVitals>[0]>[0];

function report(metric: Metric) {
  if (metric.rating !== "poor") return;
  const body = JSON.stringify({ page: window.location.pathname, name: metric.name, value: metric.value, rating: metric.rating });
  if (!navigator.sendBeacon?.("/api/ops/vitals", new Blob([body], { type: "application/json" })))
    fetch("/api/ops/vitals", { method: "POST", body, headers: { "Content-Type": "application/json" }, keepalive: true }).catch(() => {});
}

export function WebVitals() {
  useReportWebVitals(report);
  return null;
}
