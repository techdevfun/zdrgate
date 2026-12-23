# Contributing

Thanks for helping make route proof checkable.

```bash
npm ci
npm test
npm run lint
npm run preflight
```

- Keep the runtime dependency-free and offline. New checks read the
  declared spec only; anything that probes a live endpoint belongs in a
  separate, explicitly opted-in command.
- Every rule needs a unit test for the firing case and the clean case,
  plus an entry in `docs/rules.md` and `explain`.
- Examples must stay synthetic: placeholder provider names and audit
  URLs, pinned `--today` dates.
- Public content is English only; `npm run preflight` enforces it.
