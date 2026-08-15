import type { App } from 'obsidian';
import { Modal, Notice, Setting } from 'obsidian';
import type {
	FactorinPermissions,
	FactorinWorkflowRun,
	FactorinWorkflowStatus,
	FactorinWorkflowTrigger,
} from './api/types';
import type { FactorinWorkflowWatch } from './api/workflows';
import type { FactorinTranslations } from './i18n';
import type { FactorinSettingTranslate } from './setting';
import {
	FactorinNotRunnableError,
	FactorinPathNotFoundError,
	stopWorkflowRun,
	triggerWorkflow,
	watchWorkflowRun,
} from './api/workflows';
import { FACTORIN_ICON } from './icon';

/**
 * The user-facing AI surface (Overview document §8.1–§8.2, option 1): two
 * commands — "Factor.In: Write with AI" for documents/prompts and "Factor.In:
 * Run Task with AI" for task items — a ribbon entry point, a launch/status
 * `Modal`, and a status-bar item that keeps tracking a live run after the modal
 * closes. Everything here rides the module `ctx`; there is deliberately no
 * `registerView` sidebar (§8.2 option 2) and no Sync Engine internals — the file
 * depends only on `./api/workflows` and Obsidian, so it survives upstream churn.
 */

/**
 * The slice of the kernel context this UI needs, declared structurally with
 * leaf types only (never `Context` / `SelectFromContext` — Overview §4.1).
 * `addCommand` gets no cleanup: the kernel's is Obsidian's own, which unloads
 * commands with the plugin, and this is an internal module that lives exactly
 * that long (upstream's `Observability` leans on the same guarantee).
 */
export type FactorinWorkflowUiContext = {
	addCommand: (command: {
		checkCallback: (checking: boolean) => boolean | undefined;
		icon?: string;
		id: string;
		name: string;
	}) => unknown;
	addRibbonIcon: (
		icon: string,
		title: string,
		callback: (event: MouseEvent) => unknown,
	) => HTMLElement;
	addStatusBarItem: () => HTMLElement;
	app: App;
	registerCss: (css: string) => () => void;
	/** Kick a sync — how a completed run's output is pulled into the vault (§8.3). */
	requestSync: (trigger: string) => Promise<unknown>;
};

/**
 * What the UI reads from the module instance. All thunks: the connection is
 * mutable session state (connect, account switch, startup re-auth), and the
 * command `checkCallback`s re-evaluate it on every palette open.
 */
export type FactorinWorkflowUiHost = {
	/** `moduleSettings.accountSlug` — the mounted account, sent with every trigger. */
	accountSlug: () => string;
	/**
	 * Whether a token is stored at all. Gates the §6.3 startup window: while
	 * {@link permissions} is still `undefined` but a token exists, access is "not
	 * yet known" rather than "no access", so a reload does not flash the commands
	 * away and back while the `/me` round trip is in flight.
	 */
	connected: () => boolean;
	/** The token's grants once this session's bootstrap resolves; see `connected`. */
	permissions: () => FactorinPermissions | undefined;
	/** The raw `fi_…` token, read per launch and never retained here. */
	token: () => string | null;
	translate: FactorinSettingTranslate;
};

/** Which command launched the run — decides mode, output type, and the form. */
type FactorinLaunchKind = 'task' | 'write';

/** The run the status bar is tracking; at most one, the most recently launched. */
type ActiveRun = {
	contentPath: string;
	friendlyName: string;
	id: string;
	/** The last state read; carries `outputs` once terminal. */
	run?: FactorinWorkflowRun;
	status: FactorinWorkflowStatus;
	watch: FactorinWorkflowWatch;
};

/** The statuses nothing follows — the modal stops offering Stop past these. */
const TERMINAL_STATUSES = new Set<FactorinWorkflowStatus>(['completed', 'failed', 'stopped']);

/** Lifecycle status → its translation key, shared by the modal and status bar. */
const STATUS_KEYS = {
	completed: 'factorinWorkflowCompleted',
	failed: 'factorinWorkflowFailed',
	pending: 'factorinWorkflowPending',
	running: 'factorinWorkflowRunning',
	stopped: 'factorinWorkflowStopped',
	waiting: 'factorinWorkflowWaiting',
} satisfies Record<FactorinWorkflowStatus, keyof FactorinTranslations>;

