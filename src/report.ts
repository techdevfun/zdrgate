import { RULE_INFO, type CheckResult, type Finding } from "./rules.js";

export const VERSION = "0.1.0";

export function renderHuman(result: CheckResult, source: string): string {
  const lines: string[] = [];
  lines.push(
    `zdrgate ${VERSION} - checked ${result.routesChecked} route(s) in ${source} (today ${result.today})`,
  );
  if (result.findings.length === 0) {
    lines.push("no findings: every route matches its data class proof");
  }
  for (const finding of result.findings) {
    const where = finding.provider
      ? `${finding.route} / ${finding.provider}`
      : finding.route;
    lines.push(`[${finding.severity}] ${finding.rule} (${where})`);
    lines.push(`  ${finding.message}`);
    lines.push(`  fix: ${finding.fix}`);
  }
  for (const item of result.suppressed) {
    lines.push(
      `[SUPPRESSED] ${item.finding.rule} (${item.finding.route}) owner=${item.owner} expiry=${item.expiry}`,
    );
    lines.push(`  rationale: ${item.rationale}`);
  }
  const exposed = result.findings.filter(
    (f) => f.severity === "EXPOSED",
  ).length;
  const review = result.findings.length - exposed;
  lines.push(
    `verdict: ${result.verdict} (${exposed} exposed, ${review} review, ${result.suppressed.length} suppressed)`,
  );
  lines.push(
    "limits: checks the declared spec only; it does not verify provider audits or probe endpoints",
  );
  return lines.join("\n") + "\n";
}

export function renderJson(result: CheckResult, source: string): string {
  return (
    JSON.stringify(
      {
        tool: "zdrgate",
        version: VERSION,
        source,
        today: result.today,
        routesChecked: result.routesChecked,
        verdict: result.verdict,
        findings: result.findings,
        suppressed: result.suppressed.map((s) => ({
          ...s.finding,
          owner: s.owner,
          expiry: s.expiry,
          rationale: s.rationale,
        })),
      },
      null,
      2,
    ) + "\n"
  );
}

export function renderSummary(result: CheckResult, source: string): string {
  const lines: string[] = [];
  lines.push(`## zdrgate: ${result.verdict}`);
  lines.push("");
  lines.push(
    `Checked ${result.routesChecked} route(s) in \`${source}\` (today ${result.today}).`,
  );
  lines.push("");
  if (result.findings.length === 0) {
    lines.push("No findings. Every route matches its data class proof.");
  } else {
    lines.push("| Severity | Rule | Route | Provider | Finding |");
    lines.push("| --- | --- | --- | --- | --- |");
    for (const f of result.findings) {
      lines.push(
        `| ${f.severity} | ${f.rule} | ${f.route} | ${f.provider ?? "-"} | ${f.message.replaceAll("|", "/")} |`,
      );
    }
  }
  if (result.suppressed.length > 0) {
    lines.push("");
    lines.push(
      `${result.suppressed.length} finding(s) suppressed by owned, unexpired allow entries.`,
    );
  }
  lines.push("");
  lines.push(
    "zdrgate checks the declared spec only; it does not verify provider audits.",
  );
  return lines.join("\n") + "\n";
}

export function renderSarif(result: CheckResult, source: string): string {
  const ruleIds = [...new Set(result.findings.map((f) => f.rule))];
  const sarif = {
    $schema: "https://json.schemastore.org/sarif-2.1.0.json",
    version: "2.1.0",
    runs: [
      {
        tool: {
          driver: {
            name: "zdrgate",
            version: VERSION,
            informationUri: "https://github.com/techdevfun/zdrgate",
            rules: ruleIds.map((id) => ({
              id,
              name: id,
              shortDescription: { text: RULE_INFO[id]?.title ?? id },
              fullDescription: { text: RULE_INFO[id]?.why ?? id },
              help: { text: RULE_INFO[id]?.fix ?? "" },
            })),
          },
        },
        results: result.findings.map((f: Finding) => ({
          ruleId: f.rule,
          level: f.severity === "EXPOSED" ? "error" : "warning",
          message: { text: f.message },
          locations: [
            {
              physicalLocation: {
                artifactLocation: { uri: source },
              },
            },
          ],
          properties: { route: f.route, provider: f.provider ?? null },
        })),
      },
    ],
  };
  return JSON.stringify(sarif, null, 2) + "\n";
}

export function renderPlaybook(result: CheckResult): string {
  const lines: string[] = [];
  lines.push(`zdrgate playbook - verdict ${result.verdict}`);
  if (result.findings.length === 0) {
    lines.push("Nothing to fix. Keep audit dates fresh and re-run in CI.");
    return lines.join("\n") + "\n";
  }
  result.findings.forEach((finding, i) => {
    const info = RULE_INFO[finding.rule];
    lines.push("");
    lines.push(
      `${i + 1}. [${finding.severity}] ${info?.title ?? finding.rule} (${finding.route})`,
    );
    lines.push(`   seen: ${finding.message}`);
    lines.push(`   why: ${info?.why ?? ""}`);
    lines.push(`   do: ${finding.fix}`);
    lines.push(
      "   then: re-run zdrgate check; if the risk is accepted, add an allow entry with owner, expiry and rationale instead of deleting the route.",
    );
  });
  return lines.join("\n") + "\n";
}
