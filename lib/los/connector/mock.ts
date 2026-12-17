/**
 * The "mock" connector: talks to the in-memory pretend Encompass (../mockEncompassService.ts).
 * Never touches the network. This is the only connector that exists today.
 */
import { EncompassFileLocked, type EncompassConnector, type FileLock } from "./types";
import type { MockEncompassService } from "../mockEncompassService";

export function createMockConnector(service: MockEncompassService, opts: { lockInfo?: boolean } = {}): EncompassConnector {
  const lockInfo = opts.lockInfo ?? true;
  /** An API that won't say who holds a lock gives only the lock type. */
  const visible = (l: FileLock | null): FileLock | null => (!l || lockInfo ? l : { lockType: l.lockType, restricted: l.restricted });
  // The real connector fills in `role` from the lock holder's Encompass personas (GET /encompass/v3/users/{userId}?entities=Personas).
  return {
    name: "mock",
    supportsLockInfo: lockInfo,
    async getLoan(id) { return service.getRecord(id); },
    async changesSince(cursor) {
      const changes = service.changesSince(cursor);
      return { changes, cursor: changes.length ? changes.at(-1)!.version : cursor };
    },
    async pushUpdate(id, update) {
      try {
        const e = service.updateFromTpo(id, update);
        return { version: e?.version ?? service.getRecord(id)!.version };
      } catch (err) {
        if (err instanceof EncompassFileLocked) throw new EncompassFileLocked(visible(err.lock));
        throw err;
      }
    },
    async getFileLock(id) { return visible(service.fileLock(id)); },
  };
}