/**
 * A vault-relative path "looks like" a task item when a `tasks` segment appears
 * anywhere in it — the Drive layout keeps task items under `tasks/` folders at
 * the account root and inside project folders alike (Overview §7). This is only
 * the *offering* heuristic: the server resolves the path authoritatively at
 * dispatch time (§8.2a) and answers 404/422 when the guess was wrong.
 */
function isTaskPath(path: string): boolean {
	return path.split('/').includes('tasks');
}

/**
 * Sizing via the `--modal-*` vars on a class on `modalEl` (precedent:
 * `.sync-engine-large-modal` upstream); phones already render modals as sheets.
 */
const WORKFLOW_CSS = `
.factorin-workflow-modal {
	--modal-width: 34rem;
	--modal-max-width: 90vw;
}
.factorin-workflow-modal .factorin-workflow-target {
	color: var(--text-muted);
	overflow-wrap: anywhere;
	margin-top: 0;
}
.factorin-workflow-modal .factorin-workflow-prompt textarea {
	width: 100%;
	min-height: 8em;
	resize: vertical;
}
.factorin-workflow-modal .factorin-workflow-status-line {
	font-weight: var(--font-semibold);
}
.factorin-workflow-modal .factorin-workflow-hint {
	color: var(--text-muted);
	font-size: var(--font-smaller);
}
.factorin-workflow-statusbar {
	cursor: pointer;
}
`;

/**
 * The whole §8 surface as one object: registered by the module's `start()`,
 * torn down by the callbacks {@link register} returns. State beyond the DOM is
 * just {@link active} — the run the status bar tracks — so closing the modal
 * loses nothing.
 */
export class FactorinWorkflowUi {
	private active?: ActiveRun;
	private modal?: WorkflowModal;
	private statusEl?: HTMLElement;

	constructor(
		private readonly ctx: FactorinWorkflowUiContext,
		private readonly host: FactorinWorkflowUiHost,
	) {}

	readonly register = (): Array<() => void> => {
		const { ctx, host } = this;
		const translate = host.translate;
		ctx.addCommand({
			checkCallback: this.check('write'),
			icon: FACTORIN_ICON,
			id: 'factorin-write-with-ai',
			name: translate('factorinWriteWithAi'),
		});
		ctx.addCommand({
			checkCallback: this.check('task'),
			icon: FACTORIN_ICON,
			id: 'factorin-run-task-with-ai',
			name: translate('factorinRunTaskWithAi'),
		});
		const ribbon = ctx.addRibbonIcon(
			FACTORIN_ICON,
			translate('factorinWorkflowRibbon'),
			this.openFromRibbon,
		);
		const statusEl = ctx.addStatusBarItem();
		statusEl.addClass('factorin-workflow-statusbar');
		statusEl.addEventListener('click', this.openFromStatusBar);
		this.statusEl = statusEl;
		this.renderStatusBar();
		return [
			ctx.registerCss(WORKFLOW_CSS),
			() => {
				ribbon.remove();
				statusEl.remove();
				this.statusEl = undefined;
				this.modal?.close();
				this.active?.watch.cancel();
				this.active = undefined;
			},
		];
	};

	/**
	 * Whether the commands exist at all: the token must carry `workflows: 'write'`
	 * (`POST /workflows` needs `workflows:write`; an access *level*, so `write`
	 * subsumes `read`). While the §6.3 startup re-auth has not resolved
	 * `permissions` yet, a stored token counts as "not yet known" and keeps the
	 * commands offered — the server still enforces the scope on launch.
	 */
	private readonly workflowsGranted = (): boolean => {
		const permissions = this.host.permissions();
		if (!permissions) return this.host.connected();
		return permissions.workflows === 'write';
	};

	/**
	 * The active file as a launch target for `kind`, or `undefined` when the
	 * command should be hidden: not a Markdown file, wrong flavor ("Run" applies
	 * only to task items, "Write" only to the rest), or no `workflows` grant.
	 */
	private readonly target = (kind: FactorinLaunchKind): string | undefined => {
		if (!this.workflowsGranted()) return undefined;
		const file = this.ctx.app.workspace.getActiveFile();
		if (!file || file.extension !== 'md') return undefined;
		if ((kind === 'task') !== isTaskPath(file.path)) return undefined;
		return file.path;
	};

