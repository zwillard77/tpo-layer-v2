/**
 * The one sync engine the running server uses (store + connector + real clock).
 * Today: the in-memory store seeded with the sample SBX- loans, and the mock connector.
 * The screens don't use it yet (they still save in the browser); the health page and the 5-minute background check do.
 */
import { createSyncEngine, type SyncEngine } from "./sync";
import { createMemoryStore } from "./store";
import { getConnector } from "./connector";
import { mockLoans } from "./mockEncompass";
import { nowCT } from "../domain/calendar";

let engine: SyncEngine | null = null;
export function getSyncEngine(): SyncEngine {
  return (engine ??= createSyncEngine({
    store: createMemoryStore(mockLoans(nowCT().day), Date.now()),
    connector: getConnector(),
    clock: { now: () => Date.now() },
  }));
}
