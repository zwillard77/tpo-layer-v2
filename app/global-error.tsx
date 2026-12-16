"use client";
/**
 * Shown if the whole app crashes. Reports the crash to Sentry and gives the broker a plain way forward.
 */
import * as Sentry from "@sentry/nextjs";
import { useEffect } from "react";

export default function GlobalError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  useEffect(() => { Sentry.captureException(error); }, [error]);
  return (
    <html lang="en">
      <body style={{ fontFamily: "system-ui, sans-serif", padding: 32, maxWidth: 560 }}>
        <h1>Something went wrong</h1>
        <p>TPO Layer hit an unexpected problem and the team has been notified automatically. Your saved work is safe.</p>
        <p>Try again. If it keeps happening, contact your Account Executive{error.digest ? ` and mention reference ${error.digest}` : ""}.</p>
        <button onClick={() => reset()} style={{ padding: "8px 16px", fontSize: 16 }}>Try again</button>
      </body>
    </html>
  );
}
