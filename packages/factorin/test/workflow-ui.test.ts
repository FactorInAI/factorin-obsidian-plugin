import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import type { FactorinWorkflowUiHost } from '@/workflow-ui';
import { FACTORIN_API_BASE } from '@/api/client';
import { FACTORIN_ICON } from '@/icon';
import { FactorinWorkflowUi } from '@/workflow-ui';
import { notices, openedModals, renderedSettings, replyWith, requestUrlCalls } from './mocks';
import { createModuleContext, translate } from './module-context';

/**
 * The §8 workflow UI, driven exactly as Obsidian would: commands through their
 * `checkCallback`s, the modal through the recorded `Setting` buttons, the
 * poller through `replyWith` reply sequences. Wire payloads are snake_cased —
 * shaped like the server, as in `workflows.test.ts`.
 */

/** A run as `GET /workflows/:id` sends it. */
function wireRun(overrides: Record<string, unknown> = {}) {
	return {
		content_item_id: 42,
		content_path: 'notes/draft.md',
		friendly_name: 'Polish draft',
		id: 'wf_1',
		outputs: [],
		status: 'running',
		...overrides,
	};
}

/** The 202 from `POST /workflows`. */
const STARTED = { friendly_name: 'Polish draft', status: 'pending', workflow_id: 'wf_1' };

/** One macrotask: lets a click's async submit and the watch's first poll land. */
const flush = () => Bun.sleep(1);

/** The most recently opened modal — the one the user sees. */
const modal = () => {
	const opened = openedModals.at(-1);
	if (!opened) throw new Error('no modal was opened');
	return opened;
};

/** The modal child with this class, e.g. the status line. */
const modalChild = (cls: string) => modal().contentEl.children.find((child) => child.cls === cls);

/** The most recently rendered button labelled `text` (buttons re-render per state). */
const button = (text: string) => {
	for (let index = renderedSettings.length - 1; index >= 0; index--) {
		const match = renderedSettings[index].buttons.find((candidate) => candidate.text === text);
		if (match) return match;
	}
	throw new Error(`no "${text}" button rendered`);
};

/** The prompt textarea of the write form on screen. */
const promptArea = () => {
	const setting = renderedSettings.findLast((candidate) => candidate.textArea);
	if (!setting?.textArea) throw new Error('no prompt textarea rendered');
	return setting.textArea;
};

/** Teardown callbacks from `register()`, run after every test to cancel watches. */
let teardowns: Array<() => void> = [];

function setup(hostOverrides: Partial<FactorinWorkflowUiHost> = {}) {
	const harness = createModuleContext();
	const host: FactorinWorkflowUiHost = {
		accountSlug: () => 'acme',
		connected: () => true,
		permissions: () => ({ workflows: 'write' }),
		token: () => 'fi_live_token',
		translate,
		...hostOverrides,
	};
	const ui = new FactorinWorkflowUi(harness, host);
	const disposers = ui.register();
	teardowns.push(...disposers);
	return { disposers, harness, ui };
}

/** Find a registered command by id; both always register, gating is per-check. */
function command(harness: ReturnType<typeof createModuleContext>, id: string) {
	const found = harness.commands.find((candidate) => candidate.id === id);
	if (!found) throw new Error(`command ${id} was not registered`);
	return found;
}

/** Open the write form on `notes/draft.md`, type a prompt, and click Run. */
async function launchWrite(
	harness: ReturnType<typeof createModuleContext>,
	promptText = 'Polish the intro',
) {
	harness.activeFile = { extension: 'md', path: 'notes/draft.md' };
	command(harness, 'factorin-write-with-ai').checkCallback(false);
	promptArea().changed(promptText);
	button('Run').click();
	await flush();
}

beforeEach(() => {
	notices.length = 0;
	openedModals.length = 0;
	renderedSettings.length = 0;
	requestUrlCalls.length = 0;
	replyWith({ json: wireRun(), status: 200 });
});

afterEach(() => {
	// Dispose is idempotent; cancelling the active watch also disarms any leftover
	// 3s poll timer, so no polling bleeds across tests.
	for (const dispose of teardowns) dispose();
	teardowns = [];
});

