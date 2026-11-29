# Crossload — competitive research

Research date: 2026-11-29. Method: live web searches plus direct fetches of npm registry JSON (`registry.npmjs.org/<pkg>/latest`; npmjs.com HTML 403s from this environment) and project docs. Every URL cited below was actually fetched; 404 responses are reported as 404s, not as evidence of a working package.

## Comparison table

| Tool (fetched source) | What it actually does | Executes package code? | Conditions covered | Gap relative to Crossload |
|---|---|---|---|---|
| [publint](https://registry.npmjs.org/publint/latest) / [lint rules](https://publint.dev/rules) | "Lint packaging errors." Rules check `exports`/`main`/`types`/`bin`, condition ordering, file existence, ESM/CJS *format interpretation*, `browser` conflicts, etc. Rules are metadata/file checks (e.g. `EXPORTS_VALUE_CONFLICTS_WITH_BROWSER` reasons about a `worker` path statically). | No — rules are static; it does not import the entry. | Reasons about `import`/`require`/`browser`/`worker`/`types` *strings* in package.json, not runtime realms. | Cannot catch code that parses and resolves but throws at import time when `window`/`document` are absent, or under a worker global. |
| [@arethetypeswrong/cli (`attw`)](https://registry.npmjs.org/@arethetypeswrong%2Fcli/latest) / [project site](https://arethetypeswrong.github.io/) | "A CLI tool for arethetypeswrong.github.io"; the site describes it as a tool for analyzing TypeScript types of npm packages (resolution/"masquerading" problems). | No. | TypeScript type resolution under module systems. | No JS execution, no worker/no-DOM realms, no timeouts or duration data. |
| [`attw` (bare name)](https://registry.npmjs.org/attw/latest) | Unrelated: a v1.0.0 "Placeholder to prevent dependency confusion" published by Aikido Security. | n/a | n/a | Name collision only; not the Are The Types Wrong CLI. |
| [validate-package-exports](https://registry.npmjs.org/validate-package-exports/latest) / [README on npm.io](https://npm.io/package/validate-package-exports) / [GitHub](https://github.com/webdeveric/validate-package-exports) | "Validate your package.json exports actually exist, have valid syntax, and can be imported or required without issues." Reporters: text/json/ndjson/sarif/github; options include `--check` (check JS syntax), `--strict-module-type`, `--dev-condition`. This is the closest competitor found. | Its description claims import/require validation; the fetched README does **not** document isolated child processes or per-condition timeouts. | `import` and `require` (plus custom dev conditions for packing). No worker or no-DOM condition is documented. | No documented four-condition matrix, no worker/nodom realm emulation, no timeout containment, no per-condition `{ok, error, code, durationMs}` verdicts. |
| [list-exports](https://registry.npmjs.org/list-exports/latest) | "Given a package name and a version number, or a path to a package.json, what specifiers does it expose?" | No. | Resolved specifier names. | Enumeration, not execution. |
| [package-exports](https://registry.npmjs.org/package-exports/latest) | "Get the exports of a package." | No. | Exports metadata. | Enumeration, not execution. |
| [node-exports-info](https://registry.npmjs.org/node-exports-info/latest) | "Info about node `exports` field support: version ranges, categories, etc." | No. | Which Node versions support which exports features. | Compatibility of the *field*, not of the code. |
| [resolve](https://registry.npmjs.org/resolve/latest) | "resolve like require.resolve() on behalf of files asynchronously and synchronously." | Resolves a path; does not execute the target. | Node resolution algorithm. | Building block, not a verifier. |
| [import-cjs](https://registry.npmjs.org/import-cjs/latest) | "Import CommonJS modules in the safe way" (tiny helper, single dependency on `import-commonjs`). | Imports a CJS module as a utility. | CJS only. | A helper for consumers, not a matrix/reporting tool. |
| [check-esm](https://registry.npmjs.org/check-esm/latest) | "check all imports or required modules ... and check if the file is a ES Module or a CJS/JS Module or Script." | Inspects module kind. | ESM vs CJS classification. | Classification, not runtime realm testing. |
| `esm-check`, `package-entry-points`, `arethetypeswrong` | Registry returned **404** for [`esm-check/latest`](https://registry.npmjs.org/esm-check/latest) and the [full packument](https://registry.npmjs.org/esm-check), for [`package-entry-points/latest`](https://registry.npmjs.org/package-entry-points/latest) and the [full packument](https://registry.npmjs.org/package-entry-points), and for [`arethetypeswrong/latest`](https://registry.npmjs.org/arethetypeswrong/latest). | n/a | n/a | Could not be evaluated; 404 is not proof they never existed. |

## The exact differentiated claim

Among the tools whose sources were fetched, none offers a **runtime verdict matrix for one entry point across four isolated execution conditions** — ESM, CJS, a Web-Worker-like global (`self`/`postMessage`, no `window`/`document`), and a no-DOM realm (`window`/`document`/`navigator` deleted) — with a per-condition timeout and a deterministic per-condition result containing `ok`, error/code, and duration. The mainstream packaging checkers ([publint](https://publint.dev/rules), [@arethetypeswrong/cli](https://arethetypeswrong.github.io/)) validate metadata and types; the resolution tools ([list-exports](https://registry.npmjs.org/list-exports/latest), [package-exports](https://registry.npmjs.org/package-exports/latest), [node-exports-info](https://registry.npmjs.org/node-exports-info/latest), [resolve](https://registry.npmjs.org/resolve/latest)) enumerate or resolve specifiers; and the only fetched tool that claims import/require validation ([validate-package-exports](https://github.com/webdeveric/validate-package-exports)) documents no worker/no-DOM conditions and no child-process timeout matrix. Crossload's claim is therefore specifically about *what happens when the code is actually loaded in each realm*, not about whether package.json is well-formed. This is an absence-of-evidence claim from the sources checked, not a proof that no such tool exists anywhere.

## What remains unverified

- No competitor was installed or executed. Claims about their internals (especially whether `validate-package-exports` runs imports in subprocesses, with what timeout) come only from registry metadata and READMEs.
- The registry 404s for `esm-check`, `package-entry-points`, and `arethetypeswrong` were not cross-checked against GitHub or archived npm data; they may have been renamed, unpublished, or never published.
- The GitHub READMEs for publint and arethetypeswrong timed out on fetch. Their behaviour is described from the published rules page, project site, and registry metadata only.
- No real third-party npm package was tested. It is unverified that the four planned conditions reproduce the exact globals of real Web Workers, service workers, SSR runtimes, or bundler `worker` conditions.
- Deleting only `window`, `document`, and `navigator` may not remove every browser global (`self`, `globalThis` aliases, `location`, DOM constructors); the adequacy of the no-DOM emulation is untested.
- The claim that timeouts provide containment (not a sandbox) is a design statement in [PLAN.md](../PLAN.md), not a security property verified here.
- The search set was limited to the named packages and the queries used; a paid SaaS or a tool under an unknown name could cover part of this matrix.

## Sources fetched

- https://registry.npmjs.org/publint/latest
- https://publint.dev/rules
- https://registry.npmjs.org/@arethetypeswrong%2Fcli/latest
- https://arethetypeswrong.github.io/
- https://registry.npmjs.org/attw/latest
- https://registry.npmjs.org/esm-check/latest
- https://registry.npmjs.org/esm-check
- https://registry.npmjs.org/package-entry-points/latest
- https://registry.npmjs.org/package-entry-points
- https://registry.npmjs.org/arethetypeswrong/latest
- https://registry.npmjs.org/validate-package-exports/latest
- https://npm.io/package/validate-package-exports
- https://github.com/webdeveric/validate-package-exports
- https://registry.npmjs.org/list-exports/latest
- https://registry.npmjs.org/package-exports/latest
- https://registry.npmjs.org/node-exports-info/latest
- https://registry.npmjs.org/resolve/latest
- https://registry.npmjs.org/import-cjs/latest
- https://registry.npmjs.org/check-esm/latest
