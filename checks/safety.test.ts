/**
 * SAFETY RULES: never commit secrets or API keys; never connect to a production Encompass or DocMagic.
 */
import { execSync } from "node:child_process";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { getLos } from "../lib/los";
import { getConnector } from "../lib/los/connector";

const ROOT = join(__dirname, "..");
const SKIP = new Set(["node_modules", ".next", ".git", "public"]);

/** Files git would commit (tracked plus new, minus ignored). Falls back to walking the folder. */
function repoFiles(): string[] {
  try {
    return execSync("git ls-files --cached --others --exclude-standard", { cwd: ROOT, encoding: "utf8" }).split("\n").filter(Boolean);
  } catch {
    const out: string[] = [];
    const walk = (d: string) => readdirSync(d).forEach((n) => { if (SKIP.has(n)) return; const p = join(d, n); if (statSync(p).isDirectory()) walk(p); else out.push(relative(ROOT, p)); });
    walk(ROOT);
    return out;
  }
}
const TEXT = /\.(ts|tsx|js|mjs|cjs|json|md|csv|yml|yaml|toml|txt|css|html|env.*)$/i;
const files = repoFiles().filter((f) => !f.startsWith("public/") && f !== "package-lock.json");
const read = (f: string) => { try { return readFileSync(join(ROOT, f), "utf8"); } catch { return ""; } };

const SECRET_PATTERNS: { name: string; re: RegExp }[] = [
  { name: "private key", re: /-----BEGIN [A-Z ]*PRIVATE KEY-----/ },
  { name: "AWS access key", re: /\bAKIA[0-9A-Z]{16}\b/ },
  { name: "OpenAI/Anthropic-style API key", re: /\bsk-(ant-)?[A-Za-z0-9_-]{20,}/ },
  { name: "GitHub token", re: /\bgh[pousr]_[A-Za-z0-9]{30,}/ },
  { name: "Slack token", re: /\bxox[abprs]-[A-Za-z0-9-]{10,}/ },
  { name: "JWT", re: /\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/ },
  { name: "hard-coded secret", re: /(client_secret|api[_-]?key|password|secret)["']?\s*[:=]\s*["'][^"'\s]{8,}["']/i },
];

describe("no secrets are committed", () => {
  it("finds the repo's files", () => expect(files.length).toBeGreaterThan(50));

  it("no .env file is committed (secrets belong in .env.local, which git ignores)", () => {
    expect(files.filter((f) => /(^|\/)\.env(\.|$)/.test(f) && !f.endsWith(".env.example"))).toEqual([]);
  });

  it("no file contains an API key, token, private key or hard-coded password", () => {
    const hits = files.filter((f) => TEXT.test(f)).flatMap((f) => {
      const text = read(f);
      return SECRET_PATTERNS.filter((p) => p.re.test(text)).map((p) => `${f}: ${p.name}`);
    });
    expect(hits).toEqual([]);
  });
});

describe("never connects to a production Encompass or DocMagic", () => {
  const code = files.filter((f) => /^(app|lib|scripts)\//.test(f) && /\.(ts|tsx|js|mjs)$/.test(f));
  const LIVE_HOSTS = /https?:\/\/[^\s"'`]*(elliemae\.com|encompass[^\s"'`]*\.ice\.com|icemortgagetechnology\.com|docmagic\.com)/i;

  it("no app code contains an Encompass or DocMagic web address", () => {
    expect(code.filter((f) => LIVE_HOSTS.test(read(f)))).toEqual([]);
  });

  it("the loan data layer and its mocks make no network calls", () => {
    const los = code.filter((f) => f.startsWith("lib/los/"));
    expect(los.length).toBeGreaterThan(5);
    expect(los.filter((f) => /\bfetch\(|XMLHttpRequest|axios|node:https?|require\(["']https?["']\)/.test(read(f)))).toEqual([]);
  });

  describe("the data doorway only opens to the mock", () => {
    const saved = process.env.LOS_PROVIDER;
    afterEach(() => { if (saved === undefined) delete process.env.LOS_PROVIDER; else process.env.LOS_PROVIDER = saved; });
    it("uses the mock by default", () => { delete process.env.LOS_PROVIDER; expect(getLos()).toBeTruthy(); });
    it("refuses any other provider", () => {
      process.env.LOS_PROVIDER = "encompass";
      expect(() => getLos()).toThrow(/not built yet/);
    });
  });
});

describe("all Encompass calls go through the one connector", () => {
  const code = files.filter((f) => /\.(ts|tsx)$/.test(f) && !f.startsWith("checks/") && !f.startsWith("e2e/") && !/\.test\.tsx?$/.test(f));
  const imports = (f: string) => [...read(f).matchAll(/from\s+["']([^"']+)["']/g)].map((m) => m[1]);

  it("only the data layer (lib/los) uses the connector", () => {
    const bad = code.filter((f) => !f.startsWith("lib/los/") && imports(f).some((i) => /connector/.test(i)));
    expect(bad).toEqual([]);
  });
  it("only the connector folder talks to the pretend Encompass", () => {
    const bad = code.filter((f) => !f.startsWith("lib/los/connector/") && imports(f).some((i) => /mockEncompassService/.test(i)));
    expect(bad).toEqual([]);
  });
  it("the sync engine knows the connector only by its contract, so connectors can be swapped", () => {
    expect(imports("lib/los/sync.ts").filter((i) => /connector/.test(i))).toEqual(["./connector/types"]);
    expect(imports("lib/los/sync.ts").filter((i) => /mock/i.test(i))).toEqual([]);
  });
  it("the connector picker refuses anything but the mock until a real connector is approved", () => {
    const saved = process.env.ENCOMPASS_CONNECTOR;
    process.env.ENCOMPASS_CONNECTOR = "ice-production";
    try { expect(() => getConnector()).toThrow(/not built yet/); } finally { if (saved === undefined) delete process.env.ENCOMPASS_CONNECTOR; else process.env.ENCOMPASS_CONNECTOR = saved; }
  });
});
