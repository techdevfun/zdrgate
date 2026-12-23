import assert from "node:assert/strict";
import test from "node:test";
import { parseSpec } from "../dist/spec.js";
import { checkSpec } from "../dist/rules.js";

const TODAY = new Date("2026-12-23T00:00:00Z");

function route(overrides = {}) {
  return {
    name: "r1",
    dataClass: "confidential",
    gateway: "router",
    providers: [
      {
        name: "audited",
        assurance: "verified-zdr",
        auditDate: "2026-12-15",
        auditSummaryUrl: "https://example.com/audit",
        retentionDays: 0,
      },
    ],
    fallback: "deny",
    logging: { endpoint: true, model: true, provider: true },
    ...overrides,
  };
}

function check(routes, extra = {}) {
  return checkSpec(parseSpec(JSON.stringify({ routes, ...extra })), TODAY);
}

function rules(result) {
  return result.findings.map((f) => f.rule);
}

test("clear confidential verified route passes", () => {
  const result = check([route()]);
  assert.equal(result.verdict, "CLEAR");
  assert.equal(result.findings.length, 0);
});

for (const assurance of [
  "standard-zdr",
  "self-attested",
  "safety-retention",
  "provisional",
  "unknown",
]) {
  test(`confidential on ${assurance} is EXPOSED`, () => {
    const result = check([route({ providers: [{ name: "p", assurance }] })]);
    assert.equal(result.verdict, "EXPOSED");
    assert.ok(rules(result).includes("assurance-below-data-class"));
  });
}

test("regulated on standard-zdr is EXPOSED", () => {
  const result = check([
    route({
      dataClass: "regulated",
      providers: [{ name: "p", assurance: "standard-zdr" }],
    }),
  ]);
  assert.equal(result.verdict, "EXPOSED");
});

test("internal on standard-zdr is CLEAR", () => {
  const result = check([
    route({
      dataClass: "internal",
      providers: [{ name: "p", assurance: "standard-zdr" }],
    }),
  ]);
  assert.equal(result.verdict, "CLEAR");
});

for (const assurance of [
  "self-attested",
  "safety-retention",
  "provisional",
  "unknown",
]) {
  test(`internal on ${assurance} is REVIEW`, () => {
    const result = check([
      route({
        dataClass: "internal",
        providers: [{ name: "p", assurance }],
      }),
    ]);
    assert.equal(result.verdict, "REVIEW");
    assert.ok(rules(result).includes("assurance-below-data-class"));
  });
}

test("public on unknown is CLEAR", () => {
  const result = check([
    route({
      dataClass: "public",
      providers: [{ name: "p", assurance: "unknown" }],
      fallback: "any",
      logging: undefined,
    }),
  ]);
  assert.equal(result.verdict, "CLEAR");
});

test("fallback any on confidential is EXPOSED", () => {
  const result = check([route({ fallback: "any" })]);
  assert.equal(result.verdict, "EXPOSED");
  assert.ok(rules(result).includes("fallback-any-downgrade"));
});

test("fallback any on internal is REVIEW", () => {
  const result = check([
    route({
      dataClass: "internal",
      providers: [{ name: "p", assurance: "standard-zdr" }],
      fallback: "any",
    }),
  ]);
  assert.equal(result.verdict, "REVIEW");
  assert.ok(rules(result).includes("fallback-any-downgrade"));
});

test("same-assurance pool below required tier is EXPOSED", () => {
  const result = check([
    route({
      fallback: "same-assurance",
      providers: [
        {
          name: "audited",
          assurance: "verified-zdr",
          auditDate: "2026-12-15",
          auditSummaryUrl: "https://example.com/audit",
        },
        { name: "weak", assurance: "standard-zdr" },
      ],
    }),
  ]);
  assert.equal(result.verdict, "EXPOSED");
  assert.ok(rules(result).includes("fallback-pool-weaker"));
});

test("same-assurance pool weaker than strongest is REVIEW", () => {
  const result = check([
    route({
      dataClass: "internal",
      fallback: "same-assurance",
      providers: [
        {
          name: "audited",
          assurance: "verified-zdr",
          auditDate: "2026-12-15",
          auditSummaryUrl: "https://example.com/audit",
        },
        { name: "attested", assurance: "standard-zdr" },
      ],
    }),
  ]);
  assert.equal(result.verdict, "REVIEW");
  assert.ok(rules(result).includes("fallback-pool-weaker"));
});

test("same-assurance equal pool is CLEAR", () => {
  const result = check([
    route({
      fallback: "same-assurance",
      providers: [
        {
          name: "a",
          assurance: "verified-zdr",
          auditDate: "2026-12-15",
          auditSummaryUrl: "https://example.com/a",
        },
        {
          name: "b",
          assurance: "verified-zdr",
          auditDate: "2026-11-20",
          auditSummaryUrl: "https://example.com/b",
        },
      ],
    }),
  ]);
  assert.equal(result.verdict, "CLEAR");
});