	/** The Obsidian `checkCallback` contract: probe on `checking`, act otherwise. */
	private readonly check =
		(kind: FactorinLaunchKind) =>
		(checking: boolean): boolean | undefined => {
			const path = this.target(kind);
			if (path === undefined) return false;
			if (!checking) this.open(kind, path);
			return true;
		};

	/**
	 * The ribbon is the discoverable entry to the same actions: a tracked run
	 * reopens its status, otherwise the active file decides which form opens.
	 */
	private readonly openFromRibbon = () => {
		if (this.active) {
			this.openModal();
			return;
		}
		const write = this.target('write');
		const task = write === undefined ? this.target('task') : undefined;
		if (write !== undefined) this.open('write', write);
		else if (task !== undefined) this.open('task', task);
		else new Notice(this.host.translate('factorinWorkflowNoTarget'));
	};

	private readonly openFromStatusBar = () => {
		if (this.active) this.openModal();
	};

	private readonly open = (kind: FactorinLaunchKind, path: string) => {
		this.modal?.close();
		this.modal = new WorkflowModal(this, kind, path);
		this.modal.open();
	};

	/** Reopen the modal on whatever run is tracked — no form, straight to status. */
	private readonly openModal = () => {
		const active = this.active;
		if (!active) return;
		this.modal?.close();
		this.modal = new WorkflowModal(this, isTaskPath(active.contentPath) ? 'task' : 'write');
		this.modal.open();
	};

	/** The modal's view of the tracked run; `undefined` before a launch. */
	readonly activeRun = (): ActiveRun | undefined => this.active;

	readonly app = (): App => this.ctx.app;

	readonly translate = (): FactorinSettingTranslate => this.host.translate;

	/**
	 * `POST /workflows` and start watching (Overview §8.3–§8.4). "Write with AI"
	 * runs `inline` for a new `ContentVersion` of the item, the prompt riding
	 * along as the `prompt_text` input; "Run Task with AI" dispatches the task
	 * itself (`mode: 'task'`) for a `Snapshot`. Resolution failures get their own
	 * user-facing messages — the 404/422 contract of §8.2a — and everything is
	 * surfaced as a Notice so a failed launch never strands a silent modal.
	 */
	readonly launch = async (
		kind: FactorinLaunchKind,
		path: string,
		promptText: string,
	): Promise<boolean> => {
		const translate = this.host.translate;
		const token = this.host.token();
		if (!token) {
			new Notice(translate('factorinTokenMissing'));
			return false;
		}
		const accountSlug = this.host.accountSlug();
		const trigger: FactorinWorkflowTrigger =
			kind === 'task'
				? { accountSlug, contentPath: path, mode: 'task', outputType: 'Snapshot' }
				: {
						accountSlug,
						contentPath: path,
						/*
						 * The trigger wire shape has no top-level prompt field, so the
						 * Phase I prompt rides in `inputs` under `prompt_text` (the task's
						 * name for it) — prompt variable values are exactly what `inputs`
						 * carries (Overview §8.3).
						 */
						inputs: { prompt_text: promptText },
						mode: 'inline',
						outputType: 'ContentVersion',
					};
		try {
			const started = await triggerWorkflow(token, trigger);
			this.active?.watch.cancel();
			const watch = watchWorkflowRun(token, started.id, this.onUpdate);
			this.active = {
				contentPath: path,
				friendlyName: started.friendlyName,
				id: started.id,
				status: started.status,
				watch,
			};
			/*
			 * The watch's own failure (revoked token mid-run, a throwing callback)
			 * would otherwise be an unhandled rejection; the run keeps going
			 * server-side either way, so report and stop tracking.
			 */
			watch.done.catch((error: unknown) => {
				new Notice(
					translate('factorinWorkflowLaunchFailed', {
						message: error instanceof Error ? error.message : String(error),
					}),
				);
			});
			this.renderStatusBar();
			this.modal?.render();
			return true;
		} catch (error) {
			if (error instanceof FactorinPathNotFoundError)
				new Notice(translate('factorinWorkflowPathNotFound'));
			else if (error instanceof FactorinNotRunnableError)
				new Notice(translate('factorinWorkflowNotRunnable'));
			else
				new Notice(
					translate('factorinWorkflowLaunchFailed', {
						message: error instanceof Error ? error.message : String(error),
					}),
				);
			return false;
		}
	};

