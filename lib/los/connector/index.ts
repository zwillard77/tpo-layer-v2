/**
 * Picks the Encompass connector. ENCOMPASS_CONNECTOR=mock (the default) is the only one that exists.
 * Adding a real one = one new file implementing EncompassConnector + one case here, with Zach's approval.
 * It must only ever point at an ICE sandbox from this repo, never production.
 */
import type { EncompassConnector } from "./types";
import { createMockConnector } from "./mock";
import { createMockEncompassService, type MockEncompassService } from "../mockEncompassService";
import { mockLoans } from "../mockEncompass";
import { nowCT } from "../../domain/calendar";

let sandbox: MockEncompassService | null = null;
/** The shared pretend Encompass for the local sandbox, seeded with the synthetic SBX- loans. */
export function sandboxEncompass(): MockEncompassService {
  return (sandbox ??= createMockEncompassService(mockLoans(nowCT().day)));
}

export function getConnector(): EncompassConnector {
  const which = process.env.ENCOMPASS_CONNECTOR ?? "mock";
  switch (which) {
    case "mock":
      return createMockConnector(sandboxEncompass());
    default:
      throw new Error(`Encompass connector "${which}" is not built yet. Use ENCOMPASS_CONNECTOR=mock.`);
  }
}

export * from "./types";
