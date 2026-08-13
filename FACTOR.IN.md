# Factor.In fork — conventions, branding & merge strategy

This repository is a **branded fork of the upstream Sync Engine monorepo**. It ships as its own Obsidian plugin, **Factor.In Obsidian** (`factorin` — the id omits "obsidian" and "plugin", which the community-catalog validator forbids), built from upstream's v3 codebase with all Factor.In code kept in one workspace package so upstream stays mergeable.

Read this before merging anything from upstream, before touching a branding file, and before cutting a release. The full architecture rationale lives in the Factor.In `Overview` design document; this file is the operational half — what is ours, what is theirs, and how to take an upstream update.

> **Upstream status: v3 is GA.** As of upstream `3.0.5` the "Sync Engine" rename and v3 rewrite have shipped: the repository is now `github.com/hesprs/sync-engine`, `main` is the release branch (the old `feat/fs` v3 branch is history), the plugin's own identity is `id: sync-engine` / name **Sync Engine** by **Hēsperus**, and the monorepo added the `s3`, `encryption`, `smart-merge`, and `i18n` module packages alongside `webdav`. This fork tracks `main`; the base is recorded in `package.json` under `factorin.upstream`.

## One-time setup per clone

The owned-files strategy below relies on git's `ours` merge driver, which git does **not** define by default. Every clone must register it once, or merges will fail on the files listed in `.gitattributes`:

```sh
git config merge.ours.driver true
```

This is a local config value — it cannot be committed, so each developer and each CI checkout has to run it. (`merge=ours` as a _driver_ is unrelated to `git merge -s ours`; the driver resolves per-file conflicts by keeping our version.)

## Plugin identity

Everything a user sees is Factor.In's. The Obsidian manifest is the source of that identity:

| Field           | Value                                                                           |
| --------------- | ------------------------------------------------------------------------------- |
| `id`            | `factorin` (also the folder under `<vault>/.obsidian/plugins/`)                  |
| `name`          | Factor.In Obsidian                                                              |
| `author`        | Factor.In                                                                       |
| `authorUrl`     | `https://factor.in` (the marketing URL; service hosts stay `*.factorin.com`)    |
| `minAppVersion` | `1.12.3` (upstream's floor; raise only with a reason)                           |

Never reintroduce the strings "Sync Engine", `sync-engine`, or Hēsperus into a **user-facing** surface — the manifest, the README, plugin UI, or anything the plugin writes into the user's vault. They stay where they describe upstream's own code: the SDK package name (`@hesprs/sync-engine-sdk`), upstream's specs in `blueprint/`, `CONTRIBUTING.md`, `SECURITY.md`, `AGENTS.md`, `modules.json`, and the MIT attribution in `LICENSE` / the README license line. Those contributor-facing upstream files are deliberately left unmodified so they keep merging cleanly; rebranding them is a separate decision, not part of the plugin's identity.

> A concrete trap: upstream's `3.0.5` added an `exportLogsDirectory` setting defaulting to `'Sync Engine Logs/'`, a folder name that would appear in the user's vault. The fork overrides it to `'Factor.In Logs/'` in the `onload` settings literal (a FORK EDIT). Any new upstream default that becomes a filename, notice, or visible label is the same class of thing — check for it on every merge.

Upstream's own English UI strings (`packages/plugin/src/en.ts`) are also left alone. Factor.In UI text arrives through the module's `ctx.registerI18n(...)`, never by patching upstream translations.

**One manifest.** Upstream keeps a single `manifest.json` at the repository root; the plugin build (`packages/plugin/tsdown.config.ts`) copies it into the build output (`dist/`) and inlines its `version`. Do **not** add a second copy at `packages/plugin/manifest.json` — it would silently drift. `.gitattributes` lists that path anyway so the ownership rule already applies if upstream ever moves the manifest there.

### Versioning

Factor.In Obsidian versions itself — the manifest version is **ours**, not upstream's, and it started at `0.1.0` on the `3.0.0-beta-15` base. Plain semver: breaking user-visible change → major, feature → minor, fix → patch. Pre-`1.0.0` while the Factor.In package is being built out.

The upstream base is recorded in the root `package.json` under `factorin.upstream` (`repository` / `branch` / `baseVersion`) — update it whenever you merge upstream. It currently reads `hesprs/sync-engine` / `main` / `3.0.5`.

To bump: edit `version` (and `minAppVersion` if it moved) in `manifest.json`, then

```sh
bun ver
```

which writes the version→`minAppVersion` entry into `versions.json` and syncs the root `package.json` version. It deliberately does **not** touch `packages/plugin/package.json` — that package is upstream's SDK and keeps upstream's version line. Tagging the commit runs `.github/workflows/release-plugin.yml`, which builds and attaches `main.js`, `manifest.json` and `styles.css` (from `dist/`) to a GitHub release (a tag containing `-` is published as a pre-release).

### Brand assets

The Factor.In logo and brandmark live in `packages/factorin/assets/` — see the README there. The runtime (ribbon/UI) icon is inlined in `packages/factorin/src/icon.ts`, because an Obsidian plugin ships as a single JS bundle and cannot reference an SVG by URL.

## Owned files (never taken from upstream)

`.gitattributes` marks these `merge=ours`, so an upstream merge always keeps the Factor.In version:

| File                            | Why it's ours                                                    |
| ------------------------------- | ---------------------------------------------------------------- |
| `manifest.json`                 | Obsidian manifest — Factor.In id/name/author/description/version |
| `versions.json`                 | version→`minAppVersion` map for _our_ versioning scheme          |
| `package.json`                  | fork name, metadata, upstream-base record, workspace list        |
| `packages/plugin/manifest.json` | listed pre-emptively; see "One manifest" above                   |
| `README.md`                     | Factor.In product docs, no upstream references                   |
| `README.zh.md`                  | deleted in this fork; see below                                  |
| `FACTOR.IN.md`                  | this file                                                        |
| `.gitattributes`                | the list itself                                                  |
| `packages/factorin/**`          | all Factor.In code and brand assets                              |

Everything else is upstream's and merges normally.

> **Owned `package.json` cuts both ways.** Because it is `merge=ours`, an upstream merge keeps _our_ `devDependencies` — so a toolchain bump upstream makes (a newer `oxlint`, `oxfmt`, `tsdown`, `turbo`, `obsidian`) does **not** flow in automatically, and the versions silently drift. That drift is not cosmetic: `oxfmt` reformats differently between minor versions, so a stale `oxfmt` makes `bun check` fail `oxfmt --check` on upstream's own already-formatted files. After every merge, diff `devDependencies` against upstream's `package.json` and re-sync the toolchain entries by hand (keep the fork-specific fields — `name`, `description`, `factorin.upstream`, `scripts`, `workspaces`). This is step 6 below.

## Files deleted in this fork

The `ours` driver only settles _content_ conflicts. A file we deleted that upstream later modifies comes back as a "deleted by us" conflict — resolve it by deleting again (`git rm <path>`), not by taking upstream's version:

| Path                           | Why                                                                                                                                                                                                                                    |
| ------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `docs/`                        | upstream's VitePress site. We do not publish a docs site; product docs live in `README.md`, contributor docs here. The upstream _design specs_ under `docs/src/pages/en/deep-dive/` are kept, moved to `blueprint/` — git sees the move as a rename and offers new upstream deep-dive pages there on merge (accept them into `blueprint/`). Removing the site also drops the `docs` workspace, the `dev:docs`/`build:docs` scripts, and the docs half of `bun check`. |
| `README.zh.md`                 | upstream-branded Chinese README. Factor.In has no translated product docs yet; a stale Sync Engine page at the repo root is worse than none.                                                                                           |
| `.github/workflows/deploy.yml` | deployed the docs site and the module catalog to upstream's GitHub Pages. Both are upstream infra we deliberately do not use.                                                                                                          |

`scripts/deploy-modules.ts` and `modules.json` survive as upstream files but are inert here: nothing runs them, and the branded build ships with `moduleSources: []` (no third-party module catalog).

> `bun.lock` is a merge point: take upstream's on conflict, then run `bun install` to reconcile it against the owned `package.json` (fork name, no `docs` workspace, the `@factorin/module` devDep, the re-synced toolchain versions). Commit the result — CI installs with a frozen lockfile.

## Upstream remote

```sh
git remote add upstream https://github.com/hesprs/sync-engine
git fetch upstream main
```

v3 is GA, so `main` is the branch to track. (Historically the v3 rewrite lived on `feat/fs`, and the repository was `hesprs/obsidian-webdav-sync`; both have been superseded. GitHub still redirects the old repo path, so an existing `obsidian-webdav-sync` remote keeps fetching, but new clones should use the `sync-engine` URL.)

## Taking an upstream update

```sh
git fetch upstream main
git merge upstream/main
```

The owned files above resolve themselves. Then work through:

1. **Deliberate touch points.** Today: the `internalModules` array and the default settings literal in `packages/plugin/src/index.ts` (see the Overview document §5.1). Re-apply the same edits to the new upstream version — each is marked `// Factor.In — FORK EDIT`, so `grep -n "FORK EDIT" packages/plugin/src/index.ts` lists them. This includes the `exportLogsDirectory` rebrand; any _new_ upstream default that lands in the settings literal has to be reconciled here (tsc catches a missing key, because the literal is typed `const settings: Settings = { … }`).
2. **Deleted paths.** Re-delete anything from the table above that the merge resurrected, and accept new upstream deep-dive specs into `blueprint/`.
3. **Vendored WebDAV core.** Diff upstream's WebDAV FS against the pinned copy under `packages/factorin/src/backend/webdav/` and port fixes deliberately — the full procedure is in that directory's `VENDORED.md`. Vendored code never conflicts, so it goes stale silently if nobody looks. (In `3.0.5` upstream moved `parse-xml.ts` into `@repo/shared`, deleted `webdav/src/base-dir.ts` in favour of the SDK's `sdk/prefix.ts`, added weak-etag `W/` stripping and `contentType` request params, and rewrote the chunked-upload error path — all now ported.)
4. **Module registration contracts (tsc will _not_ catch these).** `packages/factorin` types the SDK's registration entries structurally with leaf types — never importing the SDK (see the invariant below) — so when upstream changes the _shape_ of a registration entry, the module still compiles but breaks at runtime. Diff `packages/plugin/src/modules/Registrar.ts` (the entry types) and `packages/plugin/src/settings/head.ts` (how they are consumed), then confirm every factorin registration still matches: `registerRemoteFs` / `registerRemoteFsWrapper` (`src/backend/index.ts`), `registerDecider` (`src/sync/pull-only.ts`), `registerSetting` / `registerI18n` (`src/index.ts`).
   > Precedents to keep in mind. (a) A registry `prettyName` is a lazy thunk `() => string`, called at render time (`head.ts`: `dropdown.addOption(key, prettyName())`) — every factorin `prettyName` must stay a thunk or the settings render throws. `head.ts` now calls it for the conflict-resolver dropdown too. (b) `3.0.5` turned on oxlint's `typeAware` mode (`.oxlintrc.json`), whose `no-unnecessary-type-assertion` misreads the load-bearing `ctx.translate as FactorinSettingTranslate` narrowing as redundant (because the source `Translate<any>` is bidirectionally assignable) and `oxlint --fix` strips it — which then breaks tsc, since `Translate<any>` returns `string | DocumentFragment`, not the `string` a `prettyName` thunk needs. The cast carries an inline `// oxlint-disable-next-line typescript/no-unnecessary-type-assertion` for exactly this. Run the "What a working build does" smoke test after every merge to catch the runtime class.
5. **Upstream base record.** Update `factorin.upstream.baseVersion` (and `repository` / `branch` if they moved again) in `package.json`, and the pin table in `packages/factorin/src/backend/webdav/VENDORED.md`.
6. **Toolchain devDeps.** Diff `devDependencies` in the owned `package.json` against upstream's and re-sync the toolchain entries (`oxlint`, `oxfmt`, `tsdown`, `turbo`, `obsidian`, `@tsdown/css`). See the note under "Owned files" for why this does not happen automatically. Then `bun install`.
7. **Branding sweep.** `grep -rin "sync engine\|sync-engine\|hesprs" -- . ':!node_modules'` and confirm every remaining hit is one of the allowed upstream-describing places listed under "Plugin identity". The build auto-rewrites the exact string `Sync Engine` → `Factor.In` in `dist/main.js` (a `tsdown.config.ts` fork edit, described below), so a `grep dist/main.js` for `Sync Engine` should be **`0`** — but that rewrite is case- and spacing-sensitive, so this _source_ grep still matters for catching variants (`SyncEngine`, lowercase) before they ship. Retained on purpose: hyphenated `sync-engine` internals (CSS class names, the `STORAGE_NAME` persistence namespace) — never user-visible, and renaming them breaks styling / orphans user data.
8. **Remote-module bundle check.** After building, `grep dist/main.js` for `consensia`, `createObjectURL`, and `Sync Engine` — **all must be `0`**. They are kept out by the `tsdown.config.ts` fork edits (host-strip, remote-loader redirect, product-name rebrand — described below). A `0` for `createObjectURL` specifically confirms the redirect still matched upstream's `$/e2e-utils` import specifier; if upstream renames it, the redirect silently misses and the `import(blob)` executor returns to the shipped bundle. This is enforced automatically, so a merge that regresses it fails before shipping: `packages/plugin/test/clean-bundle.test.ts` builds and asserts these invariants in CI (`bun tests`), and `scripts/assert-clean-bundle.ts` re-checks the built artifacts as a `release-plugin.yml` gate (after "Build plugin", before attestation) — a dirty bundle cannot be released. Run `bun scripts/assert-clean-bundle.ts` locally against a fresh build to reproduce the gate.

### Known fork-local edits outside the owned list

These live in upstream files, so they are _not_ `merge=ours` — we want upstream's changes to keep flowing. Expect to re-apply them by hand when a merge conflicts:

- `AGENTS.md` — a pointer to this file, plus removal of the `docs/` site references (that workspace no longer exists here). On conflict, take upstream's file and re-apply both.
- `scripts/version-bump.ts` — rewired to our versioning scheme (see "Versioning"). On conflict, take upstream's file and re-apply the same redirection.
- `packages/plugin/src/index.ts` — the Overview §5.1 touch points in the `onload` defaults: `Factorin` last in `internalModules`; `remoteFs: 'factorin'` / `moduleSources: []` / `moduleAutoUpdate: false`; `asymmetricStorage: false` (upstream defaults it `true`, which flattens the remote into anchor-keyed files — incompatible with Factor.In's hierarchical Drive; leaving it on makes sync see an empty remote); the server-driven `maxFileSize` / `maxRequestConcurrency` / `minRequestInterval` / `realtimeSync` / `scheduledSync` / `startupSync` fallbacks and the `factorin*` mirror keys (both sourced from `@factorin/module/config`); `conflictResolver: FACTORIN_CONFLICT_RESOLVER`; and `exportLogsDirectory: 'Factor.In Logs/'`. Each is marked with a `// Factor.In — FORK EDIT` comment; grep for that string after a merge. Also drop the `OFFICIAL_SOURCE` import upstream adds — it is unused once `moduleSources` is `[]`. And drop the `await this.context.loadAllModules()` call in `onload`: upstream scans `<vault>/.obsidian/plugins/sync-engine/modules`, `mkdir`-ing that stray (foreign-id) folder and side-loading any module JS found there. The Extensibility module stays registered (types intact), it just never scans.
- `packages/plugin/package.json` — one added devDependency, `"@factorin/module": "workspace:*"`. On conflict, take upstream's file and re-add the entry.
- `packages/plugin/tsdown.config.ts` — four fork edits, all marked: (1) the `Bun.env.FACTORIN_API_BASE` `define` (the build-time API host override; see "Non-production builds"); (2) `@factorin/module` in the SDK config's `deps.neverBundle` (so the SDK's dts pass does not demand a declaration for a file outside its `rootDir`); (3) `redirectRemoteLoader`, an `enforce: 'pre'` `resolveId` hook that redirects `$/e2e-utils` — upstream's remote-code executor (`import(URL.createObjectURL(blob))`) — to the owned stub `src/factorin-no-remote-loader.ts`, keeping the blob-import out of `main.js`; (4) `stripUpstreamModuleHost`, a `renderChunk` pass rewriting the `sync.consensia.cc` module-CDN host to the inert sentinel `factor.in.does.not.load.remote` (so the dead URLs read `…does.not.load.remote/modules.json`); (5) `rebrandUserFacingText`, a `renderChunk` pass rewriting the product name `Sync Engine` → `Factor.In` (it leaks into user-facing prose — `en.ts` settings text and thrown errors in `Bootstrap.ts` / `fs/wrappers/asymmetric-storage.ts`; a space can't be in a JS identifier, so only display strings match). On conflict, take upstream's file and re-add all five alongside the existing `Bun.env.VERSION` define and the `dtsPass`/`unbundle` two-phase build. Edit (3) matches `$/e2e-utils` by string — see the step-8 `dist` grep for the silent-miss failure mode; edits (4)/(5) are case-sensitive, so the step-7 _source_ grep still guards against spelling variants.
- `packages/plugin/src/factorin-no-remote-loader.ts` — a fork-**added** file (upstream has no such path, so it never merge-conflicts), the throwing stub that tsdown edit (3) redirects `$/e2e-utils` to. Keep its default-export signature a superset of every `loadModule(...)` call site in `packages/plugin/src/modules/Extensibility.ts`, or the bundle build fails when the redirect swaps it in.

> **Two invariants keep that edge legal — break either and `bun install` fails.**
>
> 1. **`packages/factorin` never depends on `@hesprs/sync-engine-sdk`** — not as a `dependency`, not as a `devDependency`, not type-only. The SDK _is_ `packages/plugin`, so an SDK dependency there plus this one is a cycle, and Turbo rejects a cyclic task graph. The SDK leaf types the vendored WebDAV FS needs are re-declared in `packages/factorin/src/backend/webdav/types.ts` instead. `@repo/shared` **is** allowed and is depended on: it is a leaf with no `build`/`dev` task and no dependencies, so the edge adds nothing to the task graph and cannot cycle.
> 2. **`@factorin/module` is resolved by Bun's workspace linking, never by a tsconfig `paths` alias.** A `paths` entry rewrites the bare specifier to a relative source path, which makes `rolldown-plugin-dts` treat the package as internal to the SDK's declaration bundle and demand a `.d.ts` that `tsgo` will not emit for a file outside `packages/plugin`'s `rootDir` (`tsgo did not generate dts file for packages/factorin/src/index.ts`).
>
> Together these are why `packages/factorin` has no `tsdown.config.ts` and no `build` script: a standalone bundle would need `obsidianBridge` from `@hesprs/sync-engine-sdk/dev`. Internal modules ship inside `main.js` and need no bundle of their own.

## History: the pre-v3 reset

The fork's history before v3 is **unrelated** to upstream's v3 line — `git merge-base` between them is empty. Rather than merge, the fork's mainline was reset onto the v3 monorepo commit (`30ba2e9`, `3.0.0-beta-15`) so future upstream merges have a real common ancestor.

The pre-v3 state (single-package layout with a root `src/`) is preserved for reference at:

- commit `a1e7ff5c8cc499bdec7abd9cf44f51f86a4a51c2`
- branch `factorin/pre-v3` and tag `pre-v3-base`

Nothing was lost in the reset: the pre-v3 tree carried no Factor.In patches — the branding work had not started, and none of the files the old plan targeted exist in v3.

## Building

From the repository root:

```sh
bun install          # postinstall builds @hesprs/sync-engine-sdk first
bun run build:plugin # → dist/{main.js,manifest.json,styles.css}
```

Bun (pinned by `packageManager`) is required; see `AGENTS.md` for the rest of the task runner commands.

#### Non-production builds

The Factor.In API host is baked in at build time from the `FACTORIN_API_BASE` env var (injected by tsdown's `define` in `packages/plugin/tsdown.config.ts`; consumed in `packages/factorin/src/api/client.ts`). Unset → production (`https://api.factorin.com/api/v1`). For a dev build:

```sh
FACTORIN_API_BASE=https://dev-api.factorin.com/api/v1 bun run build:plugin
```

The **Drive** host is not configured this way — it comes back per-account in the `/me` bootstrap, so it follows whichever API the base resolves to (a dev API returns `dev-drive.factorin.com` URLs). There is no runtime setting for either host; the environment is fixed per build artifact.

### Installing a build into a test vault

```sh
dest="<your test vault>/.obsidian/plugins/factorin"
mkdir -p "$dest"
cp dist/{main.js,manifest.json,styles.css} "$dest"
```

Restart Obsidian (or run **Reload app without saving**), then check **Settings → Community plugins**: the entry must read **Factor.In Obsidian** by **Factor.In**, at the manifest's version. The plugin folder name must match the manifest `id`, or Obsidian ignores the plugin.

### What a working build does (smoke test)

Enable the plugin, open its settings, and confirm all four — anything missing means the Factor.In module's `start()` registrations (`packages/factorin/src/index.ts`) did not all take effect:

1. **Backend registered.** The **Storage backend** dropdown lists **Factor.In** and has it selected (the `onload` default is `remoteFs: 'factorin'`). An _empty_ dropdown means `registerRemoteFs` never landed — usually a registration-contract drift, see "Taking an upstream update" step 4.
2. **Connect section present.** A **Factor.In** section (priority 749, between the head section and features) with an API-token field and a **Connect** button. This is the only way to authenticate — there is no WebDAV endpoint/username/password form; the fork replaced it (Overview §5.1).
3. **Connect flow works.** Pasting a valid `fi_…` token and connecting fetches the account bootstrap, mounts the default account, and persists — the section then shows the connected user's name and an account picker. The token goes to `secretStorage`; only its key is persisted.
4. **Connection check passes.** The backend's gear/connection check succeeds once connected (before connecting it deliberately throws "Please connect your Factor.In account!").

If the backend dropdown is empty and the connect section is absent, suspect a registration-contract drift from a recent merge (the module types the SDK contract structurally, so tsc will not catch it) — this is exactly what step 4 above guards against.
