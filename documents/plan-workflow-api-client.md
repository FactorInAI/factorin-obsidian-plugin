# Plan — Workflow API client layer (Milestone 9, non-UI plumbing)

Implements task `a7700c14-6881-452f-9554-bb351aa46805` (`.factorin/content/`): the
path-addressed `/workflows` client + polling helper in `@factorin/module`, unit-tested
against mocked responses. No UI, no commands/modals (next task), no Sync Engine
internals, no changes to `src/index.ts`.

## Ground rules recovered from the workspace

- **API layer conventions** (`src/api/client.ts`, `src/api/types.ts`): Obsidian
  `requestUrl` with `throw: false`, Bearer token passed in per call (never stored),
  `FACTORIN_API_BASE` prefix, 401/403 → `FactorinAuthError` with the fixed
  user-facing message, other non-2xx → `Factor.In API error: <status>`. Normalized
  camelCase shapes live in `types.ts`; **wire (snake_case) shapes live next to the
  normalization in the client file and nowhere else** (doc comment in `types.ts`).
  Error strings are hardcoded self-explanatory English in the API layer (the UI layer
  translates via distinct error classes — same split as `FactorinAuthError` vs the
  `factorinTokenRejected` i18n key in `index.ts`).
- **Repo conventions** (`AGENTS.md`): no Node.js APIs, `null` forbidden (use
  `undefined`), oxlint/oxfmt must be clean (`bun fix` then `bun check`). Timer
  handles via bare `setTimeout` + closure-cancel, not `window.setTimeout` — see the
  `cancelReauthRetry` comment in `src/index.ts:166-173` for why (Bun vs DOM typings).
- **Test conventions** (`test/api-client.test.ts`, `test/mocks.ts`): bun test with
  `--preload=./test/mocks.ts` (the `bun tests` script), `replyWith()` arms the
  `requestUrl` mock, `requestUrlCalls` records exact params, wire-shaped `payload()`
  fixtures, `test.each` for status matrices. **Do not run tests locally — CI only**
  (`ci.yml`); locally only `bun fix` / `bun check`.
- The package must not import `@hesprs/sync-engine-sdk` or any Sync Engine internals
  (README, `src/index.ts` header comments). Everything here depends only on
  `obsidian` + files inside `src/api/`.

## Contract being implemented (from the task — path-addressed, server resolves)

```
POST   /workflows                  trigger  (workflows:write) → 202 { workflow_id, status, friendly_name }
GET    /workflows                  list, filter by content_path (workflows:read)
GET    /workflows/:id              status + outputs (workflows:read)
PATCH  /workflows/:id/stop         stop (workflows:write)
POST   /workflows/:id/continue     DEFERRED — do not implement; leave a comment
```

- Trigger body (wire): `{ account_slug, content_path, mode, prompt_content_path?,
  inputs?, output_type }`; `mode: 'inline'|'sequence'|'task'`;
  `output_type: 'ContentVersion'|'Snapshot'`. `content_path` is the vault-relative
  path **sent as-is** (vault root == account Drive root — no translation, no leading
  slash added).
- Status response (wire): `{ id, status, friendly_name, content_item_id,
  content_path, started_at, completed_at, outputs: [{ type, id, content_item_id,
  content_path }] }`. Lifecycle: `pending → running → (waiting) → completed |
  failed | stopped`.
- Resolution failures on **trigger** are part of the contract: **404** = path
  matched nothing / passthrough / `.obsidian` file; **422** = path resolves to a
  `workspace_file` with no content item. Both need distinct, actionable messages —
  never the generic status error. (404 on `GET /workflows/:id` is a different thing:
  unknown run id; the generic error is fine there.)
- No pre-flight lookup anywhere in this layer (no lookup-then-post — that
  reintroduces the rename race the single-call design removes). Runnability
  heuristics are the UI task's concern.