describe('registration', () => {
	test('registers both commands, the ribbon, the status bar, and the CSS', () => {
		const { harness } = setup();
		expect(command(harness, 'factorin-write-with-ai').name).toBe('Factor.In: Write with AI');
		expect(command(harness, 'factorin-run-task-with-ai').name).toBe(
			'Factor.In: Run Task with AI',
		);
		for (const registered of harness.commands) expect(registered.icon).toBe(FACTORIN_ICON);
		expect(harness.ribbonIcons).toHaveLength(1);
		expect(harness.ribbonIcons[0].icon).toBe(FACTORIN_ICON);
		expect(harness.ribbonIcons[0].title).toBe('Factor.In: write or run with AI');
		expect(harness.statusBarItems).toHaveLength(1);
		expect(harness.statusBarItems[0].text).toBe('');
		expect(harness.statusBarItems[0].classes.has('factorin-workflow-statusbar')).toBe(true);
		expect(harness.cssRegistrations[0]).toContain('.factorin-workflow-modal');
	});

	test('dispose unregisters the CSS and removes the ribbon and status bar', () => {
		const { disposers, harness } = setup();
		for (const dispose of disposers) dispose();
		expect(harness.cssRegistrations).toHaveLength(0);
		expect(harness.ribbonIcons[0].el.removed).toBe(true);
		expect(harness.statusBarItems[0].removed).toBe(true);
	});
});

describe('command gating', () => {
	test('a document offers Write, never Run; a task offers Run, never Write', () => {
		const { harness } = setup();
		const write = command(harness, 'factorin-write-with-ai');
		const task = command(harness, 'factorin-run-task-with-ai');
		harness.activeFile = { extension: 'md', path: 'notes/draft.md' };
		expect(write.checkCallback(true)).toBe(true);
		expect(task.checkCallback(true)).toBe(false);
		harness.activeFile = { extension: 'md', path: 'projects/apollo/tasks/report.md' };
		expect(write.checkCallback(true)).toBe(false);
		expect(task.checkCallback(true)).toBe(true);
	});

	test('only a whole `tasks` path segment marks a task item', () => {
		const { harness } = setup();
		const task = command(harness, 'factorin-run-task-with-ai');
		harness.activeFile = { extension: 'md', path: 'mytasks/report.md' };
		expect(task.checkCallback(true)).toBe(false);
		harness.activeFile = { extension: 'md', path: 'tasks/report.md' };
		expect(task.checkCallback(true)).toBe(true);
	});

	test('no active file, or a non-Markdown one, hides both commands', () => {
		const { harness } = setup();
		for (const id of ['factorin-write-with-ai', 'factorin-run-task-with-ai']) {
			// oxlint-disable-next-line unicorn/no-null -- Obsidian's `getActiveFile` contract.
			harness.activeFile = null;
			expect(command(harness, id).checkCallback(true)).toBe(false);
			harness.activeFile = { extension: 'png', path: 'notes/diagram.png' };
			expect(command(harness, id).checkCallback(true)).toBe(false);
		}
	});

	test('a token without workflows:write sees no commands', () => {
		for (const permissions of [{}, { workflows: 'read' as const }]) {
			const { harness } = setup({ permissions: () => permissions });
			harness.activeFile = { extension: 'md', path: 'notes/draft.md' };
			expect(command(harness, 'factorin-write-with-ai').checkCallback(true)).toBe(false);
		}
	});

	test('the §6.3 startup window keeps the commands offered, a bare vault does not', () => {
		// Token stored, `/me` still in flight: "not yet known", so no flash-away.
		// oxlint-disable-next-line unicorn/no-useless-undefined -- the host contract for "not yet known".
		const inFlight = setup({ connected: () => true, permissions: () => undefined });
		inFlight.harness.activeFile = { extension: 'md', path: 'notes/draft.md' };
		expect(command(inFlight.harness, 'factorin-write-with-ai').checkCallback(true)).toBe(true);
		// Never connected: nothing to wait for, hide.
		// oxlint-disable-next-line unicorn/no-useless-undefined -- same "not yet known" shape.
		const bare = setup({ connected: () => false, permissions: () => undefined });
		bare.harness.activeFile = { extension: 'md', path: 'notes/draft.md' };
		expect(command(bare.harness, 'factorin-write-with-ai').checkCallback(true)).toBe(false);
	});
});

