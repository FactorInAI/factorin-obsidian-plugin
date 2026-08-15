import type { RequestUrlParam, RequestUrlResponse } from 'obsidian';
import { requestUrl } from 'obsidian';
import type {
	FactorinWorkflowMode,
	FactorinWorkflowOutput,
	FactorinWorkflowOutputType,
	FactorinWorkflowRun,
	FactorinWorkflowStarted,
	FactorinWorkflowStatus,
	FactorinWorkflowTrigger,
} from './types';
import { FACTORIN_API_BASE, FACTORIN_TOKEN_REJECTED, FactorinAuthError } from './client';

/**
 * The `/workflows` half of the Factor.In REST API — trigger a run, list runs,
 * read one, stop one, and watch one to completion (Overview document §8.2a,
 * §8.3, §8.4). Same transport and auth as `./client`: Obsidian's `requestUrl`,
 * the Bearer token passed per call and never stored.
 *
 * The whole surface is **path-addressed**: the plugin sends `account_slug` +
 * `content_path` and the server resolves it at dispatch time. There is
 * deliberately no pre-flight `content_items/lookup` anywhere in here — a
 * lookup-then-post pair would reintroduce the rename race the single-call design
 * removes. Whether to *offer* a run at all (permissions, path shape) belongs to
 * the UI layer; these functions are inert until called.
 *
 * `POST /workflows/:id/continue` (append/continue a run) is part of the server
 * contract but deferred by the task, so it is intentionally not implemented here.
 */

/**
 * A run as the server sends it. Only this file ever sees the snake_case shapes —
 * see the header of `./types`.
 */
type WireOutput = {
	content_item_id: number;
	content_path: string;
	id: number;
	type: string;
};

type WireRun = {
	completed_at?: string;
	content_item_id?: number;
	content_path?: string;
	friendly_name: string;
	id: string;
	outputs?: Array<WireOutput>;
	started_at?: string;
	status: FactorinWorkflowStatus;
};

/**
 * The 202 body of `POST /workflows`. Note the id arrives as `workflow_id` here
 * and as `id` on every later read — {@link normalizeStarted} settles that.
 */
type WireStarted = {
	friendly_name: string;
	status: FactorinWorkflowStatus;
	workflow_id: string;
};

/**
 * ASSUMED wire shape: `GET /workflows` is taken to answer with a `workflows`
 * envelope. Cheap to correct if the server team says otherwise — only
 * {@link listWorkflowRuns} reads it.
 */
type WireRunList = { workflows?: Array<WireRun> };

type WireTrigger = {
	account_slug: string;
	content_path: string;
	inputs?: Record<string, unknown>;
	mode: FactorinWorkflowMode;
	output_type: FactorinWorkflowOutputType;
	prompt_content_path?: string;
};

/**
 * A trigger's `content_path` matched nothing the server can run (404): no
 * content item at that path, or the file is a passthrough / `.obsidian` file.
 * A path can fail this way where an id could not, so the plugin owns the
 * message — distinct from the generic status error, which for `GET
 * /workflows/:id` still means the ordinary "unknown run id".
 */
export class FactorinPathNotFoundError extends Error {
	override readonly name = 'FactorinPathNotFoundError';
}

/**
 * A trigger's `content_path` resolved to a `workspace_file` with no content item
 * behind it (422) — the file synced, but there is nothing for a workflow to act
 * on.
 */
export class FactorinNotRunnableError extends Error {
	override readonly name = 'FactorinNotRunnableError';
}

/** How often {@link watchWorkflowRun} polls a live run; runs are minutes-long. */
const WATCH_INTERVAL_MS = 3_000;

/** The ceiling the poll delay doubles towards while the API is unreachable. */
const WATCH_BACKOFF_CAP_MS = 30_000;

/** The statuses that end a run — nothing follows them, so the poller stops. */
const TERMINAL_STATUSES = new Set<FactorinWorkflowStatus>(['completed', 'failed', 'stopped']);

type WorkflowsRequest = {
	/** JSON-encoded when present, which also sets the content type. */
	body?: unknown;
	method?: string;
	/** Appended to {@link FACTORIN_API_BASE}, query string included. */
	path: string;
	token: string;
};

/**
 * The shared transport: Bearer header, `throw: false` (statuses are handled, not
 * thrown), and the one 401/403 → {@link FactorinAuthError} mapping every
 * endpoint needs. Everything else comes back raw, because each endpoint has its
 * own view of which statuses are meaningful.
 */
