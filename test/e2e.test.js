import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

const CLI = new URL("../dist/cli.js", import.meta.url).pathname;
const TODAY = ["--today", "2026-12-23"];

function run(args) {
  const result = spawnSync("node", [CLI, ...args], { encoding: "utf8" });
  return { code: result.status, stdout: result.stdout, stderr: result.stderr };
}

test("exposed example exits 1", () => {
  const r = run(["check", "examples/exposed.routes.json", ...TODAY]);
  assert.equal(r.code, 1);
  assert.match(r.stdout, /verdict: EXPOSED/);
});

test("review example exits 2", () => {
  const r = run(["check", "examples/review.routes.json", ...TODAY]);
  assert.equal(r.code, 2);
  assert.match(r.stdout, /verdict: REVIEW/);
  assert.match(r.stdout, /audit-stale/);
});

test("clear example exits 0", () => {
  const r = run(["check", "examples/clear.routes.json", ...TODAY]);
  assert.equal(r.code, 0);
  assert.match(r.stdout, /verdict: CLEAR/);
});

test("--json emits parseable verdict and findings", () => {
  const r = run(["check", "examples/exposed.routes.json", "--json", ...TODAY]);
  assert.equal(r.code, 1);
  const parsed = JSON.parse(r.stdout);
  assert.equal(parsed.verdict, "EXPOSED");
  assert.ok(parsed.findings.length >= 4);
});

test("--sarif to stdout is valid SARIF 2.1.0", () => {
  const r = run(["check", "examples/exposed.routes.json", "--sarif", ...TODAY]);
  const parsed = JSON.parse(r.stdout);
  assert.equal(parsed.version, "2.1.0");
  assert.ok(parsed.runs[0].results.length >= 4);
  assert.equal(parsed.runs[0].tool.driver.name, "zdrgate");
});

test("--sarif path writes file and still prints verdict", () => {
  const dir = mkdtempSync(join(tmpdir(), "zdrgate-"));
  const sarifPath = join(dir, "out.sarif");
  const r = run([
    "check",
    "examples/review.routes.json",
    "--sarif",
    sarifPath,
    ...TODAY,
  ]);
  assert.equal(r.code, 2);
  assert.match(r.stdout, /verdict: REVIEW/);
  const parsed = JSON.parse(readFileSync(sarifPath, "utf8"));
  assert.equal(parsed.version, "2.1.0");
});

test("--summary path writes markdown table", () => {
  const dir = mkdtempSync(join(tmpdir(), "zdrgate-"));
  const summaryPath = join(dir, "summary.md");
  const r = run([
    "check",
    "examples/exposed.routes.json",
    "--summary",
    summaryPath,
    ...TODAY,
  ]);
  assert.equal(r.code, 1);
  assert.match(readFileSync(summaryPath, "utf8"), /zdrgate: EXPOSED/);
});

test("--fail-on exposed makes REVIEW exit 0", () => {
  const r = run([
    "check",
    "examples/review.routes.json",
    "--fail-on",
    "exposed",
    ...TODAY,
  ]);
  assert.equal(r.code, 0);
});

test("--fail-on never makes EXPOSED exit 0", () => {
  const r = run([
    "check",
    "examples/exposed.routes.json",
    "--fail-on=never",
    ...TODAY,
  ]);
  assert.equal(r.code, 0);
  assert.match(r.stdout, /verdict: EXPOSED/);
});

test("explain lists rules and explains one rule", () => {
  const list = run(["explain"]);
  assert.equal(list.code, 0);
  assert.match(list.stdout, /audit-stale/);
  const one = run(["explain", "tee-fallback-any"]);
  assert.equal(one.code, 0);
  assert.match(one.stdout, /enclave/);
});

test("explain unknown rule exits 3", () => {
  const r = run(["explain", "nope"]);
  assert.equal(r.code, 3);
  assert.match(r.stderr, /unknown rule/);
});

test("playbook prints fix steps for exposed example", () => {
  const r = run(["playbook", "examples/exposed.routes.json", ...TODAY]);
  assert.equal(r.code, 1);
  assert.match(r.stdout, /playbook/);
  assert.match(r.stdout, /do:/);
});

test("init writes a template that checks CLEAR", () => {
  const dir = mkdtempSync(join(tmpdir(), "zdrgate-"));
  const path = join(dir, "routes.json");
  const init = run(["init", path, ...TODAY]);
  assert.equal(init.code, 0);
  const check = run(["check", path, ...TODAY]);
  assert.equal(check.code, 0);
  assert.match(check.stdout, /verdict: CLEAR/);
});

test("init refuses to overwrite without --force", () => {
  const dir = mkdtempSync(join(tmpdir(), "zdrgate-"));
  const path = join(dir, "routes.json");
  writeFileSync(path, "{}");
  const r = run(["init", path]);
  assert.equal(r.code, 3);
  const forced = run(["init", path, "--force", ...TODAY]);
  assert.equal(forced.code, 0);
});

test("diff against itself reports no new findings", () => {
  const r = run([
    "diff",
    "examples/exposed.routes.json",
    "--baseline",
    "examples/exposed.routes.json",
    ...TODAY,
  ]);
  assert.equal(r.code, 0);
  assert.match(r.stdout, /0 new finding/);
});

test("diff against clear baseline surfaces exposed findings", () => {
  const r = run([
    "diff",
    "examples/exposed.routes.json",
    "--baseline",
    "examples/clear.routes.json",
    ...TODAY,
  ]);
  assert.equal(r.code, 1);
  assert.match(r.stdout, /verdict: EXPOSED/);
});

test("diff accepts a previous --json report as baseline", () => {
  const dir = mkdtempSync(join(tmpdir(), "zdrgate-"));
  const reportPath = join(dir, "report.json");
  const report = spawnSync(
    "node",
    [CLI, "check", "examples/exposed.routes.json", "--json", ...TODAY],
    { encoding: "utf8" },
  ).stdout;
  writeFileSync(reportPath, report);
  const r = run([
    "diff",
    "examples/exposed.routes.json",
    "--baseline",
    reportPath,
    ...TODAY,
  ]);
  assert.equal(r.code, 0);
});

test("missing file exits 3", () => {
  const r = run(["check", "examples/does-not-exist.json"]);
  assert.equal(r.code, 3);
});

test("invalid spec exits 3 with a clear message", () => {
  const dir = mkdtempSync(join(tmpdir(), "zdrgate-"));
  const path = join(dir, "bad.json");
  writeFileSync(path, '{"routes":[{"name":"x"}]}');
  const r = run(["check", path]);
  assert.equal(r.code, 3);
  assert.match(r.stderr, /dataClass/);
});

test("--today controls audit staleness deterministically", () => {
  const fresh = run([
    "check",
    "examples/clear.routes.json",
    "--today",
    "2026-12-23",
  ]);
  assert.equal(fresh.code, 0);
  const stale = run([
    "check",
    "examples/clear.routes.json",
    "--today",
    "2027-06-01",
  ]);
  assert.equal(stale.code, 2);
  assert.match(stale.stdout, /audit-stale/);
});

test("--help and --version work", () => {
  assert.match(run(["--help"]).stdout, /Usage:/);
  assert.match(run(["--version"]).stdout, /zdrgate 0\.1\.0/);
});
