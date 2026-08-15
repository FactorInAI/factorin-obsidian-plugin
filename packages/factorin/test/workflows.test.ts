import { beforeEach, describe, expect, test } from 'bun:test';
import type { FactorinWorkflowRun } from '@/api/types';
import { FACTORIN_API_BASE, FACTORIN_TOKEN_REJECTED } from '@/api/client';
import {
	FactorinNotRunnableError,
	FactorinPathNotFoundError,
	fetchWorkflowRun,
	listWorkflowRuns,
	stopWorkflowRun,
	triggerWorkflow,
	watchWorkflowRun,
} from '@/api/workflows';
import { replyWith, requestUrlCalls } from './mocks';

/** A run as the server sends it — wire-shaped, like `payload()` in `api-client.test.ts`. */
function run(overrides: Record<string, unknown> = {}) {
	return {
		content_item_id: 42,
		content_path: 'notes/draft.md',
		friendly_name: 'Polish draft',
		id: 'wf_1',
		outputs: [],
		started_at: '2026-08-02T10:00:00Z',
		status: 'running',
		...overrides,
	};
}

/** The minimum a trigger needs; every optional field absent. */
const MINIMAL_TRIGGER = {
	accountSlug: 'acme',
	contentPath: 'notes/draft.md',
	mode: 'inline',
	outputType: 'ContentVersion',
} as const;

/** Fast enough that a whole watch settles inside a test, slow enough to be a real timer. */
const FAST_WATCH = { backoffCapMs: 2, intervalMs: 1 };

beforeEach(() => {
	requestUrlCalls.length = 0;
	replyWith({ json: run(), status: 200 });
});

describe('triggerWorkflow', () => {
	test('POSTs a snake_cased body to /workflows with the Bearer token', async () => {
		replyWith({
			json: { friendly_name: 'Polish draft', status: 'pending', workflow_id: 'wf_1' },
			status: 202,
		});
		await triggerWorkflow('fi_live_token', {
			...MINIMAL_TRIGGER,
			inputs: { tone: 'formal' },
			promptContentPath: 'prompts/polish.md',
		});
		const [call] = requestUrlCalls;
		expect(call).toEqual({
			body: expect.any(String),
			contentType: 'application/json',
			headers: { Authorization: 'Bearer fi_live_token' },
			method: 'POST',
			throw: false,
			url: `${FACTORIN_API_BASE}/workflows`,
		});
		expect(JSON.parse(call.body ?? '{}')).toEqual({
			account_slug: 'acme',
			content_path: 'notes/draft.md',
			inputs: { tone: 'formal' },
			mode: 'inline',
			output_type: 'ContentVersion',
			prompt_content_path: 'prompts/polish.md',
		});
	});

	test('omits prompt_content_path and inputs when they are not given', async () => {
		replyWith({
			json: { friendly_name: 'Polish draft', status: 'pending', workflow_id: 'wf_1' },
			status: 202,
		});
		await triggerWorkflow('fi_x', MINIMAL_TRIGGER);
		expect(JSON.parse(requestUrlCalls[0].body ?? '{}')).toEqual({
			account_slug: 'acme',
			content_path: 'notes/draft.md',
			mode: 'inline',
			output_type: 'ContentVersion',
		});
	});

	/*
	 * The vault root *is* the account Drive root (Overview §7), so the path the
	 * plugin holds is already the path the server resolves — anything added here
	 * would be a bug, not a convenience.
	 */
	test('sends content_path verbatim, with no prefix or leading slash', async () => {
		replyWith({
			json: { friendly_name: 'x', status: 'pending', workflow_id: 'wf_1' },
			status: 202,
		});
		await triggerWorkflow('fi_x', { ...MINIMAL_TRIGGER, contentPath: 'notes/sub/deep.md' });
		expect(JSON.parse(requestUrlCalls[0].body ?? '{}')).toEqual({
			account_slug: 'acme',
			content_path: 'notes/sub/deep.md',
			mode: 'inline',
			output_type: 'ContentVersion',
		});
	});

	test('normalizes the 202: workflow_id becomes the run id', async () => {
		replyWith({
			json: { friendly_name: 'Polish draft', status: 'pending', workflow_id: 'wf_9' },
			status: 202,
		});
		expect(await triggerWorkflow('fi_x', MINIMAL_TRIGGER)).toEqual({
			friendlyName: 'Polish draft',
			id: 'wf_9',
			status: 'pending',
		});
	});

	test.each([401, 403])('%i reads as a rejected token, not a server fault', (status) => {
		replyWith({ status });
		return expect(triggerWorkflow('fi_revoked', MINIMAL_TRIGGER)).rejects.toThrow(
			FACTORIN_TOKEN_REJECTED,
		);
	});

	test('404 names the path and explains what cannot run, not the status code', async () => {
		replyWith({ status: 404 });
		const failure = triggerWorkflow('fi_x', { ...MINIMAL_TRIGGER, contentPath: 'gone.md' });
		await expect(failure).rejects.toThrow(FactorinPathNotFoundError);
		await expect(failure).rejects.toThrow(/no content item at "gone\.md"/v);
	});

	test('422 says the path is a workspace file with nothing behind it', async () => {
		replyWith({ status: 422 });
		const failure = triggerWorkflow('fi_x', { ...MINIMAL_TRIGGER, contentPath: 'raw.png' });
		await expect(failure).rejects.toThrow(FactorinNotRunnableError);
		await expect(failure).rejects.toThrow(/"raw\.png" is a workspace file/v);
	});

	test('any other non-202 surfaces the status code', () => {
		replyWith({ status: 500 });
		return expect(triggerWorkflow('fi_x', MINIMAL_TRIGGER)).rejects.toThrow(
			'Factor.In API error: 500',
		);
	});
});

