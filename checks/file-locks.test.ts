/**
 * PRODUCT RULE 6: Encompass file locks.
 * When Encompass refuses a write because someone has the loan file open, the TPO layer queues the change,
 * retries on its own, shows "Waiting to sync – file in use" (never a false "saved"), alerts if it waits too
 * long, shows who has the file open when the API says, and never forces a lock open.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { syncBadge, type SyncState } from "../lib/domain/syncStatus";
import { BROKER, ctx, LENDER_USER, makeSync } from "./fixtures";

const ID = "SBX-CHK001";
const editZip = (s: ReturnType<typeof makeSync>, zip: string) =>
  s.engine.act(ID, { type: "setUrla", path: "borrowers.0.current.zip", value: zip }, ctx(), BROKER);

describe("a locked file in Encompass", () => {
  it("is detected: the change is kept in the TPO layer and marked 'Waiting to sync – file in use'", async () => {
    const s = makeSync();
    s.enc.openFile(ID, LENDER_USER);
    const r = await editZip(s, "60614");
    expect(r.ok).toBe(true);                                                  // the broker's work is kept
    expect((await s.engine.getLoan(ID))!.urla.borrowers[0].current.zip).toBe("60614");
    expect(s.enc.getRecord(ID)!.urla.borrowers[0].current.zip).not.toBe("60614"); // Encompass doesn't have it yet
    expect(r.sync!.kind).toBe("file-in-use");
    expect(s.engine.badge(ID)!.label).toBe("Waiting to sync – file in use");
  });

  it("shows who has the file open when the API tells us", async () => {
    const s = makeSync();
    s.enc.openFile(ID, LENDER_USER);
    await editZip(s, "60614");
    expect(s.engine.badge(ID)!.detail).toMatch(/Sample Lender Processor \(internal user\) has this loan open in Encompass/);
  });

  it("still explains plainly when the API won't say who", async () => {
    const s = makeSync({ lockInfo: false });
    s.enc.openFile(ID, LENDER_USER);
    await editZip(s, "60614");
    expect(s.engine.badge(ID)!.detail).toMatch(/^Someone has this loan open in Encompass/);
  });

  it("retries automatically on a schedule, not before, and syncs once the file is closed", async () => {
    const s = makeSync({ settings: { retryMins: [1, 5] } });
    s.enc.openFile(ID, LENDER_USER);
    await editZip(s, "60614");
    await s.engine.tick();                                         // too soon: no retry yet
    expect(s.engine.syncState(ID)).toMatchObject({ kind: "file-in-use", attempts: 1 });
    s.advance(1); await s.engine.tick();                           // retry 1: still locked
    expect(s.engine.syncState(ID)).toMatchObject({ kind: "file-in-use", attempts: 2 });
    s.enc.closeFile(ID);
    s.advance(4); await s.engine.tick();                           // next retry is 5 min later: not yet
    expect(s.engine.syncState(ID)!.kind).toBe("file-in-use");
    s.advance(1); await s.engine.tick();
    expect(s.engine.syncState(ID)!.kind).toBe("synced");
    expect(s.enc.getRecord(ID)!.urla.borrowers[0].current.zip).toBe("60614");
  });

  it("more changes made while waiting all go out together, and the wait start time is kept", async () => {
    const s = makeSync();
    s.enc.openFile(ID, LENDER_USER);
    await editZip(s, "60614");
    const since = (s.engine.syncState(ID) as { since: number }).since;
    s.advance(3);
    await s.engine.act(ID, { type: "setUrla", path: "borrowers.0.cellPhone", value: "(555) 010-0177" }, ctx(), BROKER);
    expect((s.engine.syncState(ID) as { since: number }).since).toBe(since);
    s.enc.closeFile(ID); s.advance(15); await s.engine.tick();
    const b = s.enc.getRecord(ID)!.urla.borrowers[0];
    expect([b.current.zip, b.cellPhone]).toEqual(["60614", "(555) 010-0177"]);
  });

  it("raises an alert when a change stays unsynced past the set time", async () => {
    const s = makeSync({ settings: { alertAfterMins: 30 } });
    s.enc.openFile(ID, LENDER_USER);
    await editZip(s, "60614");
    s.advance(29); await s.engine.tick();
    expect(s.engine.alerts()).toEqual([]);
    s.advance(1); await s.engine.tick();
    expect(s.engine.alerts()).toEqual([expect.objectContaining({ loanId: ID, minutesWaiting: 30 })]);
    expect(s.engine.badge(ID)!.tone).toBe("alert");
  });

  it("a restricted shared lock (Encompass desktop) only blocks adding or removing a borrower", async () => {
    const s = makeSync();
    s.enc.openFile(ID, LENDER_USER, "shared-restricted");
    expect((await editZip(s, "60614")).sync!.kind).toBe("synced");
    const r = await s.engine.act(ID, { type: "addUrlaRow", list: "borrowers" }, ctx(), BROKER);
    expect(r.ok).toBe(true);
    expect(r.sync!.kind).toBe("file-in-use");
  });
});

describe("never a false 'saved' or 'synced'", () => {
  const now = Date.parse("2026-12-03T16:00:00Z");
  const waiting: SyncState[] = [
    { kind: "sending", since: now },
    { kind: "file-in-use", since: now, lock: { userName: "Sample Underwriter", lockType: "exclusive" }, attempts: 1, nextTry: now + 60_000 },
    { kind: "file-in-use", since: now, lock: null, attempts: 1, nextTry: now + 60_000 },
    { kind: "encompass-down", since: now, attempts: 3, nextTry: now + 60_000 },
    { kind: "refused", since: now, error: "Field is read-only" },
  ];
  it("no waiting state ever claims the change is saved or synced (\"Not synced\" is fine)", () => {
    for (const st of waiting) {
      const b = syncBadge(st, now, 30);
      expect(`${b.label} ${b.detail}`.replace(/\bnot synced\b/gi, "")).not.toMatch(/\bsaved\b|\bsynced\b/i);
    }
  });
  it("only the synced state says synced", () => {
    expect(syncBadge({ kind: "synced", at: now }, now, 30).label).toBe("Synced to Encompass");
  });
});

describe("never force-releases an Encompass lock", () => {
  it("the connector has no unlock, release or force method", async () => {
    const s = makeSync();
    const names = Object.keys(s.connector);
    expect(names.filter((n) => /unlock|release|force|steal|break/i.test(n))).toEqual([]);
  });
  it("syncing leaves the lender's lock exactly as it was", async () => {
    const s = makeSync();
    s.enc.openFile(ID, LENDER_USER);
    const before = s.enc.fileLock(ID);
    await editZip(s, "60614");
    s.advance(60); await s.engine.tick();
    expect(s.enc.fileLock(ID)).toEqual(before);
  });
  it("no code in the data layer asks Encompass to unlock (the Resource Lock API's force option)", () => {
    for (const f of ["lib/los/sync.ts", "lib/los/connector/types.ts", "lib/los/connector/mock.ts", "lib/los/connector/index.ts"]) {
      const code = readFileSync(join(__dirname, "..", f), "utf8").replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, "");
      expect(code, f).not.toMatch(/unlock|force\s*[:=]\s*true|releaseLock|deleteLock/i);
    }
  });
});