test("verified without auditDate is REVIEW audit-missing", () => {
  const result = check([
    route({
      providers: [
        {
          name: "p",
          assurance: "verified-zdr",
          auditSummaryUrl: "https://example.com/audit",
        },
      ],
    }),
  ]);
  assert.equal(result.verdict, "REVIEW");
  assert.ok(rules(result).includes("audit-missing"));
});

test("audit older than 92 days is REVIEW audit-stale", () => {
  const result = check([
    route({
      providers: [
        {
          name: "p",
          assurance: "verified-zdr",
          auditDate: "2026-09-21",
          auditSummaryUrl: "https://example.com/audit",
        },
      ],
    }),
  ]);
  assert.ok(rules(result).includes("audit-stale"));
});

test("audit exactly 92 days old is not stale", () => {
  const result = check([
    route({
      providers: [
        {
          name: "p",
          assurance: "verified-zdr",
          auditDate: "2026-09-22",
          auditSummaryUrl: "https://example.com/audit",
        },
      ],
    }),
  ]);
  assert.equal(result.verdict, "CLEAR");
});

test("verified without summary url is REVIEW", () => {
  const result = check([
    route({
      providers: [
        { name: "p", assurance: "verified-zdr", auditDate: "2026-12-15" },
      ],
    }),
  ]);
  assert.ok(rules(result).includes("audit-summary-missing"));
});

test("future audit date is REVIEW audit-date-invalid", () => {
  const result = check([
    route({
      providers: [
        {
          name: "p",
          assurance: "verified-zdr",
          auditDate: "2027-01-01",
          auditSummaryUrl: "https://example.com/audit",
        },
      ],
    }),
  ]);
  assert.ok(rules(result).includes("audit-date-invalid"));
});

test("malformed audit date is REVIEW audit-date-invalid", () => {
  const result = check([
    route({
      providers: [
        {
          name: "p",
          assurance: "verified-zdr",
          auditDate: "15/12/2026",
          auditSummaryUrl: "https://example.com/audit",
        },
      ],
    }),
  ]);
  assert.ok(rules(result).includes("audit-date-invalid"));
});

test("missing logging fields on internal route is REVIEW", () => {
  const result = check([
    route({
      dataClass: "internal",
      providers: [{ name: "p", assurance: "standard-zdr" }],
      logging: { endpoint: true },
    }),
  ]);
  assert.equal(result.verdict, "REVIEW");
  const finding = result.findings.find((f) => f.rule === "logging-incomplete");
  assert.match(finding.message, /model, provider/);
});

test("missing logging on public route is not flagged", () => {
  const result = check([
    route({
      dataClass: "public",
      providers: [{ name: "p", assurance: "unknown" }],
      logging: undefined,
    }),
  ]);
  assert.equal(result.verdict, "CLEAR");
});

test("shared key scope public plus confidential is REVIEW", () => {
  const result = check([
    route({ name: "secret", apiKeyScope: "shared" }),
    route({
      name: "faq",
      dataClass: "public",
      apiKeyScope: "shared",
      providers: [{ name: "p", assurance: "unknown" }],
      fallback: "any",
    }),
  ]);
  assert.equal(result.verdict, "REVIEW");
  assert.ok(rules(result).includes("api-key-scope-mixing"));
});

test("split key scopes are CLEAR", () => {
  const result = check([
    route({ name: "secret", apiKeyScope: "conf-only" }),
    route({
      name: "faq",
      dataClass: "public",
      apiKeyScope: "public-only",
      providers: [{ name: "p", assurance: "unknown" }],
      fallback: "any",
    }),
  ]);
  assert.equal(result.verdict, "CLEAR");
});

test("tee provider with fallback any is EXPOSED", () => {
  const result = check([
    route({
      fallback: "any",
      providers: [
        {
          name: "enclave",
          assurance: "verified-zdr",
          auditDate: "2026-12-15",
          auditSummaryUrl: "https://example.com/audit",
          tee: true,
        },
      ],
    }),
  ]);
  assert.equal(result.verdict, "EXPOSED");
  assert.ok(rules(result).includes("tee-fallback-any"));
});

test("tee provider with fallback deny is CLEAR", () => {
  const result = check([
    route({
      providers: [
        {
          name: "enclave",
          assurance: "verified-zdr",
          auditDate: "2026-12-15",
          auditSummaryUrl: "https://example.com/audit",
          tee: true,
          retentionDays: 0,
        },
      ],
    }),
  ]);
  assert.equal(result.verdict, "CLEAR");
});

