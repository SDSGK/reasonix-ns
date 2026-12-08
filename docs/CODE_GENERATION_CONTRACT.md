---
owner: @esengine
backup: @SivanCola
status: active
reviewed: 2026-12-08
---

# Code generation contract

## Scope

This contract states what a generated change must satisfy before it is offered for review.
It covers the Go kernel, the `desktop/` module, the Studio SPA under `desktop/frontend-next/`, the scripts and the documentation.

Each rule names the gate that enforces it and the finding it produces.
The gate is the authority; this file is the checklist that reaches the gate before a CI round trip does.

In sections E through H a path is relative to `desktop/frontend-next/`.
Every other path is relative to the repository root.

A rule the change can trip is a rule the change satisfies first.
A rule the change cannot satisfy carries its reason in the PR description, never a widened baseline.

## Rules

### A. Size and complexity

| ID | Rule | Gate | Finding |
| --- | --- | --- | --- |
| A1 | A non-test `.go`, `.ts` or `.tsx` file MUST stay within 800 lines. Test files and `desktop/frontend-next/src/i18n/` are exempt. | `file-size` | `N lines exceeds the 800-line ceiling` |
| A2 | A function body MUST stay within 120 lines, and its cyclomatic complexity within 30. Test files are exempt. | `function-size`, `complexity` | `N lines, over the 120-line limit` |
| A3 | A file already over 800 lines MUST NOT grow: the baseline pins the overflow, so one added line fails. `src/ui/Workspaces.tsx`, `src/ui/Composer.tsx`, `src/ui/Pane.tsx` and `src/ui/Transcript.tsx` are already over. | `file-size` baseline | same as A1 |
| A4 | `app.css` and `studio.css` MUST NOT grow. Their line budget only stops growth. | `css-size` | `stylesheet length is held at its recorded budget` |
| A5 | A new `!important` declaration MUST NOT be added to a stylesheet under `desktop/frontend-next/src/styles/`. | `css-important` | `stylesheet carries !important declarations` |

### B. Comments and markers

| ID | Rule | Gate | Finding |
| --- | --- | --- | --- |
| B1 | A comment block MUST stay within 8 lines for a package, 40 in `doc.go`, 5 for a declaration, 3 for a struct field and 3 for a floating comment. Test files are held to the same budget. | `essay` | `N-line comment block exceeds the N-line limit for this position` |
| B2 | A section banner (`// ==== ====`, `// ---- ----`, `// --- Title ---`) MUST NOT be written. | `banner` | `section-banner separator` |
| B3 | Code MUST NOT be left behind in a comment, including a block of the previous implementation. | `commented-code` | `commented-out code` |
| B4 | `FIXME` MUST NOT be written. `TODO` and `HACK` MUST carry an issue anchor: `TODO(#123)`. | `marker` | `FIXME is banned` |
| B5 | A comment MUST NOT narrate a phase or a stage (`Phase 2`, `Stage 3`). That belongs in the commit message. | `narrative` | `phase/stage narrative belongs in the commit message` |
| B6 | A comment MUST be English, and MUST state a constraint the type system cannot express. The default is no comment. | review | none |

### C. Errors and identity

| ID | Rule | Gate | Finding |
| --- | --- | --- | --- |
| C1 | A failure MUST be told apart by identity, not by wording: `errors.Is` on a sentinel, or a typed code. Matching an error message with `strings.Contains` and its relatives is banned. | `error-text` | `matching an error's text; read its identity instead` |
| C2 | In `internal/frontend/serve/`, a refusal MUST go through `refuse()` or `saveFailed()` carrying a dotted code. `http.Error` and a body of only `{"error": ...}` are banned. | `refusal-path` | `http.Error sends a refusal with no code` |
| C3 | Under `internal/`, outside `internal/frontend/`, the process MUST NOT be read directly: `os.Getenv`, `os.LookupEnv`, `os.Environ`, `os.Getwd`, `os.UserHomeDir`, `os.UserConfigDir`, `os.UserCacheDir`. The value comes from `boot.Options` or `config.Roots`. | `process-input` | `os.Getenv reads the process` |
| C4 | A test MUST use `testenv.TempDir(t)`, not `t.TempDir()`. | `temp-dir` | `use testenv.TempDir(t)` |
| C5 | The context window state MUST be reached through `a.window()`. Reading `sess.win` directly fails. | `window-state` | `reads the context window's state directly` |
| C6 | Frontmatter MUST be read through `frontmatter.Parse` and `Document.Lookup`/`Has`, not the lossy `SplitLegacy`/`LegacyFlat` view. | `flat-view` | `reads the lossy frontmatter view` |

