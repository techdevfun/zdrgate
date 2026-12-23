import {
  ASSURANCE_RANK,
  parseDate,
  requiredAssurance,
  type AllowEntry,
  type Route,
  type RoutesSpec,
} from "./spec.js";

export type Severity = "EXPOSED" | "REVIEW";
export type Verdict = "EXPOSED" | "REVIEW" | "CLEAR";

export interface Finding {
  rule: string;
  severity: Severity;
  route: string;
  provider?: string;
  message: string;
  fix: string;
}

export interface Suppressed {
  finding: Finding;
  owner: string;
  expiry: string;
  rationale: string;
}

export interface CheckResult {
  verdict: Verdict;
  findings: Finding[];
  suppressed: Suppressed[];
  routesChecked: number;
  today: string;
}

export const AUDIT_MAX_AGE_DAYS = 92;

export const RULE_INFO: Record<
  string,
  { title: string; why: string; fix: string }
> = {
  "assurance-below-data-class": {
    title: "Provider assurance is below the route data class",
    why: "Confidential and regulated data need audited proof (verified-zdr), not a self-attested badge. Internal data needs at least standard-zdr. A badge is a claim; an audit is evidence.",
    fix: "Move the route to a provider at or above the required tier, or lower the data class only if the data truly allows it.",
  },
  "fallback-any-downgrade": {
    title: "Fallback can silently downgrade assurance",
    why: "With fallback set to any, a busy or failing audited endpoint can hand confidential prompts to a provider with weaker retention proof, with no change in your config.",
    fix: "Set fallback to deny or same-assurance on confidential and regulated routes.",
  },
  "fallback-pool-weaker": {
    title: "Same-assurance fallback pool contains a weaker provider",
    why: "The fallback label promises equal assurance, but the pool itself contains a provider below the required tier or below the strongest pool member, so a fallback can still downgrade proof.",
    fix: "Remove weaker providers from the pool or split them onto a lower data-class route.",
  },
  "audit-missing": {
    title: "Verified ZDR claim has no audit date",
    why: "Verified means a quarterly independent audit or vendor assessment stands behind the claim. Without a date, nobody can tell whether that proof is current.",
    fix: "Record the auditDate from the provider or gateway listing.",
  },
  "audit-stale": {
    title: "Verified ZDR audit is past the quarterly window",
    why: "Audits are snapshots. Verified status depends on re-audit roughly every quarter; an old date means the proof no longer describes the current system.",
    fix: "Ask the gateway or provider for the latest audit date and summary, or downgrade the declared assurance until it lands.",
  },
  "audit-summary-missing": {
    title: "Verified ZDR claim has no public audit summary link",
    why: "A date without a summary cannot be checked by the next reviewer. The summary is what turns a badge into inspectable evidence.",
    fix: "Add auditSummaryUrl pointing at the public audit or assessment summary.",
  },
  "audit-date-invalid": {
    title: "Audit date is invalid or in the future",
    why: "An unparseable or future audit date is not evidence; it usually means a typo that would also hide staleness.",
    fix: "Use a real YYYY-MM-DD audit date that is not in the future.",
  },
  "logging-incomplete": {
    title: "Route does not log which endpoint served the request",
    why: "A routing policy you cannot reconstruct later is a hope, not a control. Endpoint, model and provider are the minimum needed to prove where data went.",
    fix: "Enable endpoint, model and provider logging for internal and higher routes.",
  },
  "api-key-scope-mixing": {
    title: "One API key scope serves public and confidential routes",
    why: "A public FAQ draft and a customer record should not travel under the same promise just because both fit in one API key. Mixed scopes make the strict route unenforceable.",
    fix: "Split apiKeyScope by data class so confidential routes have their own key and policy.",
  },
  "tee-fallback-any": {
    title: "TEE endpoint can fall back to an ordinary endpoint",
    why: "Hardware-enclave routing only protects data while the request stays in the enclave. Fallback to any endpoint quietly removes that protection.",
    fix: "Set fallback to deny for TEE routes, or restrict the pool to TEE endpoints with same-assurance fallback.",
  },
  "retention-contradiction": {
    title: "Declared retention contradicts the ZDR claim",
    why: "Zero data retention and retentionDays above zero cannot both be true for the same provider. One of the two declarations is wrong, and reviewers will trust the worse one.",
    fix: "Set retentionDays to 0 for ZDR providers, or remove the ZDR claim and re-tier the route.",
  },
  "no-providers": {
    title: "Route has an empty provider pool",
    why: "A route with no declared providers will either fail closed at runtime or, worse, inherit a gateway default nobody reviewed.",
    fix: "Declare the provider pool explicitly, or delete the route.",
  },
  "allowlist-invalid": {
    title: "Allowlist entry is missing owner, expiry or rationale",
    why: "An exception without an owner, an expiry date and a reason is a permanent silent waiver. Valid exceptions are dated and owned.",
    fix: "Add owner, expiry (YYYY-MM-DD) and rationale to the allow entry.",
  },
  "allowlist-expired": {
    title: "Allowlist entry has expired",
    why: "Expired exceptions stop suppressing findings on purpose: the risk decision must be re-made, not inherited forever.",
    fix: "Fix the finding, or renew the exception with a new expiry and rationale.",
  },
};