describe('the write form', () => {
	test('opens with the target path, a prompt textarea, and Run/Cancel', () => {
		const { harness } = setup();
		harness.activeFile = { extension: 'md', path: 'notes/draft.md' };
		command(harness, 'factorin-write-with-ai').checkCallback(false);
		expect(modal().title).toBe('Factor.In: Write with AI');
		expect(modal().modalEl.classes.has('factorin-workflow-modal')).toBe(true);
		expect(modalChild('factorin-workflow-target')?.text).toBe('notes/draft.md');
		expect(promptArea().placeholder).toBe('What should Factor.In write?');
		expect(button('Run').cta).toBe(true);
		expect(button('Cancel').text).toBe('Cancel');
	});

	test('never launches without a prompt — Phase I’s floor', async () => {
		const { harness } = setup();
		await launchWrite(harness, '   ');
		expect(notices).toEqual(['Enter a prompt first.']);
		expect(requestUrlCalls).toHaveLength(0);
	});

	test('launches an inline ContentVersion run with the prompt as prompt_text', async () => {
		const { harness } = setup();
		replyWith({ json: STARTED, status: 202 }, { json: wireRun(), status: 200 });
		await launchWrite(harness, '  Polish the intro  ');
		const [trigger] = requestUrlCalls;
		expect(trigger.method).toBe('POST');
		expect(trigger.url).toBe(`${FACTORIN_API_BASE}/workflows`);
		expect(trigger.headers).toEqual({ Authorization: 'Bearer fi_live_token' });
		expect(JSON.parse(trigger.body ?? '')).toEqual({
			account_slug: 'acme',
			content_path: 'notes/draft.md',
			inputs: { prompt_text: 'Polish the intro' },
			mode: 'inline',
			output_type: 'ContentVersion',
		});
	});

	test('a launched run flips the modal to live status and fills the status bar', async () => {
		const { harness } = setup();
		replyWith(
			{ json: STARTED, status: 202 },
			{ json: wireRun({ status: 'running' }), status: 200 },
		);
		await launchWrite(harness);
		expect(modal().title).toBe('Polish draft');
		expect(modalChild('factorin-workflow-status-line')?.text).toBe('Running');
		expect(modalChild('factorin-workflow-hint')?.text).toBe(
			'You can close this window — the status bar keeps tracking the run.',
		);
		expect(button('Stop').warning).toBe(true);
		expect(harness.statusBarItems[0].text).toBe('Factor.In · Polish draft · Running');
	});
});

describe('the task confirm', () => {
	test('confirms without a textarea and dispatches a Snapshot run', async () => {
		const { harness } = setup();
		harness.activeFile = { extension: 'md', path: 'tasks/report.md' };
		command(harness, 'factorin-run-task-with-ai').checkCallback(false);
		expect(modal().title).toBe('Factor.In: Run Task with AI');
		expect(renderedSettings.some((setting) => setting.textArea)).toBe(false);
		expect(modal().contentEl.children.map((child) => child.text)).toContain(
			'Run this task with AI on Factor.In? The result syncs back into this vault as a snapshot.',
		);
		replyWith(
			{ json: { ...STARTED, friendly_name: 'Weekly report' }, status: 202 },
			{ json: wireRun({ friendly_name: 'Weekly report' }), status: 200 },
		);
		button('Run').click();
		await flush();
		const [trigger] = requestUrlCalls;
		expect(JSON.parse(trigger.body ?? '')).toEqual({
			account_slug: 'acme',
			content_path: 'tasks/report.md',
			mode: 'task',
			output_type: 'Snapshot',
		});
		expect(harness.statusBarItems[0].text).toBe('Factor.In · Weekly report · Running');
	});
});

describe('launch failures', () => {
	test('a 404 says the file is not a content item and keeps the form', async () => {
		const { harness } = setup();
		replyWith({ status: 404 });
		await launchWrite(harness);
		expect(notices).toEqual([
			'This file isn’t a Factor.In content item, so AI cannot run on it.',
		]);
		// Still the form: no run to track, so the modal re-renders the launch state.
		expect(modal().title).toBe('Factor.In: Write with AI');
		expect(harness.statusBarItems[0].text).toBe('');
	});

	test('a 422 says the path is a workspace file', async () => {
		const { harness } = setup();
		replyWith({ status: 422 });
		await launchWrite(harness);
		expect(notices).toEqual([
			'This path is a workspace file, not a content item, so AI cannot run on it.',
		]);
	});

	test('any other failure surfaces the message', async () => {
		const { harness } = setup();
		replyWith({ status: 500 });
		await launchWrite(harness);
		expect(notices).toEqual(['Factor.In could not run this: Factor.In API error: 500']);
	});

	test('a missing token asks for one instead of sending a request', async () => {
		// oxlint-disable-next-line unicorn/no-null -- the host contract for "no token".
		const { harness } = setup({ token: () => null });
		await launchWrite(harness);
		expect(notices).toEqual(['Paste your Factor.In API token first.']);
		expect(requestUrlCalls).toHaveLength(0);
	});
});

