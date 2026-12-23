#!/usr/bin/env node
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { parseDate, parseSpec } from "./spec.js";
import {
  checkSpec,
  findingKey,
  RULE_INFO,
  type CheckResult,
  type Verdict,
} from "./rules.js";
import {
  renderHuman,
  renderJson,
  renderPlaybook,
  renderSarif,
  renderSummary,
  VERSION,
} from "./report.js";

type FailOn = "exposed" | "review" | "never";

const HELP = `zdrgate ${VERSION} - gate LLM routes on data-class proof, not ZDR badges

Usage:
  zdrgate check <routes.json> [--json] [--sarif [path]] [--summary [path]]
                              [--fail-on exposed|review|never]
                              [--today YYYY-MM-DD]
  zdrgate explain [rule]
  zdrgate playbook <routes.json> [--today YYYY-MM-DD]
  zdrgate init [path] [--force]
  zdrgate diff <routes.json> --baseline <routes.json|report.json>
                              [--today YYYY-MM-DD] [--json]
  zdrgate --help | --version

Verdicts: EXPOSED (exit 1), REVIEW (exit 2), CLEAR (exit 0).
--fail-on exposed makes REVIEW exit 0; --fail-on never always exits 0.
Usage and file errors exit 3. The check is offline and reads one file.
`;

function exitCodeFor(verdict: Verdict, failOn: FailOn): number {
  if (failOn === "never") return 0;
  if (verdict === "EXPOSED") return 1;
  if (verdict === "REVIEW") return failOn === "exposed" ? 0 : 2;
  return 0;
}

interface Options {
  positional: string[];
  json: boolean;
  sarif?: string | true;
  summary?: string | true;
  failOn: FailOn;
  today: Date;
  baseline?: string;
  force: boolean;
}

function parseArgs(args: string[]): Options {
  const opts: Options = {
    positional: [],
    json: false,
    failOn: "review",
    today: new Date(new Date().toISOString().slice(0, 10) + "T00:00:00Z"),
    force: false,
  };
  for (let i = 0; i < args.length; i++) {
    const arg = args[i]!;
    const next = args[i + 1];
    if (arg === "--json") opts.json = true;
    else if (arg === "--force") opts.force = true;
    else if (arg === "--sarif" || arg === "--summary") {
      const key = arg === "--sarif" ? "sarif" : "summary";
      if (next !== undefined && !next.startsWith("--")) {
        opts[key] = next;
        i++;
      } else {
        opts[key] = true;
      }
    } else if (arg.startsWith("--sarif=")) opts.sarif = arg.slice(8);
    else if (arg.startsWith("--summary=")) opts.summary = arg.slice(10);
    else if (arg === "--fail-on") {
      if (next !== "exposed" && next !== "review" && next !== "never") {
        throw new Error("--fail-on must be exposed, review or never");
      }
      opts.failOn = next;
      i++;
    } else if (arg.startsWith("--fail-on=")) {
      const value = arg.slice(10);
      if (value !== "exposed" && value !== "review" && value !== "never") {
        throw new Error("--fail-on must be exposed, review or never");
      }
      opts.failOn = value;
    } else if (arg === "--today") {
      const parsed = next ? parseDate(next) : null;
      if (parsed === null) throw new Error("--today must be YYYY-MM-DD");
      opts.today = parsed;
      i++;
    } else if (arg.startsWith("--today=")) {
      const parsed = parseDate(arg.slice(8));
      if (parsed === null) throw new Error("--today must be YYYY-MM-DD");
      opts.today = parsed;
    } else if (arg === "--baseline") {
      if (!next) throw new Error("--baseline needs a path");
      opts.baseline = next;
      i++;
    } else if (arg.startsWith("--baseline=")) {
      opts.baseline = arg.slice(11);
    } else if (arg.startsWith("--")) {
      throw new Error(`unknown option ${arg}`);
    } else {
      opts.positional.push(arg);
    }
  }
  return opts;
}

function loadResult(path: string, today: Date): CheckResult {
  const text = readFileSync(path, "utf8");
  return checkSpec(parseSpec(text), today);
}

function emit(result: CheckResult, source: string, opts: Options): void {
  if (typeof opts.sarif === "string") {
    writeFileSync(opts.sarif, renderSarif(result, source));
  }
  if (typeof opts.summary === "string") {
    writeFileSync(opts.summary, renderSummary(result, source));
  }
  if (opts.json) {
    process.stdout.write(renderJson(result, source));
  } else if (opts.sarif === true) {
    process.stdout.write(renderSarif(result, source));
  } else if (opts.summary === true) {
    process.stdout.write(renderSummary(result, source));
  } else {
    process.stdout.write(renderHuman(result, source));
  }
}