- Capability gating (`permissions.workflows`) is also the UI task's concern: these
  functions take a token argument like `fetchBootstrap` and are inert until called.
- `execution_summaries`/`execution_commits` step logs: out of scope, note only.

**Assumptions to confirm against the server (mock these shapes; flag in code
comments):** the list endpoint's envelope is assumed `{ workflows: [ <run>… ] }` and
its filter params `account_slug` + `content_path`; the stop endpoint is assumed to
return the updated run (200). Ids are treated as opaque strings.

## Steps, in order

### 1. Extend `test/mocks.ts` (keep existing tests green)

- Widen `RequestUrlCall` with the fields the new calls pass: `body?: string`,
  `contentType?: string`, `method?: string`. (The mock already records whatever
  object it receives; only the type needs the fields.) Existing exact-equality
  assertions stay valid because `fetchBootstrap` is unchanged.
- Make replies sequenceable for the poller: `replyWith(...replies:
  Array<RequestUrlReply>)` — each `requestUrl` call shifts the next reply, the last
  one sticks. Single-argument callers (every existing test) behave exactly as today.

### 2. Add normalized types to `src/api/types.ts`

Camelase, JSDoc'd like the existing types:

```ts
export type FactorinWorkflowMode = 'inline' | 'sequence' | 'task';
export type FactorinWorkflowOutputType = 'ContentVersion' | 'Snapshot';
export type FactorinWorkflowStatus =
  'pending' | 'running' | 'waiting' | 'completed' | 'failed' | 'stopped';
export type FactorinWorkflowTrigger = {
  accountSlug: string;           // moduleSettings.accountSlug
  contentPath: string;           // active file's vault-relative path, as-is
  mode: FactorinWorkflowMode;
  outputType: FactorinWorkflowOutputType;
  promptContentPath?: string;
  inputs?: Record<string, unknown>;
};
export type FactorinWorkflowOutput = {
  contentItemId: number; contentPath: string; id: number; type: string;
};
export type FactorinWorkflowRun = {
  completedAt?: string;
  contentItemId?: number;
  contentPath?: string;
  friendlyName: string;
  id: string;                    // server-minted; runs are keyed by this
  outputs: Array<FactorinWorkflowOutput>;
  startedAt?: string;
  status: FactorinWorkflowStatus;
};
/** The 202 from POST /workflows — id + status + name only; poll for the rest. */
export type FactorinWorkflowStarted = {
  friendlyName: string; id: string; status: FactorinWorkflowStatus;
};
```

Document that both `content_item_id` and `content_path` come back so the plugin can
map a run to a vault file without keeping an id table.

### 3. Tiny refactor in `src/api/client.ts`

Export the rejected-token message as a constant (e.g. `FACTORIN_TOKEN_REJECTED`) and
use it in `fetchBootstrap`, so `workflows.ts` throws the *identical*
`FactorinAuthError` message. Nothing else moves — do **not** restructure
`fetchBootstrap`'s `requestUrl` call (its test asserts the exact params object).

### 4. New `src/api/workflows.ts` — endpoints + errors + poller

One new file, mirroring `client.ts`'s style (wire types at top, normalization
private, exported functions JSDoc'd with Overview § references).

**Errors** (exported, alongside the `FactorinAuthError` pattern — distinct classes so
the UI task can branch/translate):

```ts
/** 404 on trigger: the path resolved to nothing the server can run. */
export class FactorinPathNotFoundError extends Error { override readonly name = …; }
/** 422 on trigger: the path is a workspace file with no content item behind it. */
export class FactorinNotRunnableError extends Error { override readonly name = …; }
```

Messages: self-explanatory and actionable, e.g. “Factor.In has no content item at
"<path>". Passthrough and `.obsidian` files cannot run workflows — check the file has
synced.” (404) and “"<path>" is a workspace file with no content item behind it, so
it cannot run a workflow.” (422). Include the offending path.