async function workflowsRequest(request: WorkflowsRequest): Promise<RequestUrlResponse> {
	const params: RequestUrlParam = {
		headers: { Authorization: `Bearer ${request.token}` },
		method: request.method ?? 'GET',
		throw: false,
		url: `${FACTORIN_API_BASE}${request.path}`,
	};
	if (request.body !== undefined) {
		params.body = JSON.stringify(request.body);
		params.contentType = 'application/json';
	}
	const response = await requestUrl(params);
	if (response.status === 401 || response.status === 403)
		throw new FactorinAuthError(FACTORIN_TOKEN_REJECTED);
	return response;
}

function normalizeOutput(raw: WireOutput): FactorinWorkflowOutput {
	return {
		contentItemId: raw.content_item_id,
		contentPath: raw.content_path,
		id: raw.id,
		type: raw.type,
	};
}

/** Wire → package shape. A run with no artefacts yet simply has none, not `undefined`. */
function normalizeRun(raw: WireRun): FactorinWorkflowRun {
	return {
		completedAt: raw.completed_at,
		contentItemId: raw.content_item_id,
		contentPath: raw.content_path,
		friendlyName: raw.friendly_name,
		id: raw.id,
		outputs: (raw.outputs ?? []).map(normalizeOutput),
		startedAt: raw.started_at,
		status: raw.status,
	};
}

function normalizeStarted(raw: WireStarted): FactorinWorkflowStarted {
	return { friendlyName: raw.friendly_name, id: raw.workflow_id, status: raw.status };
}

/**
 * Start a run against a vault path — `POST /workflows`, requires `workflows:write`.
 *
 * Resolution failures are part of the contract, not transport noise: a 404 or
 * 422 means the *path* was the problem, and each gets its own error class so the
 * UI can say something actionable instead of a bare status code.
 */
export async function triggerWorkflow(
	token: string,
	trigger: FactorinWorkflowTrigger,
): Promise<FactorinWorkflowStarted> {
	const body: WireTrigger = {
		account_slug: trigger.accountSlug,
		content_path: trigger.contentPath,
		mode: trigger.mode,
		output_type: trigger.outputType,
	};
	/*
	 * Omitted rather than sent as `undefined`: `JSON.stringify` would drop them
	 * anyway, but building the object this way keeps the sent body and the type
	 * honest about what the server actually receives.
	 */
	if (trigger.inputs !== undefined) body.inputs = trigger.inputs;
	if (trigger.promptContentPath !== undefined)
		body.prompt_content_path = trigger.promptContentPath;
	const response = await workflowsRequest({ body, method: 'POST', path: '/workflows', token });
	if (response.status === 404)
		throw new FactorinPathNotFoundError(
			`Factor.In has no content item at "${trigger.contentPath}". Passthrough and .obsidian files cannot run workflows — check the file has finished syncing.`,
		);
	if (response.status === 422)
		throw new FactorinNotRunnableError(
			`"${trigger.contentPath}" is a workspace file with no content item behind it, so it cannot run a workflow.`,
		);
	if (response.status !== 202) throw new Error(`Factor.In API error: ${response.status}`);
	return normalizeStarted(response.json as WireStarted);
}

/**
 * The runs the token can see — `GET /workflows`, requires `workflows:read`.
 * Filtering by `contentPath` is how the UI answers "what is running on this
 * note?" without keeping its own table.
 */
export async function listWorkflowRuns(
	token: string,
	filter: { accountSlug: string; contentPath?: string },
): Promise<Array<FactorinWorkflowRun>> {
	const query = [`account_slug=${encodeURIComponent(filter.accountSlug)}`];
	if (filter.contentPath !== undefined)
		query.push(`content_path=${encodeURIComponent(filter.contentPath)}`);
	// ASSUMED: `account_slug` + `content_path` are the filter's parameter names.
	const response = await workflowsRequest({ path: `/workflows?${query.join('&')}`, token });
	if (response.status !== 200) throw new Error(`Factor.In API error: ${response.status}`);
	return ((response.json as WireRunList).workflows ?? []).map(normalizeRun);
}

/**
 * One run's status and outputs — `GET /workflows/:id`, requires `workflows:read`.
 * A 404 here is an unknown run id, an ordinary error, unlike the trigger's.
 */
export async function fetchWorkflowRun(token: string, id: string): Promise<FactorinWorkflowRun> {
	const response = await workflowsRequest({
		path: `/workflows/${encodeURIComponent(id)}`,
		token,
	});
	if (response.status !== 200) throw new Error(`Factor.In API error: ${response.status}`);
	return normalizeRun(response.json as WireRun);
}

/**
 * Stop a live run — `PATCH /workflows/:id/stop`, requires `workflows:write`.
 * ASSUMED wire shape: the updated run comes back with a 200.
 */
