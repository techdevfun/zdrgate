# zdrgate

Your team sends source code and customer records through an LLM router, but the route only has a self-attested ZDR badge behind it.
zdrgate is a GitHub Action and CLI that gates each route on proof matched to its data class: audited vs self-attested assurance, fallback that cannot silently downgrade, and audits that are still inside their quarter.

![zdrgate demo: exposed, review and clear route specs](demo/zdrgate-demo.gif)

## Why

Zero data retention used to be one badge. It is now a ladder: provisional and safety-retention providers, standard ZDR that a provider attests to itself, and verified ZDR backed by a quarterly independent audit or a vendor security assessment. Existing ZDR users can stay on the standard tier, and verified-only routing is an opt-in, so "ZDR is on" no longer answers the operator question.

The operator question is which data class deserves which proof. A public FAQ draft and a customer record should not travel under the same promise just because both fit in one API key. Price picks the endpoint; proof should pick the shortlist.

zdrgate makes that decision a file in git and a gate in CI. Declare your routes once, and every pull request that weakens the proof behind a route fails with the exact rule, route and fix.

## Quick start

zdrgate is not published to npm yet, so install from source (Node 20 or newer, zero runtime dependencies):

```bash
git clone https://github.com/techdevfun/zdrgate.git
cd zdrgate
npm ci
npm run build
node dist/cli.js init routes.json
node dist/cli.js check routes.json
```

Or run the three bundled examples (audit dates are pinned, hence `--today`):

```bash
node dist/cli.js check examples/exposed.routes.json --today 2026-12-23  # EXPOSED, exit 1
node dist/cli.js check examples/review.routes.json --today 2026-12-23   # REVIEW, exit 2
node dist/cli.js check examples/clear.routes.json --today 2026-12-23    # CLEAR, exit 0
```

## GitHub Action

```yaml
- uses: techdevfun/zdrgate@v0.1.0
  with:
    spec: routes.json
    fail-on: review
    sarif: zdrgate.sarif
```

The action writes a step summary, exposes a `verdict` output
(`EXPOSED`, `REVIEW` or `CLEAR`), and can emit SARIF for code scanning.
Pin the action to a full commit SHA if your policy requires it.

## The routes file

```json
{
  "routes": [
    {
      "name": "customer-records",
      "dataClass": "confidential",
      "gateway": "your-router",
      "apiKeyScope": "confidential-only",
      "providers": [
        {
          "name": "audited-provider",
          "assurance": "verified-zdr",
          "auditDate": "2026-12-15",
          "auditSummaryUrl": "https://example.com/audit-summary",
          "retentionDays": 0
        }
      ],
      "fallback": "deny",
      "logging": { "endpoint": true, "model": true, "provider": true }
    }
  ]
}
```

- `dataClass`: `public`, `internal`, `confidential` or `regulated`.
- `assurance`: `verified-zdr`, `standard-zdr`, `self-attested`,
  `safety-retention`, `provisional` or `unknown`.
- `fallback`: `deny`, `same-assurance` or `any`.
- Optional per provider: `auditDate`, `auditSummaryUrl`, `tee`,
  `retentionDays`. Optional per route: `apiKeyScope`, `zdr`, `allow`.

## What it checks

| Rule | Fires when |
| --- | --- |
| `assurance-below-data-class` | Confidential/regulated route below `verified-zdr` (EXPOSED), or internal below `standard-zdr` (REVIEW) |
| `fallback-any-downgrade` | `fallback: any` on a confidential/regulated route (EXPOSED) |
| `fallback-pool-weaker` | Same-assurance fallback pool contains a weaker provider |
| `audit-missing` / `audit-stale` / `audit-summary-missing` | Verified claim with no audit date, an audit older than 92 days, or no summary link (REVIEW) |
| `logging-incomplete` | Internal or higher route does not log endpoint, model and provider (REVIEW) |
| `api-key-scope-mixing` | One key scope serves both public and confidential routes (REVIEW) |
| `tee-fallback-any` | TEE provider whose route can fall back to any endpoint (EXPOSED) |
| `retention-contradiction` | `retentionDays > 0` on a ZDR-claiming provider |
| `no-providers` | Route declares an empty provider pool |
| `allowlist-invalid` / `allowlist-expired` | Exception without owner, expiry and rationale, or past its expiry |

Verdicts: `EXPOSED` exits 1, `REVIEW` exits 2, `CLEAR` exits 0.
`--fail-on exposed` lets REVIEW pass; `--fail-on never` always exits 0.
`--today YYYY-MM-DD` pins the date used for audit staleness, which keeps
CI and tests deterministic.

Exceptions are first-class but never silent. An `allow` entry only
suppresses a finding when it carries an `owner`, an `expiry` date and a
`rationale`; suppressed findings are still printed, and expired entries
stop suppressing so the risk decision gets re-made.

## Commands

```bash
node dist/cli.js check routes.json [--json] [--sarif [path]] [--summary [path]]
node dist/cli.js explain audit-stale
node dist/cli.js playbook routes.json
node dist/cli.js init routes.json
node dist/cli.js diff routes.json --baseline routes.baseline.json
```

`diff` also accepts a previous `--json` report as the baseline, so CI can
fail only on new findings while a known backlog is being burned down.

## Honest limits

- The check is only as good as the declared spec. If a provider's real
  tier, audit date or retention differs from what you wrote, zdrgate
  cannot know.
- zdrgate does not verify a provider's audit, probe endpoints, or route
  traffic. Canary probes can catch prompt reuse; audits inspect deletion
  paths such as logs, caches and storage. This tool replaces neither. It
  makes your declared policy fail CI when proof and data class stop
  matching.
- The 92-day audit window is a quarterly approximation, not a rule every
  gateway publishes. That is why staleness is REVIEW, not EXPOSED.
- Gateways and DLP platforms beat this tool at live enforcement and
  content classification. zdrgate is the offline policy gate in front of
  them, not a replacement.

## Roadmap

- Import provider tiers and audit dates from gateway listings instead of
  hand-declaring them.
- Suggest-only fixes that print a patch for the routes file.
- Webhook digest for audit-expiry warnings before the quarter lapses.
- Publish to npm and list on the GitHub Marketplace.

## Development

```bash
npm ci
npm test        # build + unit and e2e tests
npm run lint    # eslint + prettier
npm run preflight
```

See [docs/rules.md](docs/rules.md) for the rule catalogue and
[examples/](examples/) for the three verdict fixtures. The demo GIF is
rendered from [demo/transcript.txt](demo/transcript.txt), captured from
real CLI runs by `scripts/capture-demo.sh`.

## License

MIT. See [LICENSE](LICENSE).