function initTemplate(today: Date): string {
  const audit = today.toISOString().slice(0, 10);
  const spec = {
    routes: [
      {
        name: "customer-records",
        dataClass: "confidential",
        gateway: "your-router",
        apiKeyScope: "confidential-only",
        providers: [
          {
            name: "audited-provider",
            assurance: "verified-zdr",
            auditDate: audit,
            auditSummaryUrl: "https://example.com/audit-summary",
            retentionDays: 0,
          },
        ],
        fallback: "deny",
        logging: { endpoint: true, model: true, provider: true },
      },
      {
        name: "public-faq",
        dataClass: "public",
        gateway: "your-router",
        apiKeyScope: "public-only",
        providers: [{ name: "any-provider", assurance: "unknown" }],
        fallback: "any",
        logging: { endpoint: true, model: true, provider: true },
      },
    ],
  };
  return JSON.stringify(spec, null, 2) + "\n";
}

function baselineKeys(path: string, today: Date): Set<string> {
  const text = readFileSync(path, "utf8");
  const raw: unknown = JSON.parse(text);
  if (
    typeof raw === "object" &&
    raw !== null &&
    "findings" in raw &&
    Array.isArray((raw as { findings: unknown }).findings)
  ) {
    const keys = new Set<string>();
    for (const f of (raw as { findings: unknown[] }).findings) {
      if (typeof f === "object" && f !== null) {
        const rec = f as Record<string, unknown>;
        keys.add(
          `${String(rec["rule"])}|${String(rec["route"])}|${String(rec["provider"] ?? "")}`,
        );
      }
    }
    return keys;
  }
  const result = checkSpec(parseSpec(text), today);
  return new Set(result.findings.map(findingKey));
}

function main(argv: string[]): number {
  const [command, ...rest] = argv;
  if (
    !command ||
    command === "--help" ||
    command === "-h" ||
    command === "help"
  ) {
    process.stdout.write(HELP);
    return 0;
  }
  if (command === "--version" || command === "-v" || command === "version") {
    process.stdout.write(`zdrgate ${VERSION}\n`);
    return 0;
  }

  const opts = parseArgs(rest);

  if (command === "check") {
    const path = opts.positional[0];
    if (!path) throw new Error("check needs a routes.json path");
    const result = loadResult(path, opts.today);
    emit(result, path, opts);
    return exitCodeFor(result.verdict, opts.failOn);
  }

  if (command === "explain") {
    const rule = opts.positional[0];
    if (!rule) {
      for (const [id, info] of Object.entries(RULE_INFO)) {
        process.stdout.write(`${id} - ${info.title}\n`);
      }
      return 0;
    }
    const info = RULE_INFO[rule];
    if (!info) {
      throw new Error(
        `unknown rule "${rule}"; run zdrgate explain for the list`,
      );
    }
    process.stdout.write(
      `${rule}: ${info.title}\n\nwhy: ${info.why}\nfix: ${info.fix}\n`,
    );
    return 0;
  }

  if (command === "playbook") {
    const path = opts.positional[0];
    if (!path) throw new Error("playbook needs a routes.json path");
    const result = loadResult(path, opts.today);
    process.stdout.write(renderPlaybook(result));
    return exitCodeFor(result.verdict, opts.failOn);
  }

  if (command === "init") {
    const path = opts.positional[0] ?? "routes.json";
    if (existsSync(path) && !opts.force) {
      throw new Error(`${path} already exists; pass --force to overwrite`);
    }
    writeFileSync(path, initTemplate(opts.today));
    process.stdout.write(
      `wrote ${path} - replace the example providers with your real routes, then run: zdrgate check ${path}\n`,
    );
    return 0;
  }

  if (command === "diff") {
    const path = opts.positional[0];
    if (!path) throw new Error("diff needs a routes.json path");
    if (!opts.baseline) throw new Error("diff needs --baseline <path>");
    const result = loadResult(path, opts.today);
    const known = baselineKeys(opts.baseline, opts.today);
    const fresh = result.findings.filter((f) => !known.has(findingKey(f)));
    const verdict: Verdict = fresh.some((f) => f.severity === "EXPOSED")
      ? "EXPOSED"
      : fresh.length > 0
        ? "REVIEW"
        : "CLEAR";
    const diffResult: CheckResult = { ...result, verdict, findings: fresh };
    if (opts.json) {
      process.stdout.write(renderJson(diffResult, path));
    } else {
      process.stdout.write(
        `zdrgate diff vs ${opts.baseline}: ${fresh.length} new finding(s), ${result.findings.length - fresh.length} known\n`,
      );
      process.stdout.write(renderHuman(diffResult, path));
    }
    return exitCodeFor(verdict, opts.failOn);
  }

  throw new Error(`unknown command "${command}"; run zdrgate --help`);
}

try {
  process.exitCode = main(process.argv.slice(2));
} catch (err) {
  process.stderr.write(
    `zdrgate: ${err instanceof Error ? err.message : String(err)}\n`,
  );
  process.exitCode = 3;
}
