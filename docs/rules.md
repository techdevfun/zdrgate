# Rule catalogue

Run `node dist/cli.js explain <rule>` for the same text from the CLI.

## Assurance ladder

From strongest to weakest proof: `verified-zdr` (standard ZDR plus a
quarterly independent audit or a passed vendor security assessment),
`standard-zdr` (provider-attested zero retention), `self-attested`
(provider claim without the standard tier's testing), `safety-retention`
(prompts may be kept to detect abuse, never for training), `provisional`
(new or unverified provider), `unknown`.

Required proof by data class: `confidential` and `regulated` need
`verified-zdr`; `internal` needs at least `standard-zdr`; `public` has no
floor.

## Rules

- `assurance-below-data-class` (EXPOSED for confidential/regulated,
  REVIEW for internal): a provider in the pool sits below the required
  tier. Fix by moving the route to a stronger provider or reclassifying
  the data only if it truly allows it.
- `fallback-any-downgrade` (EXPOSED for confidential/regulated, REVIEW
  for internal): fallback to any provider can hand prompts to weaker
  proof with no config change. Use `deny` or `same-assurance`.
- `fallback-pool-weaker`: the same-assurance label is only as strong as
  the weakest pool member. Below the required tier is EXPOSED on
  sensitive routes; below the strongest member is REVIEW.
- `audit-missing`, `audit-stale`, `audit-summary-missing`,
  `audit-date-invalid` (REVIEW): verified claims need a real, current
  audit date (92-day quarterly window) and a public summary link.
- `logging-incomplete` (REVIEW): internal and higher routes must log
  endpoint, model and provider so a request can be reconstructed later.
- `api-key-scope-mixing` (REVIEW): one `apiKeyScope` serving both public
  and confidential/regulated routes makes the strict policy
  unenforceable. Split scopes by data class.
- `tee-fallback-any` (EXPOSED, REVIEW on public routes): enclave routing
  stops protecting data the moment fallback leaves the enclave.
- `retention-contradiction`: `retentionDays > 0` next to a ZDR claim.
  EXPOSED on confidential/regulated routes, REVIEW otherwise.
- `no-providers`: an empty pool either fails closed at runtime or
  inherits an unreviewed gateway default.
- `allowlist-invalid` / `allowlist-expired` (REVIEW): exceptions need an
  owner, an expiry date and a rationale. Expired exceptions stop
  suppressing and the original finding returns.

## Exit codes

`EXPOSED` exits 1, `REVIEW` exits 2, `CLEAR` exits 0 by default.
`--fail-on exposed` downgrades REVIEW to exit 0; `--fail-on never`
always exits 0. Usage and file errors exit 3.