function isSensitive(route: Route): boolean {
  return route.dataClass === "confidential" || route.dataClass === "regulated";
}

function collectFindings(spec: RoutesSpec, today: Date): Finding[] {
  const findings: Finding[] = [];
  const add = (finding: Finding) => findings.push(finding);

  for (const route of spec.routes) {
    const required = requiredAssurance(route.dataClass);

    if (route.providers.length === 0) {
      add({
        rule: "no-providers",
        severity: isSensitive(route) ? "EXPOSED" : "REVIEW",
        route: route.name,
        message: `route "${route.name}" (${route.dataClass}) declares no providers`,
        fix: RULE_INFO["no-providers"]!.fix,
      });
    }

    for (const provider of route.providers) {
      if (
        required !== null &&
        ASSURANCE_RANK[provider.assurance] < ASSURANCE_RANK[required]
      ) {
        add({
          rule: "assurance-below-data-class",
          severity: isSensitive(route) ? "EXPOSED" : "REVIEW",
          route: route.name,
          provider: provider.name,
          message: `route "${route.name}" is ${route.dataClass} (needs ${required}) but provider "${provider.name}" is ${provider.assurance}`,
          fix: RULE_INFO["assurance-below-data-class"]!.fix,
        });
      }

      if (provider.assurance === "verified-zdr") {
        if (!provider.auditDate) {
          add({
            rule: "audit-missing",
            severity: "REVIEW",
            route: route.name,
            provider: provider.name,
            message: `provider "${provider.name}" claims verified-zdr with no auditDate`,
            fix: RULE_INFO["audit-missing"]!.fix,
          });
        } else {
          const audit = parseDate(provider.auditDate);
          if (audit === null || audit.getTime() > today.getTime()) {
            add({
              rule: "audit-date-invalid",
              severity: "REVIEW",
              route: route.name,
              provider: provider.name,
              message: `provider "${provider.name}" auditDate "${provider.auditDate}" is invalid or in the future`,
              fix: RULE_INFO["audit-date-invalid"]!.fix,
            });
          } else {
            const ageDays = Math.floor(
              (today.getTime() - audit.getTime()) / 86_400_000,
            );
            if (ageDays > AUDIT_MAX_AGE_DAYS) {
              add({
                rule: "audit-stale",
                severity: "REVIEW",
                route: route.name,
                provider: provider.name,
                message: `provider "${provider.name}" audit is ${ageDays} days old (quarterly window is ${AUDIT_MAX_AGE_DAYS} days)`,
                fix: RULE_INFO["audit-stale"]!.fix,
              });
            }
          }
        }
        if (!provider.auditSummaryUrl) {
          add({
            rule: "audit-summary-missing",
            severity: "REVIEW",
            route: route.name,
            provider: provider.name,
            message: `provider "${provider.name}" claims verified-zdr with no auditSummaryUrl`,
            fix: RULE_INFO["audit-summary-missing"]!.fix,
          });
        }
      }

      const zdrClaim =
        route.zdr === true ||
        provider.assurance === "verified-zdr" ||
        provider.assurance === "standard-zdr" ||
        provider.assurance === "self-attested";
      if (
        zdrClaim &&
        provider.retentionDays !== undefined &&
        provider.retentionDays > 0
      ) {
        add({
          rule: "retention-contradiction",
          severity: isSensitive(route) ? "EXPOSED" : "REVIEW",
          route: route.name,
          provider: provider.name,
          message: `provider "${provider.name}" claims ZDR but declares retentionDays=${provider.retentionDays}`,
          fix: RULE_INFO["retention-contradiction"]!.fix,
        });
      }

      if (provider.tee === true && route.fallback === "any") {
        add({
          rule: "tee-fallback-any",
          severity: route.dataClass === "public" ? "REVIEW" : "EXPOSED",
          route: route.name,
          provider: provider.name,
          message: `route "${route.name}" uses TEE provider "${provider.name}" but fallback is any`,
          fix: RULE_INFO["tee-fallback-any"]!.fix,
        });
      }
    }

    if (route.fallback === "any" && route.dataClass !== "public") {
      add({
        rule: "fallback-any-downgrade",
        severity: isSensitive(route) ? "EXPOSED" : "REVIEW",
        route: route.name,
        message: `route "${route.name}" (${route.dataClass}) allows fallback to any provider`,
        fix: RULE_INFO["fallback-any-downgrade"]!.fix,
      });
    }

    if (route.fallback === "same-assurance" && route.providers.length > 1) {
      const strongest = Math.max(
        ...route.providers.map((p) => ASSURANCE_RANK[p.assurance]),
      );
      for (const provider of route.providers) {
        const rank = ASSURANCE_RANK[provider.assurance];
        const belowRequired =
          required !== null && rank < ASSURANCE_RANK[required];
        if (belowRequired) {
          add({
            rule: "fallback-pool-weaker",
            severity: isSensitive(route) ? "EXPOSED" : "REVIEW",
            route: route.name,
            provider: provider.name,
            message: `route "${route.name}" promises same-assurance fallback but pool member "${provider.name}" is ${provider.assurance}, below ${required}`,
            fix: RULE_INFO["fallback-pool-weaker"]!.fix,
          });
        } else if (rank < strongest) {
          add({
            rule: "fallback-pool-weaker",
            severity: "REVIEW",
            route: route.name,
            provider: provider.name,
            message: `route "${route.name}" promises same-assurance fallback but pool member "${provider.name}" (${provider.assurance}) is weaker than the strongest pool member`,
            fix: RULE_INFO["fallback-pool-weaker"]!.fix,
          });
        }
      }
    }

    if (route.dataClass !== "public") {
      const missing: string[] = [];
      if (route.logging?.endpoint !== true) missing.push("endpoint");
      if (route.logging?.model !== true) missing.push("model");
      if (route.logging?.provider !== true) missing.push("provider");
      if (missing.length > 0) {
        add({
          rule: "logging-incomplete",
          severity: "REVIEW",
          route: route.name,
          message: `route "${route.name}" (${route.dataClass}) does not log: ${missing.join(", ")}`,
          fix: RULE_INFO["logging-incomplete"]!.fix,
        });
      }
    }
  }

  const scopeClasses = new Map<string, Set<string>>();
  const scopeRoutes = new Map<string, string[]>();
  for (const route of spec.routes) {
    if (!route.apiKeyScope) continue;
    if (!scopeClasses.has(route.apiKeyScope)) {
      scopeClasses.set(route.apiKeyScope, new Set());
      scopeRoutes.set(route.apiKeyScope, []);
    }
    scopeClasses.get(route.apiKeyScope)!.add(route.dataClass);
    scopeRoutes.get(route.apiKeyScope)!.push(route.name);
  }
  for (const [scope, classes] of scopeClasses) {
    if (
      classes.has("public") &&
      (classes.has("confidential") || classes.has("regulated"))
    ) {
      const routes = scopeRoutes.get(scope)!;
      add({
        rule: "api-key-scope-mixing",
        severity: "REVIEW",
        route: routes.join(", "),
        message: `apiKeyScope "${scope}" serves both public and confidential/regulated routes (${routes.join(", ")})`,
        fix: RULE_INFO["api-key-scope-mixing"]!.fix,
      });
    }
  }

  return findings;
}