describe('the run lifecycle', () => {
	test('completion nudges a sync, announces itself, and lists the outputs', async () => {
		const { harness } = setup();
		replyWith(
			{ json: STARTED, status: 202 },
			{
				json: wireRun({
					outputs: [
						{
							content_item_id: 7,
							content_path: 'notes/draft-v2.md',
							id: 'out_1',
							type: 'ContentVersion',
						},
					],
					status: 'completed',
				}),
				status: 200,
			},
		);
		await launchWrite(harness);
		expect(harness.syncs).toBe(1);
		expect(notices).toContain(
			'Factor.In run "Polish draft" completed — syncing the result into your vault.',
		);
		expect(modalChild('factorin-workflow-status-line')?.text).toBe('Completed');
		expect(modalChild('factorin-workflow-hint')?.text).toBe(
			'The result lands in your vault with the next sync.',
		);
		const output = renderedSettings.findLast((setting) => setting.name === 'notes/draft-v2.md');
		expect(output?.buttons[0].text).toBe('Open');
		expect(harness.statusBarItems[0].text).toBe('Factor.In · Polish draft · Completed');
	});

	test('failure announces itself and does not nudge a sync', async () => {
		const { harness } = setup();
		replyWith(
			{ json: STARTED, status: 202 },
			{ json: wireRun({ status: 'failed' }), status: 200 },
		);
		await launchWrite(harness);
		expect(harness.syncs).toBe(0);
		expect(notices).toContain('Factor.In run "Polish draft" failed.');
		expect(modalChild('factorin-workflow-status-line')?.text).toBe('Failed');
	});

	test('Stop patches the run and the UI reflects stopped straight away', async () => {
		const { harness } = setup();
		replyWith(
			{ json: STARTED, status: 202 },
			{ json: wireRun({ status: 'running' }), status: 200 },
			{ json: wireRun({ status: 'stopped' }), status: 200 },
		);
		await launchWrite(harness);
		button('Stop').click();
		await flush();
		expect(requestUrlCalls.at(-1)?.method).toBe('PATCH');
		expect(requestUrlCalls.at(-1)?.url).toBe(`${FACTORIN_API_BASE}/workflows/wf_1/stop`);
		expect(notices).toContain('Factor.In run "Polish draft" stopped.');
		expect(harness.statusBarItems[0].text).toBe('Factor.In · Polish draft · Stopped');
	});

	test('a failed Stop reports the message and keeps tracking', async () => {
		const { harness } = setup();
		replyWith(
			{ json: STARTED, status: 202 },
			{ json: wireRun({ status: 'running' }), status: 200 },
			{ status: 500 },
			{ json: wireRun({ status: 'running' }), status: 200 },
		);
		await launchWrite(harness);
		button('Stop').click();
		await flush();
		expect(notices).toContain('Could not stop the Factor.In run: Factor.In API error: 500');
		expect(harness.statusBarItems[0].text).toBe('Factor.In · Polish draft · Running');
	});

	test('closing the modal keeps a live run tracked', async () => {
		const { harness } = setup();
		replyWith(
			{ json: STARTED, status: 202 },
			{ json: wireRun({ status: 'running' }), status: 200 },
		);
		await launchWrite(harness);
		modal().close();
		// Live: the status bar is the whole point of surviving the modal.
		expect(harness.statusBarItems[0].text).toBe('Factor.In · Polish draft · Running');
	});

	test('dismissing the modal on a terminal run empties the status bar', async () => {
		const { harness } = setup();
		replyWith(
			{ json: STARTED, status: 202 },
			{ json: wireRun({ status: 'completed' }), status: 200 },
		);
		await launchWrite(harness);
		expect(harness.statusBarItems[0].text).toBe('Factor.In · Polish draft · Completed');
		modal().close();
		expect(harness.statusBarItems[0].text).toBe('');
	});
});