export async function stopWorkflowRun(token: string, id: string): Promise<FactorinWorkflowRun> {
	const response = await workflowsRequest({
		method: 'PATCH',
		path: `/workflows/${encodeURIComponent(id)}/stop`,
		token,
	});
	if (response.status !== 200) throw new Error(`Factor.In API error: ${response.status}`);
	return normalizeRun(response.json as WireRun);
}

/** Tuning for {@link watchWorkflowRun}; the defaults are the production values. */
export type FactorinWorkflowWatchOptions = {
	/** Ceiling for the doubling error backoff. Default 30s. */
	backoffCapMs?: number;
	/** Delay between successful polls. Default 3s. */
	intervalMs?: number;
};

/** A watch in flight; `done` always settles — see {@link watchWorkflowRun}. */
export type FactorinWorkflowWatch = {
	/** Idempotent: stops the timer and settles `done` with `undefined`. */
	cancel: () => void;
	/** The terminal run, or `undefined` if the watch was cancelled first. */
	done: Promise<FactorinWorkflowRun | undefined>;
};

/**
 * Poll a run to completion (Overview §8.4). Polling is the supported mechanism
 * here, not a placeholder — runs take minutes, and push over the app's
 * `WorkflowStatusService` broadcasts is explicitly out of scope.
 *
 * The first fetch happens immediately and nothing is scheduled until it
 * resolves, so watching an already-terminal run costs exactly one round trip.
 * `onUpdate` sees every state read, including the intermediate ones.
 *
 * Failures are triaged: a {@link FactorinAuthError} **rejects `done`** at once
 * (a revoked token will never start working, and it is the same signal the
 * startup re-auth branches on), while any other error keeps the last-known state
 * and retries with the delay doubled up to `backoffCapMs`, resetting on the next
 * success. An error *thrown by `onUpdate`* also rejects `done` and ends the
 * watch — swallowing it would hide a caller bug, and retrying would replay it.
 * `cancel()` resolves `done` with `undefined` rather than rejecting, so a
 * fire-and-forget caller cannot be handed an unhandled rejection.
 */
export function watchWorkflowRun(
	token: string,
	id: string,
	onUpdate?: (run: FactorinWorkflowRun) => void,
	options?: FactorinWorkflowWatchOptions,
): FactorinWorkflowWatch {
	const intervalMs = options?.intervalMs ?? WATCH_INTERVAL_MS;
	const backoffCapMs = options?.backoffCapMs ?? WATCH_BACKOFF_CAP_MS;
	let cancelled = false;
	let delay = intervalMs;
	/*
	 * A closure over the timer handle rather than the handle itself, for the same
	 * reason `cancelReauthRetry` in `../index` is one: the bare global's return
	 * type differs between the DOM and Bun typings this package compiles against,
	 * and `window.setTimeout` is not available under `bun test`.
	 */
	let cancelTimer: (() => void) | undefined;
	let settle: (run?: FactorinWorkflowRun) => void = () => {};
	let fail: (error: unknown) => void = () => {};
	// The executor runs synchronously, so both are assigned before `poll` can fire.
	const done = new Promise<FactorinWorkflowRun | undefined>((resolve, reject) => {
		settle = resolve;
		fail = reject;
	});
	const poll = async () => {
		let run: FactorinWorkflowRun | undefined;
		try {
			run = await fetchWorkflowRun(token, id);
		} catch (error) {
			if (cancelled) return;
			if (error instanceof FactorinAuthError) {
				fail(error);
				return;
			}
			delay = Math.min(delay * 2, backoffCapMs);
		}
		// Re-checked after the await: `cancel()` may have landed mid-flight.
		if (cancelled) return;
		if (run) {
			delay = intervalMs;
			try {
				onUpdate?.(run);
			} catch (error) {
				// A throwing callback would otherwise stall the watch with `done`
				// forever pending — reject instead, keeping "done always settles".
				fail(error);
				return;
			}
			if (TERMINAL_STATUSES.has(run.status)) {
				settle(run);
				return;
			}
		}
		/*
		 * Checked once more because `onUpdate` ran synchronously just above and is
		 * allowed to `cancel()` — "watch until I see X" is the obvious caller. At
		 * that moment no timer exists yet for `cancel()` to clear, so without this
		 * the next one would still be armed and would fire one more request.
		 */
		if (cancelled) return;
		const timer = setTimeout(() => {
			cancelTimer = undefined;
			void poll();
		}, delay);
		cancelTimer = () => clearTimeout(timer);
	};
	void poll();
	return {
		cancel: () => {
			if (cancelled) return;
			cancelled = true;
			cancelTimer?.();
			cancelTimer = undefined;
			settle();
		},
		done,
	};
}