### D. Architecture boundaries

| ID | Rule | Gate | Finding |
| --- | --- | --- | --- |
| D1 | A package under `internal/<layer>/` MUST import only its own layer and the layers below it. The layers are `base0`, `contract1`, `safety2`, `state2`, `model3`, `platform4`, `ext5`, `tools5`, `runtime6`, `session7`, `assembly8`, `frontend9`. | `layer-order` | `a layer depends only on itself and the layers below it` |
| D2 | A new package under `internal/` MUST sit in one of those layer directories. | `layer-order` | `is not in a layer directory` |
| D3 | Only the frontends `cli`, `serve`, `acp`, `boot` and the hosts `cmd/`, `desktop/` may import `internal/session/control`. | `layering` | `the controller is reachable from frontends and entrypoints only` |
| D4 | A utility-layer package MUST NOT import a package outside that layer. | `layering` | `is a utility-layer package and must not import` |
| D5 | An exported free function MUST be referenced by non-test code. A function only tests call is dead weight, and a function nothing calls is deleted. | `orphan` | `exported ... is referenced only by tests` |
| D6 | A Go struct and the desktop TypeScript interface mirroring it MUST carry the same fields, in both directions. The pair list is hand-declared in `tools/repolint/wireparity_table.go`, so a new mirrored type is not checked until it is declared there. | `wire-parity` | `sends "x" and ... cannot read it` |
| D7 | A capability the controller exposes and a frontend port declares but never calls is missing debt, counted as an edge. | `frontend-parity` | `Controller.X: serve=no acp=yes` |
| D8 | A struct guarded by a mutex or an atomic MUST NOT carry more than 12 scalar fields. Group them by lifetime into a named sub-state instead of adding another flag. | `struct-state` | `carries N scalar state fields` |

### E. Internationalization

| ID | Rule | Gate | Finding |
| --- | --- | --- | --- |
| E1 | A user-visible string MUST be a key in `src/i18n/msg/<area>.ts`, shaped `area.meaning` and matching `^[a-z][a-z0-9_]*(\.[a-z0-9_]+)+$`. The key's first segment MUST equal the file's name. | `src/i18n/msg/msg.test.ts` | key shape |
| E2 | A message MUST carry both languages in one object, `{ zh: "…", en: "…" }`. A Chinese-only message is not a message. | same | missing side |
| E3 | The English side MUST NOT contain Chinese, and the two sides MUST use the same `{placeholder}` set. | same | placeholder or script mismatch |
| E4 | The table and the code MUST agree in both directions: a key used in code but absent from the table fails, and a key in the table that nothing uses fails. | same | unused or unknown key |
| E5 | A key MUST be defined once across all `msg/*.ts` files. | same | duplicate key |
| E6 | A JSX file MUST NOT carry a literal string: not as element text, and not in `title`, `placeholder`, `aria-label`, `label` or `alt`. | `src/i18n/i18n.test.ts` | literal in JSX |
| E7 | A rendered sentence MUST NOT be compared with a literal. `===`, `!==`, `includes` and `startsWith` against a literal are banned; compare a named constant. | `src/wording.test.ts` | literal comparison |
| E8 | A new kernel refusal, busy or notice code MUST be given a message: the code goes in `src/i18n/kernel.ts` (`SAID`) or `src/i18n/notices.ts` (`NOTICE_TEXT`), the text in `msg/kernel.ts`. | `src/i18n/kernel.test.ts` | code without wording |
| E9 | A new area file MUST be added to `AREAS` in `src/i18n/msg/index.ts`. | `src/i18n/msg/index.ts` | area not registered |
| E10 | A new string MUST use the dotted key form. `src/i18n/en.ts` and `en_*.ts` keep Chinese text as the key and are the legacy table. | review | none |

### F. Theme and styles