**Shared private helper** `workflowsRequest({ token, method?, path, body? })`:
builds `${FACTORIN_API_BASE}${path}`, Bearer header, `throw: false`,
`contentType: 'application/json'` + `JSON.stringify` body when present; maps
401/403 → `FactorinAuthError(FACTORIN_TOKEN_REJECTED)` uniformly; returns the raw
response for per-endpoint status handling.

**Functions** (all take `token: string` first, like `fetchBootstrap`):

- `triggerWorkflow(token, trigger: FactorinWorkflowTrigger): Promise<FactorinWorkflowStarted>`
  — POST `/workflows`, camelCase→snake_case body (omit `prompt_content_path` /
  `inputs` when undefined); expect **202**; map 404/422 to the two error classes,
  anything else non-202 → generic status error.
- `listWorkflowRuns(token, filter: { accountSlug: string; contentPath?: string }): Promise<Array<FactorinWorkflowRun>>`
  — GET `/workflows?account_slug=…[&content_path=…]` with `encodeURIComponent` on
  values; expect 200; normalize each run.
- `fetchWorkflowRun(token, id: string): Promise<FactorinWorkflowRun>`
  — GET `/workflows/${encodeURIComponent(id)}`; expect 200; normalize (default
  missing `outputs` to `[]`).
- `stopWorkflowRun(token, id: string): Promise<FactorinWorkflowRun>`
  — PATCH `/workflows/${encodeURIComponent(id)}/stop`; expect 200; normalize.
- `/continue`: comment noting it is deferred by the task, not implemented.

**Poller** `watchWorkflowRun` (Overview §8.4 — the supported mechanism, runs are
minutes-long; push over `WorkflowStatusService` broadcasts explicitly out of scope):

```ts
export type FactorinWorkflowWatch = {
  cancel: () => void;                                  // idempotent
  done: Promise<FactorinWorkflowRun | undefined>;      // undefined ⇔ cancelled
};
export function watchWorkflowRun(
  token: string,
  id: string,
  onUpdate?: (run: FactorinWorkflowRun) => void,
  options?: { backoffCapMs?: number; intervalMs?: number },
): FactorinWorkflowWatch;
```

Behavior:
- Loop: `fetchWorkflowRun` → invoke `onUpdate` → if status is terminal
  (`completed | failed | stopped`) resolve `done` with the run; else schedule the
  next poll after `intervalMs` (default `3_000`).
- Error backoff: a failed fetch keeps the last-known state and reschedules with the
  delay doubled, capped at `backoffCapMs` (default `30_000`); a success resets the
  delay to `intervalMs`. Exception: `FactorinAuthError` **rejects `done`
  immediately** — a revoked token will never start succeeding, and this is the same
  signal the startup re-auth branches on.
- `cancel()` clears the pending timer via a stored closure (the
  `cancelReauthRetry` pattern, `src/index.ts:166-173`), sets a cancelled flag so an
  in-flight fetch's continuation is dropped, and resolves `done` with `undefined`
  (never leave `done` pending, never reject on cancel — no unhandled-rejection
  hazard for fire-and-forget callers).
- No polling starts before the first fetch resolves (poll-then-wait, not
  wait-then-poll), so a watch on an already-terminal run settles in one round trip.
- Options exist for the UI task and for tests (tiny intervals); defaults are the
  production values.

### 5. New `test/workflows.test.ts` (mirror `api-client.test.ts` structure)

Wire-shaped fixtures via a `run(overrides)` factory. Suites:

- **triggerWorkflow**: exact `requestUrl` params (url, method POST, Bearer header,
  `throw: false`, contentType, JSON body snake_cased, optional fields omitted);
  202 → normalized `FactorinWorkflowStarted`; `test.each([401, 403])` →
  `FactorinAuthError` with the shared message; 404 → `FactorinPathNotFoundError`
  message naming the path; 422 → `FactorinNotRunnableError` message naming the
  path; 500 → `Factor.In API error: 500`.