function allowMatches(entry: AllowEntry, finding: Finding): boolean {
  if (entry.rule !== finding.rule) return false;
  if (entry.route !== undefined && entry.route !== finding.route) {
    return false;
  }
  if (entry.provider !== undefined && entry.provider !== finding.provider) {
    return false;
  }
  return true;
}

export function checkSpec(spec: RoutesSpec, today: Date): CheckResult {
  const raw = collectFindings(spec, today);
  const entries: AllowEntry[] = [
    ...(spec.allow ?? []),
    ...spec.routes.flatMap((r) => r.allow ?? []),
  ];
  const findings: Finding[] = [];
  const suppressed: Suppressed[] = [];
  const allowFindings: Finding[] = [];

  for (const entry of entries) {
    const routeLabel = entry.route ?? "(all routes)";
    if (!entry.owner || !entry.expiry || !entry.rationale) {
      allowFindings.push({
        rule: "allowlist-invalid",
        severity: "REVIEW",
        route: routeLabel,
        provider: entry.provider,
        message: `allow entry for rule "${entry.rule}" on ${routeLabel} is missing owner, expiry or rationale and does not suppress anything`,
        fix: RULE_INFO["allowlist-invalid"]!.fix,
      });
      continue;
    }
    const expiry = parseDate(entry.expiry);
    if (expiry === null) {
      allowFindings.push({
        rule: "allowlist-invalid",
        severity: "REVIEW",
        route: routeLabel,
        provider: entry.provider,
        message: `allow entry for rule "${entry.rule}" on ${routeLabel} has invalid expiry "${entry.expiry}"`,
        fix: RULE_INFO["allowlist-invalid"]!.fix,
      });
      continue;
    }
    if (expiry.getTime() < today.getTime()) {
      allowFindings.push({
        rule: "allowlist-expired",
        severity: "REVIEW",
        route: routeLabel,
        provider: entry.provider,
        message: `allow entry for rule "${entry.rule}" on ${routeLabel} expired on ${entry.expiry} (owner ${entry.owner})`,
        fix: RULE_INFO["allowlist-expired"]!.fix,
      });
    }
  }

  const validEntries = entries.filter((entry) => {
    if (!entry.owner || !entry.expiry || !entry.rationale) return false;
    const expiry = parseDate(entry.expiry);
    return expiry !== null && expiry.getTime() >= today.getTime();
  });

  for (const finding of raw) {
    const entry = validEntries.find((e) => allowMatches(e, finding));
    if (entry) {
      suppressed.push({
        finding,
        owner: entry.owner!,
        expiry: entry.expiry!,
        rationale: entry.rationale!,
      });
    } else {
      findings.push(finding);
    }
  }

  const all = [...findings, ...allowFindings];
  all.sort((a, b) => {
    const sev = (s: Severity) => (s === "EXPOSED" ? 0 : 1);
    return (
      sev(a.severity) - sev(b.severity) ||
      a.route.localeCompare(b.route) ||
      a.rule.localeCompare(b.rule)
    );
  });

  const verdict: Verdict = all.some((f) => f.severity === "EXPOSED")
    ? "EXPOSED"
    : all.length > 0
      ? "REVIEW"
      : "CLEAR";

  return {
    verdict,
    findings: all,
    suppressed,
    routesChecked: spec.routes.length,
    today: today.toISOString().slice(0, 10),
  };
}

export function findingKey(finding: Finding): string {
  return `${finding.rule}|${finding.route}|${finding.provider ?? ""}`;
}