describe('the ribbon and status bar entry points', () => {
	test('with nothing runnable open, the ribbon explains itself', () => {
		const { harness } = setup();
		harness.ribbonIcons[0].callback(undefined as unknown as MouseEvent);
		expect(notices).toEqual(['Open a Factor.In document, prompt, or task first.']);
		expect(openedModals).toHaveLength(0);
	});

	test('the ribbon opens the form the active file calls for', () => {
		const { harness } = setup();
		harness.activeFile = { extension: 'md', path: 'notes/draft.md' };
		harness.ribbonIcons[0].callback(undefined as unknown as MouseEvent);
		expect(modal().title).toBe('Factor.In: Write with AI');
		harness.activeFile = { extension: 'md', path: 'tasks/report.md' };
		harness.ribbonIcons[0].callback(undefined as unknown as MouseEvent);
		expect(modal().title).toBe('Factor.In: Run Task with AI');
	});

	test('with a run in flight, the ribbon reopens its status over any file', async () => {
		const { harness } = setup();
		replyWith(
			{ json: STARTED, status: 202 },
			{ json: wireRun({ status: 'running' }), status: 200 },
		);
		await launchWrite(harness);
		modal().close();
		harness.activeFile = { extension: 'md', path: 'tasks/other.md' };
		harness.ribbonIcons[0].callback(undefined as unknown as MouseEvent);
		expect(modal().title).toBe('Polish draft');
		expect(modalChild('factorin-workflow-status-line')?.text).toBe('Running');
	});

	test('the status bar item reopens the modal only while tracking a run', async () => {
		const { harness } = setup();
		harness.statusBarItems[0].listeners.get('click')?.(new Event('click'));
		expect(openedModals).toHaveLength(0);
		replyWith(
			{ json: STARTED, status: 202 },
			{ json: wireRun({ status: 'running' }), status: 200 },
		);
		await launchWrite(harness);
		modal().close();
		const before = openedModals.length;
		harness.statusBarItems[0].listeners.get('click')?.(new Event('click'));
		expect(openedModals.length).toBe(before + 1);
		expect(modal().title).toBe('Polish draft');
	});
});

describe('opening the produced file', () => {
	/** Wire a completed run with one output and land the modal on it. */
	async function completeWithOutput(harness: ReturnType<typeof createModuleContext>) {
		replyWith(
			{ json: STARTED, status: 202 },
			{
				json: wireRun({
					outputs: [
						{
							content_item_id: 7,
							content_path: 'notes/draft-v2.md',
							id: 'out_1',
							type: 'ContentVersion',
						},
					],
					status: 'completed',
				}),
				status: 200,
			},
		);
		await launchWrite(harness);
	}

	test('opens the synced file in a leaf and dismisses the modal', async () => {
		const { harness } = setup();
		const syncedFile = { path: 'notes/draft-v2.md' };
		const openedFiles: Array<unknown> = [];
		const app = harness.app as unknown as {
			vault: { getFileByPath?: (path: string) => unknown };
			workspace: { getLeaf?: (newLeaf: boolean) => unknown };
		};
		// oxlint-disable-next-line unicorn/no-null -- Obsidian's `getFileByPath` contract.
		app.vault.getFileByPath = (path) => (path === 'notes/draft-v2.md' ? syncedFile : null);
		app.workspace.getLeaf = () => ({
			openFile: (file: unknown) => {
				openedFiles.push(file);
			},
		});
		await completeWithOutput(harness);
		button('Open').click();
		expect(openedFiles).toEqual([syncedFile]);
		expect(modal().opened).toBe(false);
		// Dismissing a terminal run ends the tracking with it.
		expect(harness.statusBarItems[0].text).toBe('');
	});

	test('a file the sync has not delivered yet says so and nudges another sync', async () => {
		const { harness } = setup();
		const app = harness.app as unknown as {
			vault: { getFileByPath?: (path: string) => unknown };
		};
		// oxlint-disable-next-line unicorn/no-null -- Obsidian's `getFileByPath` contract.
		app.vault.getFileByPath = () => null;
		await completeWithOutput(harness);
		const syncsAfterCompletion = harness.syncs;
		button('Open').click();
		expect(notices).toContain(
			'The result has not synced into this vault yet — try again in a moment.',
		);
		expect(harness.syncs).toBe(syncsAfterCompletion + 1);
		// The modal stays up so the user can retry the same Open button.
		expect(modal().opened).toBe(true);
	});
});
