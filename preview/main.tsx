/**
 * Clickable preview of the TPO Layer screens, for viewing without a server (published as a claude.ai artifact).
 * Same screens and rules as the app, on the synthetic SBX- loans. Changes save only in the viewer's browser.
 * Left out of the preview: the PDF reader and OCR engines and the MGIC template (public/vendor, public/templates),
 * so the Income Calculator's redaction and worksheet export don't run here.
 * Build: npm run preview:build   → preview/dist
 */
import { createRoot } from "react-dom/client";
import { useEffect, useState } from "react";
// Fonts come from Google Fonts in preview/index.html (an artifact page may load them from there).
import "../app/globals.css";
import Pipeline from "../app/pipeline/Pipeline";
import QuickPricer from "../app/pricing/QuickPricer";
import LenderPricing from "../app/admin/pricing/LenderPricing";
import PartnerSetup from "../app/admin/partners/PartnerSetup";
import { getLos, type Loan } from "../lib/los";
import { MOCK_PARTNER, MOCK_SETTINGS } from "../lib/los/mockEncompass";
import { nowCT, ymd } from "../lib/domain/calendar";

const TITLES: Record<string, string> = { pipeline: "Pipeline", "quick-pricer": "Quick Pricer", "lender-pricing": "Lender pricing settings", "partner-setup": "Partner setup" };
const route = () => (location.hash.slice(1) in TITLES ? location.hash.slice(1) : "pipeline");

function App({ loans }: { loans: Loan[] }) {
  const [r, setR] = useState(route());
  useEffect(() => {
    const on = () => { setR(route()); window.scrollTo(0, 0); };
    window.addEventListener("hashchange", on);
    return () => window.removeEventListener("hashchange", on);
  }, []);
  useEffect(() => { document.title = `TPO Layer · ${TITLES[r]}`; }, [r]);
  const now = nowCT();
  return (
    <>
      <div style={{ background: "#1240e0", color: "#fff", font: "500 14px/1.4 'Public Sans',system-ui,sans-serif", padding: "8px 16px" }}>
        Preview of TPO Layer version 2 · sample loans only · your changes save in this browser only ("Reset sample data" undoes them) · Income Calculator redaction and MGIC export are off in this preview
      </div>
      {r === "pipeline" && <Pipeline loans={loans} settings={MOCK_SETTINGS} partner={MOCK_PARTNER} initialNow={{ day: ymd(now.day), mins: now.mins }} />}
      {r === "quick-pricer" && <QuickPricer initialDay={ymd(now.day)} />}
      {r === "lender-pricing" && <LenderPricing initialDay={ymd(now.day)} />}
      {r === "partner-setup" && <PartnerSetup />}
    </>
  );
}

getLos().listLoans().then((loans) => createRoot(document.getElementById("root")!).render(<App loans={loans} />));
