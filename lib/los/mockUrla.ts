/**
 * Synthetic 1003 data for the sample loans. Everything is invented:
 * phone numbers use the fictional 555-01xx range, emails use example.com, and SSNs are never stored
 * (only a made-up last 4). Demographic answers are all "I do not wish to provide" so nothing is guessed from a name.
 * A few loans are deliberately incomplete or flagged so the checks have something to find.
 */
import type { Loan, Urla, UrlaAsset, UrlaBorrower, UrlaLiability, UrlaReo } from "./types";
import { blankBorrower, blankDecl, blankJob, DECLARATIONS, pmt } from "../domain/urla";
import { toDate } from "../domain/calendar";

function rng(seed: number) {
  return () => {
    seed |= 0; seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const seedOf = (s: string) => { let h = 2166136261; for (const ch of s) { h ^= ch.charCodeAt(0); h = Math.imul(h, 16777619); } return h >>> 0; };

const PLACES = [
  ["Naperville", "IL", "60540", "DuPage"], ["Oak Park", "IL", "60302", "Cook"], ["Evanston", "IL", "60201", "Cook"],
  ["Schaumburg", "IL", "60173", "Cook"], ["Madison", "WI", "53703", "Dane"], ["Milwaukee", "WI", "53202", "Milwaukee"],
  ["Grand Rapids", "MI", "49503", "Kent"], ["Ann Arbor", "MI", "48104", "Washtenaw"], ["Columbus", "OH", "43215", "Franklin"],
  ["Indianapolis", "IN", "46204", "Marion"],
];
const STREETS = ["Juniper Ridge Ln", "Quarry Bend Dr", "Old Mill Ct", "Harvest Moon Way", "Copper Kettle Rd", "Larkspur Trl", "Silver Birch Ave", "Fox Hollow Ct", "Meadowlark Pl", "Stonegate Blvd"];
const EMPLOYERS = [
  ["Lakefront Logistics", "Operations manager"], ["Prairie State Health", "Registered nurse"], ["Northbrook Analytics", "Data analyst"],
  ["Riverbend School District", "Teacher"], ["Cardinal Manufacturing", "Quality engineer"], ["Harborview Engineering", "Project engineer"],
  ["Maple & Main Dental", "Dental hygienist"], ["Summit Insurance Group", "Claims adjuster"], ["Bluestem Software", "Software developer"],
  ["Heartland Freight", "Dispatcher"],
];
const BANKS = ["First Prairie Bank", "Lakeshore Credit Union", "Great Plains Savings", "Northwoods Bank & Trust"];
const RETIRE = ["Heartland 401(k) Plan", "Northwoods Investments IRA"];
const CARDS = ["Cobalt Card Services", "Meridian Rewards Visa", "Prairie Store Card"];
const AUTOS = ["Great Plains Auto Finance", "Lakeshore Credit Union Auto"];
const SERVICERS = ["Great Plains Mortgage Servicing", "Lakeshore Home Servicing"];

/** Loans set up to show specific checks. */
const SPECIAL: Record<string, { dti?: number; incomplete?: "new" | "partial"; flag?: string; gift?: boolean; veteran?: boolean }> = {
  "Victor Alvarez": { dti: 0.56 },
  "Luis Ortega": { incomplete: "new" },
  "Megan O'Rourke": { incomplete: "partial" },
  "Hannah Lindqvist": { flag: "G" },
  "Priya Raman": { gift: true },
  "Samuel Adeyemi": { veteran: true },
  "Fatima Haddad": { dti: 0.48 },
};

const ltvTarget = (l: Loan) =>
  /^VA/.test(l.program) ? 1 : /^FHA/.test(l.program) ? 0.965 : /Jumbo/.test(l.program) ? 0.8 : l.purpose === "Refinance" ? 0.7 : [0.8, 0.9, 0.95, 0.75, 0.8][seedOf(l.id) % 5];
const round = (n: number, to = 1) => Math.round(n / to) * to;
const m = (n: number) => round(n).toLocaleString("en-US");
const mdy = (d: Date) => `${String(d.getMonth() + 1).padStart(2, "0")}/${String(d.getDate()).padStart(2, "0")}/${d.getFullYear()}`;

export function mockUrla(l: Loan): Urla {
  const g = rng(seedOf(l.id + "urla"));
  const pick = <T,>(a: T[]) => a[Math.floor(g() * a.length)];
  const last4 = () => String(1000 + Math.floor(g() * 9000));
  const phone = (area = "312") => `(${area}) 555-01${String(10 + Math.floor(g() * 89))}`;
  const sp = SPECIAL[l.borrower] ?? {};
  const purchase = l.purpose === "Purchase";

  const names = l.borrower.split(" & ");
  const lastName = names.at(-1)!.split(" ").slice(-1)[0];
  const people = names.length === 2 ? [names[0] + " " + lastName, names[1]] : [names[0]];
  const place = PLACES[seedOf(l.id) % PLACES.length];
  const appDate = l.stageEntered?.[0] ? toDate(l.stageEntered[0]) : new Date(2026, 10, 1);

  // property and payment
  const basis = Math.ceil(l.amount / ltvTarget(l) / 1000) * 1000;
  const value = purchase ? round(basis * (1 + g() * 0.02), 1000) : basis;
  const taxes = round((value * 0.018) / 12), hoi = round((value * 0.0035) / 12);
  const project = g() < 0.25 ? "Planned Unit Development (PUD)" : "Property is not located in a project";
  const dues = project === "Planned Unit Development (PUD)" ? 45 : 0;
  const piti = pmt(l.amount, l.rate, /15-yr/.test(l.program) ? 15 : 30) + taxes + hoi + dues;
  const closingCosts = round(l.amount * 0.022 + 2500, 10);

  // debts
  const liabs: UrlaLiability[] = [
    { owner: "", type: "Revolving", creditor: pick(CARDS), account: last4(), balance: m(1500 + g() * 6000), payoff: false, payment: m(40 + g() * 120) },
    { owner: "", type: "Installment", creditor: pick(AUTOS), account: last4(), balance: m(8000 + g() * 18000), payoff: false, payment: m(280 + g() * 260) },
  ];
  if (g() < 0.5) liabs.push({ owner: "", type: "Installment", creditor: "Federal Student Aid", account: last4(), balance: m(12000 + g() * 30000), payoff: false, payment: m(150 + g() * 200) });
  const debts = liabs.reduce((s, x) => s + Number(x.payment.replace(/,/g, "")), 0);

  // income sized to a target DTI
  const dti = sp.dti ?? 0.3 + g() * 0.13;
  const totalIncome = (piti + debts) / dti;
  const share = people.length === 2 ? [0.6, 0.4] : [1];

  const borrowers: UrlaBorrower[] = people.map((full, i) => {
    const b = blankBorrower();
    const [first, ...rest] = full.split(" ");
    const [employer, position] = EMPLOYERS[(seedOf(full) + i) % EMPLOYERS.length];
    const inc = totalIncome * share[i];
    const ot = g() < 0.3 ? round(inc * 0.08) : 0;
    const dob = new Date(1975 + Math.floor(g() * 22), Math.floor(g() * 12), 1 + Math.floor(g() * 28));
    const start = new Date(2008 + Math.floor(g() * 15), Math.floor(g() * 12), 1 + Math.floor(g() * 27));
    const handle = `${first}.${rest.join("")}`.toLowerCase().replace(/[^a-z.]/g, "");
    Object.assign(b, {
      first, middle: pick(["J.", "A.", "M.", "R.", "L.", ""]), last: rest.join(" "), ssnLast4: last4(), dob: mdy(dob),
      citizenship: "U.S. Citizen", creditType: people.length === 2 ? "Joint" : "Individual",
      jointInitials: people.length === 2 ? `${first[0]}${rest.join("")[0]}` : "",
      marital: people.length === 2 ? "Married" : pick(["Unmarried", "Unmarried", "Married"]),
      dependentsCount: i > 0 ? "0" : String(Math.floor(g() * 3)), cellPhone: phone(["312", "630", "608", "616", "614"][i % 5]), email: `${handle}@example.com`,
    });
    if (+b.dependentsCount > 0) b.dependentsAges = Array.from({ length: +b.dependentsCount }, () => String(2 + Math.floor(g() * 14))).join(", ");
    if (b.marital === "Unmarried") b.unmarried = { relationship: "No", type: "", explain: "", state: "" };
    b.current = { street: "", unit: "", city: place[0], state: place[1], zip: place[2], country: "USA",
      years: String(2 + Math.floor(g() * 7)), months: String(Math.floor(g() * 12)), housing: purchase ? "Rent" : "Own", rent: "" };
    b.formerDna = true; b.mailingDna = true;
    b.jobs = [{ ...blankJob(), employer, phone: phone("800"), street: `${100 + Math.floor(g() * 900)} Commerce Dr`, city: place[0], state: place[1], zip: place[2], country: "USA",
      position, startDate: mdy(start), lineYears: String(2026 - start.getFullYear() + Math.floor(g() * 4)), lineMonths: "0",
      base: m(inc - ot), overtime: ot ? m(ot) : "" }];
    b.prevJobsDna = true; b.otherIncomeDna = true;
    b.decl = blankDecl();
    DECLARATIONS.forEach((q) => { b.decl[q.k] = q.k === "A" ? "Yes" : q.k === "A1" ? (purchase ? "No" : "Yes") : "No"; });
    if (!purchase) { b.decl.A1type = "Primary residence (PR)"; b.decl.A1title = people.length === 2 ? "Jointly with your spouse (SP)" : "By yourself (S)"; }
    if (sp.flag) b.decl[sp.flag] = "Yes";
    b.ack = { signed: true, date: mdy(appDate) };
    b.military = sp.veteran && i === 0 ? { served: "Yes", active: false, activeExpires: "", retired: true, reserve: false, survivingSpouse: false }
      : { ...b.military, served: "No" };
    Object.assign(b.demo, { ethnicityDecline: true, raceDecline: true, sex: "I do not wish to provide this information", method: "Email or Internet" });
    return b;
  });
  const shared = { street: `${100 + Math.floor(g() * 8900)} ${pick(STREETS)}`, unit: purchase && g() < 0.3 ? `Apt ${1 + Math.floor(g() * 30)}` : "" };
  const rent = m(1200 + g() * 900);
  borrowers.forEach((b) => { b.current.street = shared.street; b.current.unit = shared.unit; if (purchase) b.current.rent = rent; });
  const nameOf = (b: UrlaBorrower) => `${b.first} ${b.last}`;
  const owner = people.length === 2 ? "Joint" : nameOf(borrowers[0]);
  liabs.forEach((x, i) => { x.owner = people.length === 2 && i === 0 ? nameOf(borrowers[1]) : owner; });

  // assets: enough to close, plus retirement
  const down = purchase ? value - l.amount : 0;
  const assets: UrlaAsset[] = [
    { owner, type: "Checking", institution: pick(BANKS), account: last4(), value: m(down * 0.4 + closingCosts * 0.6 + 6000 + g() * 8000) },
    { owner, type: "Savings", institution: pick(BANKS), account: last4(), value: m(down * 0.8 + closingCosts * 0.6 + 10000 + g() * 15000) },
    { owner: nameOf(borrowers[0]), type: "Retirement (e.g., 401k, IRA)", institution: pick(RETIRE), account: last4(), value: m(30000 + g() * 90000) },
  ];
  const earnest = purchase ? round(basis * pick([0.01, 0.01, 0.02]), 500) : 0;
  const payoff = purchase ? 0 : round(l.amount - closingCosts + 400, 10);
  const reo: UrlaReo[] = purchase ? [] : [{
    owner, street: shared.street, unit: shared.unit, city: place[0], state: place[1], zip: place[2], country: "USA",
    value: m(value), status: "Retained", occupancy: "Primary Residence", expenses: "", rent: "",
    mortgages: [{ creditor: pick(SERVICERS), account: last4(), payment: m(pmt(payoff, l.rate + 0.75, 26)), balance: m(payoff), payoff: true, type: "Conventional", creditLimit: "" }],
  }];
  const names2 = borrowers.map(nameOf).join(" and ");

  const u: Urla = {
    lenderLoanNo: l.id, agencyCaseNo: /^(FHA|VA)/.test(l.program) ? `SBX-${String(seedOf(l.id + "c") % 10000000).padStart(7, "0")}` : "",
    borrowers,
    assetsDna: false, assets,
    otherAssetsDna: !purchase, otherAssets: purchase ? [{ owner, type: "Earnest Money", value: m(earnest) }] : [],
    liabilitiesDna: false, liabilities: liabs,
    otherLiabilitiesDna: true, otherLiabilities: [],
    reoDna: purchase, reo,
    property: { street: purchase ? `${100 + Math.floor(g() * 8900)} ${pick(STREETS)}` : shared.street, unit: purchase ? "" : shared.unit,
      city: place[0], state: place[1], zip: place[2], county: place[3], units: "1", value: m(value), salesPrice: purchase ? m(basis) : "",
      occupancy: "Primary Residence", mixedUse: "No", manufactured: "No", purposeOther: "" },
    newMortgagesDna: true, newMortgages: [],
    rentalDna: true, expectedRent: "",
    giftsDna: !sp.gift, gifts: sp.gift ? [{ type: "Cash Gift", deposited: "Deposited", source: "Relative", value: "10,000" }] : [],
    originator: { orgName: "Lakeshore Home Loans", orgAddress: "200 W Lake St, Suite 400, Chicago, IL 60606", orgNmls: String(100000 + (seedOf("org") % 899999)), orgLicense: "MB.0000000",
      name: l.loanOfficer, nmls: String(100000 + (seedOf(l.loanOfficer) % 899999)), license: "", email: `${l.loanOfficer.toLowerCase().replace(/[^a-z]+/g, ".")}@example.com`,
      phone: phone("312"), signed: true, date: mdy(appDate) },
    l1: { communityBorrower: false, communityProperty: false, contractForDeed: false, renovation: false, construction: false, constructionClosing: "",
      constructionCosts: "", lotAcquired: "", lotCost: "", refiType: purchase ? "" : "Limited Cash Out", refiProgram: purchase ? "" : "Full Documentation", refiProgramOther: "",
      energyImprovement: false, energyLien: false, projectType: project },
    l2: { titleNames: names2, titleCurrentNames: purchase ? "" : names2, estate: "Fee Simple", leaseholdExpires: "",
      manner: people.length === 2 ? "Joint Tenancy with Right of Survivorship" : "Sole Ownership", mannerOther: "",
      trustInterVivos: false, trustLand: false, indianLand: "Not applicable" },
    l3: { lien: "First Lien", amortization: "Fixed Rate", armInitial: "", armSubsequent: "", amortOther: "", balloon: false, balloonTerm: "", interestOnly: false, ioTerm: "",
      negAm: false, prepay: false, prepayTerm: "", buydown: false, buydownRate: "", featureOther: false, featureOtherText: "",
      hoi: m(hoi), supplementalIns: "", taxes: m(taxes), dues: dues ? m(dues) : "", otherPayment: "" },
    l4: { improvements: "", land: "", payoffMortgages: purchase ? "" : m(payoff), closingCosts: m(closingCosts), discountPoints: "", sellerCredits: purchase && g() < 0.4 ? "2,500" : "" },
    continuation: "",
  };

  if (sp.incomplete === "new") {
    u.borrowers.forEach((b) => {
      b.jobs[0].startDate = ""; b.jobs[0].position = ""; b.email = ""; b.ack = { signed: false, date: "" };
      b.decl = blankDecl();
      Object.assign(b.demo, { ethnicityDecline: false, raceDecline: false, sex: "", method: "" });
    });
    u.assets = []; u.property.street = ""; u.l3.taxes = ""; u.l3.hoi = ""; u.originator.signed = false; u.originator.date = "";
  }
  if (sp.incomplete === "partial") {
    u.borrowers.forEach((b) => {
      DECLARATIONS.filter((q) => q.s === "5b").forEach((q) => { b.decl[q.k] = ""; });
      b.ack = { signed: false, date: "" };
    });
    u.borrowers[0].email = u.borrowers[0].email.replace("@example.com", "@example");
  }
  return u;
}