test("retentionDays above zero on verified provider is EXPOSED", () => {
  const result = check([
    route({
      providers: [
        {
          name: "p",
          assurance: "verified-zdr",
          auditDate: "2026-12-15",
          auditSummaryUrl: "https://example.com/audit",
          retentionDays: 30,
        },
      ],
    }),
  ]);
  assert.equal(result.verdict, "EXPOSED");
  assert.ok(rules(result).includes("retention-contradiction"));
});

test("retention contradiction on internal standard route is REVIEW", () => {
  const result = check([
    route({
      dataClass: "internal",
      providers: [{ name: "p", assurance: "standard-zdr", retentionDays: 7 }],
    }),
  ]);
  assert.equal(result.verdict, "REVIEW");
  assert.ok(rules(result).includes("retention-contradiction"));
});

test("route-level zdr claim with retention is flagged", () => {
  const result = check([
    route({
      dataClass: "internal",
      zdr: true,
      providers: [
        { name: "p", assurance: "safety-retention", retentionDays: 7 },
      ],
    }),
  ]);
  assert.ok(rules(result).includes("retention-contradiction"));
});

test("empty provider pool on confidential is EXPOSED", () => {
  const result = check([route({ providers: [] })]);
  assert.equal(result.verdict, "EXPOSED");
  assert.ok(rules(result).includes("no-providers"));
});

test("valid allow entry suppresses and is reported", () => {
  const result = check([route({ fallback: "any" })], {
    allow: [
      {
        rule: "fallback-any-downgrade",
        route: "r1",
        owner: "platform-team",
        expiry: "2027-01-31",
        rationale: "gateway contract pins fallback pool until migration",
      },
    ],
  });
  assert.equal(result.verdict, "CLEAR");
  assert.equal(result.suppressed.length, 1);
  assert.equal(result.suppressed[0].owner, "platform-team");
});

test("allow entry without owner does not suppress", () => {
  const result = check([route({ fallback: "any" })], {
    allow: [
      {
        rule: "fallback-any-downgrade",
        route: "r1",
        expiry: "2027-01-31",
        rationale: "missing owner",
      },
    ],
  });
  assert.equal(result.verdict, "EXPOSED");
  assert.ok(rules(result).includes("allowlist-invalid"));
  assert.ok(rules(result).includes("fallback-any-downgrade"));
});

test("expired allow entry returns the original finding", () => {
  const result = check([route({ fallback: "any" })], {
    allow: [
      {
        rule: "fallback-any-downgrade",
        route: "r1",
        owner: "platform-team",
        expiry: "2026-12-01",
        rationale: "was temporary",
      },
    ],
  });
  assert.equal(result.verdict, "EXPOSED");
  assert.ok(rules(result).includes("allowlist-expired"));
  assert.ok(rules(result).includes("fallback-any-downgrade"));
});

test("per-route allow entry suppresses matching provider finding", () => {
  const result = check([
    route({
      providers: [{ name: "p", assurance: "standard-zdr" }],
      allow: [
        {
          rule: "assurance-below-data-class",
          provider: "p",
          owner: "security",
          expiry: "2027-02-01",
          rationale: "contract exception while audit completes",
        },
      ],
    }),
  ]);
  assert.equal(result.verdict, "CLEAR");
  assert.equal(result.suppressed.length, 1);
});

test("allow entry for another route does not suppress", () => {
  const result = check([route({ fallback: "any" })], {
    allow: [
      {
        rule: "fallback-any-downgrade",
        route: "other",
        owner: "platform-team",
        expiry: "2027-01-31",
        rationale: "different route",
      },
    ],
  });
  assert.equal(result.verdict, "EXPOSED");
});

test("parseSpec rejects unknown assurance", () => {
  assert.throws(
    () =>
      parseSpec(
        JSON.stringify({
          routes: [route({ providers: [{ name: "p", assurance: "gold" }] })],
        }),
      ),
    /assurance/,
  );
});

test("parseSpec rejects duplicate route names", () => {
  assert.throws(
    () => parseSpec(JSON.stringify({ routes: [route(), route()] })),
    /duplicate/,
  );
});

test("parseSpec rejects empty routes", () => {
  assert.throws(() => parseSpec('{"routes":[]}'), /must not be empty/);
});

test("parseSpec rejects invalid JSON", () => {
  assert.throws(() => parseSpec("not json"), /invalid JSON/);
});

test("findings sort EXPOSED before REVIEW", () => {
  const result = check([
    route({
      fallback: "any",
      logging: { endpoint: false, model: true, provider: true },
    }),
  ]);
  assert.equal(result.findings[0].severity, "EXPOSED");
});
