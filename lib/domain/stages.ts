import type { Loan } from "../los/types";

export interface Stage {
  name: string;
  sla: number;        // target days in this stage
  ndSla?: number;     // non-delegated override
  ndOnly?: boolean;
  desc: string;
  ndDesc?: string;
}

/**
 * TPO-facing stages. The lender's Encompass milestones map onto these.
 * Post Closing, Shipped and Purchased by Investor are lender-internal and never shown:
 * wholesale ends at Funded; non-delegated ends at Purchased (lender buys the closed loan).
 */
export const STAGES: Stage[] = [
  { name: "Loan Registered", sla: 2, desc: "The loan is registered with the lender and has a loan number." },
  { name: "Application Triggered", sla: 2, desc: "The application has gone to the borrower to complete and e-consent." },
  { name: "Loan Disclosed", sla: 3, desc: "The initial Loan Estimate and disclosures have gone to the borrower." },
  { name: "Disclosures Signed", sla: 2, desc: "The borrower signed the initial disclosures and intends to proceed." },
  { name: "Loan Setup", sla: 2, desc: "The lender reviews the submission package and sets up the file." },
  { name: "Submitted to Underwriting", sla: 3, desc: "The file is in the underwriting queue for review." },
  { name: "Approved with Conditions", sla: 6, desc: "Underwriting approved the loan. Upload documents for each condition." },
  { name: "Conditions Submitted", sla: 2, desc: "Conditions are submitted. The underwriter is reviewing them." },
  { name: "Clear to Close", sla: 3, desc: "All prior-to-docs conditions are cleared; ready for closing documents." },
  { name: "Docs Drawn", sla: 3, desc: "Closing documents are with the settlement agent.", ndDesc: "You prepare closing documents and close with your settlement agent." },
  { name: "Funded", sla: 0, ndSla: 10, desc: "The loan funded. Last stage for wholesale.", ndDesc: "You funded the loan. Ship the file and clear prior-to-purchase items." },
  { name: "Purchased", sla: 0, ndOnly: true, desc: "The lender purchased the closed loan. Non-delegated only." },
];

export const S = { SETUP: 4, UW: 5, AWC: 6, CSU: 7, CTC: 8, DOCS: 9, FUNDED: 10, PURCHASED: 11 } as const;

export const isND = (l: Loan) => l.channel === "Non-Delegated";
export const stagesFor = (l: Loan) => (isND(l) ? STAGES : STAGES.slice(0, S.PURCHASED));
export const lastStage = (l: Loan) => (isND(l) ? S.PURCHASED : S.FUNDED);
export const isComplete = (l: Loan) => l.stage === lastStage(l);
export const slaOf = (l: Loan, i: number) => (i === S.FUNDED && isND(l) ? STAGES[i].ndSla! : STAGES[i].sla);
export const closedOut = (l: Loan) => !!l.side && l.side.type !== "Notice of Incomplete";
export const isNOI = (l: Loan) => l.side?.type === "Notice of Incomplete";