| ID | Rule | Gate | Finding |
| --- | --- | --- | --- |
| F1 | A colour MUST come from a token in `src/styles/tokens.css` as `var(--token)`. A literal colour in a new rule is a defect. | `src/styles/spec-literals.test.ts` | literal value |
| F2 | A new token MUST be declared in four places: `:root` for light, the `prefers-color-scheme: dark` block, `:root[data-theme="dark"]` and `:root[data-theme="light"]`. The explicit attribute block is what a manual dark selection on a light system reads. | `src/styles/studio-theme.test.ts` | token missing a scheme |
| F3 | A new token MUST also carry a value in the `soft`, `normal` and `strong` contrast tiers. | `perf/tiers.mjs` | tier below the floor |
| F4 | Text MUST use the ink family: `--text`, `--muted`, `--faint`, `--ghost`. A state colour (`--accent`, `--net`, `--warn`, `--ok`, `--err`) MUST NOT be a text colour; the `-ink` variant is its text form. | `src/styles/ink-text.test.ts` | state colour as text |
| F5 | A decorative role (link, brand, halo, agent label) MUST NOT borrow a state colour, and a theme pack MUST NOT write `net`, `deleg`, `ok`, `warn`, `err`, `add`, `del` or `focus`. | `src/styles/decorative-tokens.test.ts`, `src/ui/theme.ts` | reserved token written |
| F6 | Radius, font size, font weight, spacing and transition duration MUST come from their token (`--r-*`, `--fs-*`, `--w-*`, `--sp-*`, `--t-*`). | `src/styles/spec-tokens.test.ts`, `src/styles/spacing.test.ts` | literal value |
| F7 | No hex literal may appear in the theme token closure section of `studio.css`, and the count of scheme-scoped literal colour rules MUST NOT rise above 24. | `src/styles/studio-theme.test.ts` | hex literal |
| F8 | Body text MUST reach 4.5:1 against the surface it actually composites onto, large text 3:1, a semantic graphic 3:1. The check runs over light and dark, unset and soft contrast, and the `KNOWN` exemption list MUST stay empty. | `perf/contrast.mjs` | ratio under the floor |
| F9 | A `var(--x)` without a fallback MUST be assigned somewhere, in CSS or through `style={{"--x": …}}`. An unassigned variable drops the whole declaration. | `perf/tokens.mjs` | variable without a source |
| F10 | `settings-type.css` MUST express size, weight and colour as `var(--…)`, and a neutral colour is `--text` or `--muted`. | `src/styles/settings-type.test.ts` | literal value |
| F11 | A stylesheet MUST NOT carry a comment. A constraint belongs in the component that honours it; a decision about the medium belongs in `src/styles/TOKENS.md` or `src/styles/LAYOUT.md`. | review | none |

### G. SPA structure

| ID | Rule | Gate | Finding |
| --- | --- | --- | --- |
| G1 | A control that can write the host MUST be declared in `src/actions*.ts` as `{id, kind, target, proof}`. An undeclared mutation fails the census gate. | `UNDECLARED_MUTATION` | undeclared mutation |
| G2 | An interactive primitive MUST be declared in `src/ui/roots.ts` under `PRIMITIVES` or `LIBRARY_PRIMITIVES`, or it is not part of the interactive set. | `UNCERTIFIED_SOURCE` | uncertified source |
| G3 | An endpoint that does not write host state MUST be declared in `tools/ui-census/endpoints.mjs` under `DECLARED_NON_MUTATION` as `VERB /path`. An entry that exempts nothing fails too. | census | endpoint not adjudicated |
| G4 | A declared action MUST have a root that drives it, and a rendered action id MUST be declared. | `REGISTRY_ORPHAN`, `REGISTRY_STRAY` | registry drift |
| G5 | A new component MUST be mounted somewhere. A component that is written and styled but never rendered fails. | `src/orphan.test.ts` | orphan component |
| G6 | A change to the census analyzer MUST be followed by `pnpm census:verify --update`, because the frozen reports in `tools/ui-census/golden/` must not drift on their own. | `census:verify` | report drift |

### H. TypeScript and build

| ID | Rule | Gate | Finding |
| --- | --- | --- | --- |
| H1 | The SPA compiles under `strict`, `noUnusedLocals`, `noUnusedParameters` and `noFallthroughCasesInSwitch`. | `pnpm typecheck` | type error |
| H2 | `pnpm build` runs `tsc -b` before `vite build`, so the project references MUST resolve. `typecheck` alone does not prove that. | `pnpm build` | build error |
| H3 | `pnpm-lock.yaml` MUST match the manifest. | `pnpm install --frozen-lockfile` | lockfile mismatch |
| H4 | The MockPort fixtures MUST NOT reach the production bundle; the `import.meta.env.DEV` guard in `src/main.tsx` MUST hold. | `no fixtures in the bundle` | fixture in `dist/` |
| H5 | `perf/` and `tools/` sit outside `tsconfig.json`'s `include`, so their TypeScript is not covered by `pnpm typecheck`. | `tsconfig.json` | none |
| H6 | The Node version MUST match the one CI pins: 24. The census scripts import the SPA's TypeScript sources, so Node 22 needs type stripping enabled. | `studio.yml` | `ERR_UNKNOWN_FILE_EXTENSION` |