describe('listWorkflowRuns', () => {
	beforeEach(() => {
		replyWith({ json: { workflows: [run()] }, status: 200 });
	});

	test('filters by account and content path, both percent-encoded', async () => {
		await listWorkflowRuns('fi_x', { accountSlug: 'acme', contentPath: 'notes/a & b.md' });
		expect(requestUrlCalls).toEqual([
			{
				headers: { Authorization: 'Bearer fi_x' },
				method: 'GET',
				throw: false,
				url: `${FACTORIN_API_BASE}/workflows?account_slug=acme&content_path=notes%2Fa%20%26%20b.md`,
			},
		]);
	});

	test('omits content_path entirely when not filtering by note', async () => {
		await listWorkflowRuns('fi_x', { accountSlug: 'acme' });
		expect(requestUrlCalls[0].url).toBe(`${FACTORIN_API_BASE}/workflows?account_slug=acme`);
	});

	test('normalizes every run in the envelope', async () => {
		expect(await listWorkflowRuns('fi_x', { accountSlug: 'acme' })).toEqual([
			{
				contentItemId: 42,
				contentPath: 'notes/draft.md',
				friendlyName: 'Polish draft',
				id: 'wf_1',
				outputs: [],
				startedAt: '2026-08-02T10:00:00Z',
				status: 'running',
			},
		]);
	});

	test('an envelope without a workflows key reads as no runs', async () => {
		replyWith({ json: {}, status: 200 });
		expect(await listWorkflowRuns('fi_x', { accountSlug: 'acme' })).toEqual([]);
	});

	test('a non-200 surfaces the status code', () => {
		replyWith({ status: 503 });
		return expect(listWorkflowRuns('fi_x', { accountSlug: 'acme' })).rejects.toThrow(
			'Factor.In API error: 503',
		);
	});
});