	/**
	 * Stop the tracked run — `PATCH /workflows/:id/stop`. The response is the
	 * updated run, so the UI reflects `stopped` immediately instead of waiting a
	 * poll interval; the watch then observes the terminal state and settles.
	 */
	readonly stop = async (): Promise<void> => {
		const active = this.active;
		const token = this.host.token();
		if (!active || !token) return;
		try {
			this.onUpdate(await stopWorkflowRun(token, active.id));
		} catch (error) {
			new Notice(
				this.host.translate('factorinWorkflowStopFailed', {
					message: error instanceof Error ? error.message : String(error),
				}),
			);
		}
	};

	/**
	 * Every state the poller reads lands here. On completion the vault is nudged
	 * to sync (`ctx.requestSync`) — outputs land in the VFS and arrive as synced
	 * files (§8.3); nothing is fetched over HTTP and nothing is written locally,
	 * which is also what keeps pull-only vaults working. A Notice announces the
	 * terminal state so a closed modal still reports the outcome.
	 */
	private readonly onUpdate = (run: FactorinWorkflowRun): void => {
		const active = this.active;
		if (!active || active.id !== run.id) return;
		const wasTerminal = TERMINAL_STATUSES.has(active.status);
		active.run = run;
		active.status = run.status;
		this.renderStatusBar();
		this.modal?.render();
		if (wasTerminal || !TERMINAL_STATUSES.has(run.status)) return;
		const translate = this.host.translate;
		if (run.status === 'completed') {
			void this.ctx.requestSync('factorin-workflow');
			new Notice(translate('factorinWorkflowCompletedNotice', { name: run.friendlyName }));
		} else if (run.status === 'failed')
			new Notice(translate('factorinWorkflowFailedNotice', { name: run.friendlyName }));
		else new Notice(translate('factorinWorkflowStoppedNotice', { name: run.friendlyName }));
	};

	/**
	 * Open a produced file, which exists locally only after the follow-up sync.
	 * `getFileByPath` (never `openLinkText`, which would *create* a missing file —
	 * fatal in a pull-only vault); absent means the sync has not delivered it yet,
	 * so say so and nudge another one.
	 */
	readonly openOutput = (path: string): void => {
		const file = this.ctx.app.vault.getFileByPath(path);
		if (file) {
			void this.ctx.app.workspace.getLeaf(false).openFile(file);
			this.modal?.close();
			return;
		}
		new Notice(this.host.translate('factorinWorkflowOutputMissing'));
		void this.ctx.requestSync('factorin-workflow');
	};

	/**
	 * The modal told us it closed. A terminal run is done being tracked — clear
	 * it so the status bar empties; a live one keeps its slot, which is the whole
	 * point of the status bar.
	 */
	readonly modalClosed = (modal: WorkflowModal): void => {
		if (this.modal === modal) this.modal = undefined;
		if (this.active && TERMINAL_STATUSES.has(this.active.status)) {
			this.active.watch.cancel();
			this.active = undefined;
			this.renderStatusBar();
		}
	};

	private readonly renderStatusBar = (): void => {
		const statusEl = this.statusEl;
		if (!statusEl) return;
		const active = this.active;
		if (!active) {
			statusEl.setText('');
			return;
		}
		statusEl.setText(
			this.host.translate('factorinWorkflowStatusBar', {
				name: active.friendlyName,
				status: this.host.translate(STATUS_KEYS[active.status]),
			}),
		);
	};
}

/**
 * The launch/status modal. One instance walks the whole flow: the launch form
 * (a prompt textarea for "Write with AI" — Phase I's floor — or a confirm line
 * for "Run Task with AI"), then live status with Stop while the run is in
 * flight, then the terminal state with the produced files by `content_path`.
 * All state lives on {@link FactorinWorkflowUi}; the modal is DOM glue that
 * re-renders whenever the poller reports.
 */