### I. Go build and lint

| ID | Rule | Gate | Finding |
| --- | --- | --- | --- |
| I1 | Root-module Go code MUST be `gofmt`-clean. `desktop/` is a separate module with its own tooling and is excluded. | `gofmt` | unformatted file |
| I2 | `go vet ./...` MUST pass. | `vet` | vet finding |
| I3 | golangci-lint MUST pass at the pinned version. The enabled linters are `modernize`, `errcheck`, `errorlint`, `staticcheck`, `intrange`, `copyloopvar`, `ineffassign`, `unused`, `usestdlibvars` and `govet`. A `modernize` finding never surfaces in `go vet`. | `lint` job | linter finding |
| I4 | The `modernize` rewrite to `omitzero` stays disabled: it changes what is written for nested structs, which is a wire-format change. | `.golangci.yml` | none |
| I5 | A new root-module `main` package MUST have its binary name in `.gitignore`. | `build-artifact` | artifact not ignored |
| I6 | A leftover `*.orig`, `*.rej` or `*-e` file MUST NOT be committed. | `stray-file` | leftover file |

### J. Documentation

| ID | Rule | Gate | Finding |
| --- | --- | --- | --- |
| J1 | A document under `docs/` MUST carry the metadata header `owner`, `backup`, `status`, `reviewed`, with owner and backup equal to the first two owners of the matching CODEOWNERS rule, and `reviewed` a `YYYY-MM-DD` date. | `doc-owner` | `no metadata header` |
| J2 | A paragraph or list item MUST stay within 320 display columns; a CJK character counts as two. | `doc-prose` | `N columns, over 320` |
| J3 | A document MUST be English. Only `README.zh-CN.md`, `docs/GUIDE.zh-CN.md` and `docs/CLI.zh-CN.md` may keep a Chinese copy. | `doc-language` | `only onboarding pages keep a Chinese copy` |
| J4 | A release note states one summary line, then changes as list items under the fixed headings `新增`, `变更`, `修复`, `移除`, `升级须知`, each naming an issue, a commit or a URL. | `release-note` | `heading ... is not one of [...]` |
| J5 | A document describing removed behaviour MUST be deleted in the change that removes it. | review | none |

### K. Sensitive paths

| ID | Rule | Gate | Finding |
| --- | --- | --- | --- |
| K1 | A change under a path declared `sensitive:` in `REASONIX.md` MUST hold the coverage floor that path already has. Raising a floor is free; lowering one needs `-allow-drop` and a reason in the PR. | `make coverage-gate` | path below its floor |

### L. Verification before review

| ID | Rule | Command |
| --- | --- | --- |
| L1 | `make check` MUST pass. It is the only form of the standards gate a host reads as evidence, and a direct `go run ./tools/repolint` is not a substitute. | `make check` |
| L2 | A Go change MUST also pass the formatter, the vet and the pinned linter. | `gofmt -l . && go vet ./... && make lint` |
| L3 | A Studio SPA change MUST pass typecheck, the test suite, both census commands and the build. | `make studio-check` |
| L4 | A change to colours, theme or a text surface MUST also pass the contrast guard. | `node perf/contrast.mjs` in `desktop/frontend-next` |
| L5 | A budget MUST NOT be widened to land a change. `repolint -update` lowers a budget freely and refuses to raise one without `-allow-widen`; `covergate -update` raises a floor freely and refuses to lower one without `-allow-drop`. | none |

## Enforcement

| Gate | Where it runs | Local command |
| --- | --- | --- |
| `repolint` | `ci.yml`, lint job, over the whole tree including `desktop/` and `sdk/` | `make check` |
| `covergate` | `ci.yml`, lint job | `make coverage-gate` |
| `golangci-lint` | `ci.yml`, lint job, at the version in `.golangci-version` | `make lint` |
| `gofmt`, `vet`, `build`, `go test` | `ci.yml`, test matrix on Linux, macOS and Windows | `gofmt -l . && go vet ./... && go test ./...` |
| SPA typecheck, tests, census, build | `studio.yml`, frontend-next job | `make studio-check` |
| SPA browser guards | `studio.yml`, browser-guards job, 90 scripts under `desktop/frontend-next/perf/` | `node perf/<name>.mjs` |

The `repolint` baseline records the whole tree's current overflow, so the gate means zero new findings and no growth in recorded debt.
A rule the change cannot satisfy is settled by fixing the code, or by a widened budget that the command itself refuses without an explicit flag and a stated reason.
