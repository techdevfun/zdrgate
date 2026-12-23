# Examples

Synthetic route specs. Provider names and audit URLs are placeholders;
replace them with your gateway's real listings.

Audit dates in these examples are pinned, so run them with a fixed
`--today` to get the documented verdicts at any later date:

```bash
node dist/cli.js check examples/exposed.routes.json --today 2026-12-23
# verdict EXPOSED, exit 1: confidential data on a self-attested badge,
# fallback to any provider, TEE route that can fall back, retention
# contradiction, missing endpoint/provider logging, shared key scope.

node dist/cli.js check examples/review.routes.json --today 2026-12-23
# verdict REVIEW, exit 2: verified audit past the quarterly window,
# internal route missing model logging.

node dist/cli.js check examples/clear.routes.json --today 2026-12-23
# verdict CLEAR, exit 0: confidential route on fresh audited providers,
# same-assurance fallback, full logging, split key scopes.
```