describe('fetchWorkflowRun', () => {
	test('GETs the run by its server-minted id', async () => {
		await fetchWorkflowRun('fi_x', 'wf 1/2');
		expect(requestUrlCalls).toEqual([
			{
				headers: { Authorization: 'Bearer fi_x' },
				method: 'GET',
				throw: false,
				url: `${FACTORIN_API_BASE}/workflows/wf%201%2F2`,
			},
		]);
	});

	/*
	 * Both addresses survive normalization — that pairing is what lets the UI map a
	 * run back to a vault file without keeping an id table of its own.
	 */
	test('normalizes snake_case to camelCase, outputs included', async () => {
		replyWith({
			json: run({
				completed_at: '2026-08-02T10:04:00Z',
				outputs: [
					{
						content_item_id: 77,
						content_path: 'notes/draft.md',
						id: 5,
						type: 'ContentVersion',
					},
				],
				status: 'completed',
			}),
			status: 200,
		});
		expect(await fetchWorkflowRun('fi_x', 'wf_1')).toEqual({
			completedAt: '2026-08-02T10:04:00Z',
			contentItemId: 42,
			contentPath: 'notes/draft.md',
			friendlyName: 'Polish draft',
			id: 'wf_1',
			outputs: [
				{ contentItemId: 77, contentPath: 'notes/draft.md', id: 5, type: 'ContentVersion' },
			],
			startedAt: '2026-08-02T10:00:00Z',
			status: 'completed',
		});
	});

	test('a run whose outputs the server omits reads as none, never undefined', async () => {
		replyWith({ json: run({ outputs: undefined }), status: 200 });
		expect((await fetchWorkflowRun('fi_x', 'wf_1')).outputs).toEqual([]);
	});

	test('an unknown run id is an ordinary status error, unlike the trigger 404', () => {
		replyWith({ status: 404 });
		return expect(fetchWorkflowRun('fi_x', 'wf_gone')).rejects.toThrow(
			'Factor.In API error: 404',
		);
	});

	test.each([401, 403])('%i reads as a rejected token', (status) => {
		replyWith({ status });
		return expect(fetchWorkflowRun('fi_x', 'wf_1')).rejects.toThrow(FACTORIN_TOKEN_REJECTED);
	});
});

describe('stopWorkflowRun', () => {
	test('PATCHes the stop sub-resource and normalizes the updated run', async () => {
		replyWith({ json: run({ status: 'stopped' }), status: 200 });
		const stopped = await stopWorkflowRun('fi_x', 'wf_1');
		expect(requestUrlCalls).toEqual([
			{
				headers: { Authorization: 'Bearer fi_x' },
				method: 'PATCH',
				throw: false,
				url: `${FACTORIN_API_BASE}/workflows/wf_1/stop`,
			},
		]);
		expect(stopped.status).toBe('stopped');
		expect(stopped.contentPath).toBe('notes/draft.md');
	});

	test('a non-200 surfaces the status code', () => {
		replyWith({ status: 409 });
		return expect(stopWorkflowRun('fi_x', 'wf_1')).rejects.toThrow('Factor.In API error: 409');
	});
});

