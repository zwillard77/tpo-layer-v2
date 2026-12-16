/**
 * Partner permissions: what a broker or correspondent company may do itself, by channel. Set by the lender at partner setup.
 * Pure functions: partner (+ loan) in, answer out.
 *
 * Channel rules:
 * - Wholesale: the broker may draw initial disclosures (if the lender allows it). Everything after that — redisclosures,
 *   the Initial CD and the closing package — is drawn by the lender, always.
 * - Non-delegated correspondent: the lender can let the correspondent draw any or all of the disclosure packages.
 */
import type { Channel, ChannelPerms, DocPackageKind, FeeQuoteAccess, Loan, Partner } from "../los/types";

export const CHANNELS: Channel[] = ["Wholesale", "Non-Delegated"];
export const CHANNEL_NAME: Record<Channel, string> = { Wholesale: "Wholesale (broker)", "Non-Delegated": "Non-delegated correspondent" };
export const PKG_KINDS: DocPackageKind[] = ["Initial disclosures", "Redisclosure", "Initial CD", "Closing package"];
export const FEE_ACCESS: FeeQuoteAccess[] = ["None", "Order", "Order and apply"];

/** Can the lender let a partner draw this package in this channel at all? */
export const settable = (ch: Channel, kind: DocPackageKind) => ch === "Non-Delegated" || kind === "Initial disclosures";

/** Permissions with the channel rules enforced (a wholesale partner never draws anything after initial disclosures). */
export function rulesApplied(p: ChannelPerms, ch: Channel): ChannelPerms {
  const draws = { ...p.draws };
  for (const k of PKG_KINDS) if (!settable(ch, k)) draws[k] = false;
  return { ...p, draws };
}
export const permsFor = (partner: Partner, ch: Channel) => rulesApplied(partner.perms[ch], ch);

/** Does the partner (or the lender, as "uw") draw this package for this loan? */
export function partnerDraws(l: Loan, partner: Partner, kind: DocPackageKind): boolean {
  return !!permsFor(partner, l.channel).draws[kind];
}
/** Correspondent self-sends the Initial CD (changes the ICD desk deadlines on the pipeline). */
export const ndSelfSendsICD = (partner: Partner) => !!permsFor(partner, "Non-Delegated").draws["Initial CD"];

/** What this partner may do with SmartFees quotes on this loan. The lender can always order and apply. */
export function feeQuoteAccess(l: Loan, partner: Partner, as: "broker" | "uw" | undefined): FeeQuoteAccess {
  return as === "uw" ? "Order and apply" : permsFor(partner, l.channel).feeQuotes;
}

const list = (xs: string[]) => xs.length <= 1 ? xs.join("") : `${xs.slice(0, -1).join(", ")} and ${xs.at(-1)}`;
const pkgName = (k: DocPackageKind) => (k === "Initial CD" ? "the Initial CD" : k === "Closing package" ? "the closing package" : k === "Redisclosure" ? "redisclosures" : "initial disclosures");

/** Plain-English outline of what the partner may do in a channel ("you" = the partner). */
export function permissionSummary(partner: Partner, ch: Channel): { can: string[]; lender: string[] } {
  const p = permsFor(partner, ch), mine = PKG_KINDS.filter((k) => p.draws[k]), theirs = PKG_KINDS.filter((k) => !p.draws[k]);
  const can: string[] = [], lender: string[] = [];
  if (mine.length) can.push(`Draw and send ${list(mine.map(pkgName))} in DocMagic.`);
  if (theirs.length) lender.push(`Draws ${list(theirs.map(pkgName))}. You request ${theirs.length > 1 ? "them" : "it"} from the Doc packages screen.`);
  if (ch === "Wholesale") lender.push("Everything after initial disclosures is lender-drawn on wholesale.");
  if (p.feeQuotes === "Order and apply") can.push("Order SmartFees quotes and apply them to fees before the Loan Estimate goes out.");
  else if (p.feeQuotes === "Order") { can.push("Order SmartFees quotes to compare with the fees."); lender.push("Applies SmartFees quotes to the fees."); }
  else lender.push("Orders and applies SmartFees quotes.");
  if (p.feeQuotes !== "None") lender.push("After the Loan Estimate, is the only one who can apply a quote, by override. The loan file then shows a warning that fees changed until a redisclosure is sent.");
  return { can, lender };
}
