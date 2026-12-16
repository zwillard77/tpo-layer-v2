/** Sample DocMagic packages for the synthetic loans, matching each loan's disclosure status. */
import type { DocPackage, Loan } from "./types";
import { S } from "../domain/stages";
import { addDays, deskBiz, stepFwd, toDate, ymd } from "../domain/calendar";
import { drawn, expiresFrom, missingFrom } from "../docs/packages";

const at = (d: string, hm: string) => `${d}T${hm}:00`;
const next = (d: string) => ymd(addDays(toDate(d), 1));

function complete(l: Loan, p: DocPackage): DocPackage {
  for (const r of missingFrom(l, p)) p.docs.push({ reqId: r.id, name: r.name, form: r.form, sign: r.sign });
  return p;
}
function send(p: DocPackage, when: string, signed: boolean, firstViewed = false): DocPackage {
  p.status = "Sent"; p.sentAt = when; p.expires = expiresFrom(when);
  p.signers = p.signers.map((s, i) => ({ ...s, status: signed ? "Signed" : firstViewed && i === 0 ? "Viewed" : "Sent", at: signed ? at(next(when.slice(0, 10)), "09:40") : when }));
  if (signed) { p.status = "Signed"; p.completedAt = at(next(when.slice(0, 10)), "09:40"); }
  return p;
}

export function mockPackages(l: Loan): DocPackage[] {
  const out: DocPackage[] = [];
  if (l.disclosure !== "Not disclosed") {
    // sent within the 3-business-day window: 1 business day after application
    const d = ymd(stepFwd(toDate(l.stageEntered[0]), 1, deskBiz));
    out.push(send(complete(l, drawn(l, "Initial disclosures", at(d, "10:05"), "Broker")), at(d, "10:20"), l.disclosure !== "LE sent, awaiting signature", true));
  }
  if (l.cdSent) {
    const p = complete(l, drawn(l, "Initial CD", at(l.cdSent, "11:10"), "Lender"));
    out.push(send(p, at(l.cdSent, "11:30"), l.disclosure === "CD signed"));
  }
  if (l.stage >= S.DOCS && l.stageEntered[S.DOCS]) {
    const d = l.stageEntered[S.DOCS];
    out.push(send(complete(l, drawn(l, "Closing package", at(d, "13:00"), "Lender")), at(d, "13:30"), l.stage >= S.FUNDED));
  }
  return out;
}
