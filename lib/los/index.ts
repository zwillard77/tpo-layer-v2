/**
 * The one place screens get loan data from.
 * LOS_PROVIDER=mock (default) uses synthetic loans. A future "encompass" provider will call the
 * ICE sandbox API with credentials read from environment variables, never from code.
 */
import type { LosClient } from "./types";
import { createMockEncompass } from "./mockEncompass";
import { nowCT } from "../domain/calendar";

export function getLos(): LosClient {
  const provider = process.env.LOS_PROVIDER ?? "mock";
  switch (provider) {
    case "mock":
      return createMockEncompass(() => nowCT().day);
    default:
      throw new Error(`LOS provider "${provider}" is not built yet. Use LOS_PROVIDER=mock.`);
  }
}

export * from "./types";