describe('watchWorkflowRun', () => {
	test('polls until a terminal status and reports every state on the way', async () => {
		replyWith(
			{ json: run({ status: 'running' }), status: 200 },
			{ json: run({ status: 'waiting' }), status: 200 },
			{ json: run({ status: 'completed' }), status: 200 },
		);
		const seen: Array<FactorinWorkflowRun> = [];
		const watch = watchWorkflowRun('fi_x', 'wf_1', (update) => seen.push(update), FAST_WATCH);
		expect((await watch.done)?.status).toBe('completed');
		expect(seen.map((update) => update.status)).toEqual(['running', 'waiting', 'completed']);
		expect(requestUrlCalls).toHaveLength(3);
	});

	test('an already-terminal run settles in a single round trip', async () => {
		replyWith({ json: run({ status: 'failed' }), status: 200 });
		const watch = watchWorkflowRun('fi_x', 'wf_1', undefined, FAST_WATCH);
		expect((await watch.done)?.status).toBe('failed');
		expect(requestUrlCalls).toHaveLength(1);
	});

	test('backs off over a transient failure instead of giving up', async () => {
		replyWith(
			{ json: run({ status: 'running' }), status: 200 },
			{ status: 503 },
			{ json: run({ status: 'completed' }), status: 200 },
		);
		const seen: Array<FactorinWorkflowRun> = [];
		const watch = watchWorkflowRun('fi_x', 'wf_1', (update) => seen.push(update), FAST_WATCH);
		expect((await watch.done)?.status).toBe('completed');
		// The 503 is swallowed: it never reaches `onUpdate`, it only delays the retry.
		expect(seen.map((update) => update.status)).toEqual(['running', 'completed']);
		expect(requestUrlCalls).toHaveLength(3);
	});

	test('cancel() settles done with undefined and stops polling', async () => {
		replyWith({ json: run({ status: 'running' }), status: 200 });
		const seen: Array<FactorinWorkflowRun> = [];
		const watch = watchWorkflowRun('fi_x', 'wf_1', (update) => seen.push(update), FAST_WATCH);
		await Bun.sleep(10);
		watch.cancel();
		expect(await watch.done).toBeUndefined();
		expect(seen.length).toBeGreaterThan(0);
		// Let any request already in flight land before pinning the count.
		await Bun.sleep(10);
		const settled = requestUrlCalls.length;
		await Bun.sleep(30);
		expect(requestUrlCalls).toHaveLength(settled);
	});

	/*
	 * "Watch until I see X, then stop" is the obvious caller, and it cancels from
	 * inside the callback — the one moment there is no armed timer for `cancel()`
	 * to clear, so the poll loop has to notice on its way out instead.
	 */
	test('cancel() from inside onUpdate arms no further poll', async () => {
		replyWith({ json: run({ status: 'running' }), status: 200 });
		const watch = watchWorkflowRun('fi_x', 'wf_1', () => watch.cancel(), FAST_WATCH);
		expect(await watch.done).toBeUndefined();
		await Bun.sleep(20);
		expect(requestUrlCalls).toHaveLength(1);
	});

	test('cancel() is idempotent, including after the run finished', async () => {
		replyWith({ json: run({ status: 'completed' }), status: 200 });
		const watch = watchWorkflowRun('fi_x', 'wf_1', undefined, FAST_WATCH);
		await watch.done;
		expect(() => {
			watch.cancel();
			watch.cancel();
		}).not.toThrow();
		expect((await watch.done)?.status).toBe('completed');
	});

	/*
	 * Without this, a throwing callback would kill the poll loop with `done`
	 * forever pending — the one way a watch could stall silently.
	 */
	test('an onUpdate that throws rejects done and ends the watch', async () => {
		replyWith({ json: run({ status: 'running' }), status: 200 });
		const watch = watchWorkflowRun(
			'fi_x',
			'wf_1',
			() => {
				throw new Error('listener bug');
			},
			FAST_WATCH,
		);
		await expect(watch.done).rejects.toThrow('listener bug');
		await Bun.sleep(20);
		expect(requestUrlCalls).toHaveLength(1);
	});

	/*
	 * A revoked token never starts working again, so retrying is pointless noise —
	 * and this is the same signal the startup re-auth (§6.3) disconnects on.
	 */
	test('a rejected token fails the watch immediately, without a retry', async () => {
		replyWith({ status: 401 });
		const watch = watchWorkflowRun('fi_x', 'wf_1', undefined, FAST_WATCH);
		await expect(watch.done).rejects.toThrow(FACTORIN_TOKEN_REJECTED);
		await Bun.sleep(20);
		expect(requestUrlCalls).toHaveLength(1);
	});
});

describe('mocks', () => {
	test('the rejected-token message is the one fetchBootstrap uses, not a copy', () => {
		expect(FACTORIN_TOKEN_REJECTED).toBe(
			'Factor.In rejected the token. Check it was copied whole and not revoked.',
		);
	});

	test('replyWith sequences replies and the last one sticks', async () => {
		replyWith(
			{ json: run({ id: 'first' }), status: 200 },
			{ json: run({ id: 'rest' }), status: 200 },
		);
		expect((await fetchWorkflowRun('fi_x', 'wf_1')).id).toBe('first');
		expect((await fetchWorkflowRun('fi_x', 'wf_1')).id).toBe('rest');
		expect((await fetchWorkflowRun('fi_x', 'wf_1')).id).toBe('rest');
	});
});