- **listWorkflowRuns**: query-string building incl. `encodeURIComponent` (use a
  path with spaces/`&`), `content_path` omitted when not filtering; normalization
  of the assumed `{ workflows: [...] }` envelope.
- **fetchWorkflowRun / stopWorkflowRun**: URL + method; snake→camel normalization
  incl. `outputs` (both `content_item_id` and `content_path` preserved per-output);
  missing `outputs` → `[]`.
- **watchWorkflowRun** (with `intervalMs: 1, backoffCapMs: 2`):
  - sequenced replies `running → running → completed`: `done` resolves with the
    completed run, `onUpdate` saw all three, `requestUrlCalls.length === 3`;
  - already-terminal first reply: settles after exactly one call;
  - `cancel()` after the first update: `done` resolves `undefined` and the call
    count stops growing (await a few timer ticks to prove no further polls);
  - transient error mid-watch (`running → 503 → completed`): still resolves with
    the completed run (backoff swallowed the 503);
  - first reply 401: `done` rejects with `FactorinAuthError`, exactly one call;
  - `cancel()` twice: no throw (idempotence).
- **mocks regression**: `replyWith(a, b)` sequencing — second call gets `b`, third
  still `b`.

### 6. Local checks and handoff

- `bun fix` (format/lint autofix) then `bun check` (tsc + oxlint + oxfmt) — both
  must be clean. **Do not run `bun tests` locally** — stage the changes and let
  `ci.yml` run the suite; CI results are authoritative.
- Files touched: `src/api/types.ts`, `src/api/client.ts` (constant extraction only),
  `src/api/workflows.ts` (new), `test/mocks.ts`, `test/workflows.test.ts` (new).
  Nothing under `src/backend/`, `src/sync/`, or `src/index.ts`.

## Validation

The task is done when all of the following hold (asserted by the tests above unless
noted):

1. Each endpoint sends the right URL, method, Bearer header, `throw: false`, and —
   for the trigger — a snake_case JSON body with optional fields omitted; the
   `content_path` is passed through verbatim (no prefixing/translation).
2. Trigger 404 and 422 produce **two distinct error classes with distinct,
   path-naming, user-actionable messages** — neither falls through to the generic
   `Factor.In API error: <status>`.
3. 401/403 on any workflow endpoint throws `FactorinAuthError` with the same
   message `fetchBootstrap` uses (shared constant, not a copy).
4. Status/list/stop responses normalize snake_case → camelCase, and every run and
   output carries **both** `contentItemId` and `contentPath` so the UI can map runs
   to vault files without an id table.
5. The poller resolves on terminal status, reports intermediate states via
   `onUpdate`, backs off (and recovers) on transient errors, fails fast on
   `FactorinAuthError`, and **cancels cleanly**: `done` settles, timers are
   cleared, and no further HTTP calls occur after `cancel()`.
6. `POST /workflows/:id/continue` is absent (deferred), and no pre-flight
   `content_items/lookup` call exists anywhere in the new code.
7. `grep`-check (manual): `src/api/workflows.ts` imports only from `obsidian`
   (indirectly via client helpers is fine) and `./client` / `./types` — no
   `@hesprs/sync-engine-sdk`, nothing from `src/backend/` or `src/sync/`.
8. `bun check` passes locally; the full `bun tests` suite passes in CI (`ci.yml`),
   including the untouched pre-existing tests (mocks change is backward-compatible).

## Notes for the implementing session

- The Overview document (`documents/overview.md`) is a project content item, not in
  this repo; the task file restates the needed sections (§8.2a/§8.3/§8.4).
- Token permissions (`workflows` scope) are in-memory only until startup re-auth
  (§6.3, already shipped in `src/index.ts`) — nothing to persist here; the UI task
  reads `module.permissions`.
- Flag the two assumed wire shapes (list envelope, stop response) with a short
  comment so the server team can correct them cheaply.