class WorkflowModal extends Modal {
	private launching = false;
	private promptText = '';

	constructor(
		private readonly ui: FactorinWorkflowUi,
		private readonly kind: FactorinLaunchKind,
		/** Set for a fresh launch; absent when reopened onto a tracked run. */
		private readonly path?: string,
	) {
		super(ui.app());
	}

	override onOpen(): void {
		this.modalEl.addClass('factorin-workflow-modal');
		this.render();
	}

	override onClose(): void {
		this.contentEl.empty();
		this.ui.modalClosed(this);
	}

	readonly render = (): void => {
		const active = this.ui.activeRun();
		if (active && this.path === undefined) this.renderStatus();
		else if (active && active.contentPath === this.path) this.renderStatus();
		else this.renderForm();
	};

	private renderForm(): void {
		const translate = this.ui.translate();
		const { contentEl, kind, path } = this;
		contentEl.empty();
		this.setTitle(
			translate(kind === 'task' ? 'factorinRunTaskWithAi' : 'factorinWriteWithAi'),
		);
		contentEl.createEl('p', { cls: 'factorin-workflow-target', text: path });
		if (kind === 'write')
			new Setting(contentEl)
				.setName(translate('factorinWorkflowPrompt'))
				.setClass('factorin-workflow-prompt')
				.addTextArea((text) => {
					text.setPlaceholder(translate('factorinWorkflowPromptPlaceholder'));
					text.setValue(this.promptText);
					text.onChange((value) => (this.promptText = value));
				});
		else contentEl.createEl('p', { text: translate('factorinWorkflowRunTaskConfirm') });
		new Setting(contentEl)
			.addButton((button) =>
				button
					.setButtonText(translate('factorinWorkflowRun'))
					.setCta()
					.onClick(() => void this.submit()),
			)
			.addButton((button) =>
				button
					.setButtonText(translate('factorinWorkflowCancel'))
					.onClick(() => this.close()),
			);
	}

	private async submit(): Promise<void> {
		const { kind, path } = this;
		if (this.launching || path === undefined) return;
		const translate = this.ui.translate();
		// Phase I's floor: "Write with AI" never launches without a prompt.
		if (kind === 'write' && !this.promptText.trim()) {
			new Notice(translate('factorinWorkflowPromptRequired'));
			return;
		}
		this.launching = true;
		try {
			await this.ui.launch(kind, path, this.promptText.trim());
		} finally {
			this.launching = false;
		}
		this.render();
	}

	private renderStatus(): void {
		const translate = this.ui.translate();
		const active = this.ui.activeRun();
		const { contentEl } = this;
		if (!active) return;
		contentEl.empty();
		this.setTitle(active.friendlyName);
		contentEl.createEl('p', { cls: 'factorin-workflow-target', text: active.contentPath });
		contentEl.createEl('p', {
			cls: 'factorin-workflow-status-line',
			text: translate(STATUS_KEYS[active.status]),
		});
		if (!TERMINAL_STATUSES.has(active.status)) {
			contentEl.createEl('p', {
				cls: 'factorin-workflow-hint',
				text: translate('factorinWorkflowRunningHint'),
			});
			new Setting(contentEl)
				.addButton((button) =>
					button
						.setButtonText(translate('factorinWorkflowStop'))
						.setWarning()
						.onClick(() => void this.ui.stop()),
				)
				.addButton((button) =>
					button
						.setButtonText(translate('factorinWorkflowClose'))
						.onClick(() => this.close()),
				);
			return;
		}
		const outputs = active.run?.outputs ?? [];
		if (active.status === 'completed' && outputs.length) {
			contentEl.createEl('p', {
				cls: 'factorin-workflow-hint',
				text: translate('factorinWorkflowOutputPending'),
			});
			for (const output of outputs)
				new Setting(contentEl).setName(output.contentPath).addButton((button) =>
					button
						.setButtonText(translate('factorinWorkflowOpen'))
						.setCta()
						.onClick(() => this.ui.openOutput(output.contentPath)),
				);
		}
		new Setting(contentEl).addButton((button) =>
			button.setButtonText(translate('factorinWorkflowClose')).onClick(() => this.close()),
		);
	}
}
