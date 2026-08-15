/**
 * Factor.In translation resources.
 *
 * These are registered at runtime from the module's constructor via
 * `ctx.registerI18n(...)` — upstream's own locale files (`packages/plugin/src/en.ts`
 * and friends) are never modified, so the rebrand adds no merge surface there.
 *
 * Keys land in one flat, kernel-wide i18n object shared with every other module,
 * so keep them prefixed with `factorin`. `{{name}}`-style placeholders are the
 * kernel translator's interpolation syntax (`I18n.interpolate`).
 */
export type FactorinTranslations = {
	factorin: string;
	factorinDescription: string;
	factorinAccountChoice: string;
	factorinAccountChoiceDescription: string;
	factorinApiToken: string;
	factorinApiTokenDescription: string;
	factorinApiTokenPlaceholder: string;
	factorinConnect: string;
	factorinConnecting: string;
	factorinConnected: string;
	factorinConnectedWithAccess: string;
	factorinConnectFailed: string;
	factorinDisconnect: string;
	factorinDisconnectDescription: string;
	factorinDisconnected: string;
	factorinDriveRead: string;
	factorinDriveWrite: string;
	factorinNotConnected: string;
	factorinPullOnly: string;
	factorinRunTaskWithAi: string;
	factorinStatus: string;
	factorinSyncNow: string;
	factorinSyncNowDescription: string;
	factorinTokenMissing: string;
	factorinTokenRejected: string;
	factorinWorkflowCancel: string;
	factorinWorkflowClose: string;
	factorinWorkflowCompleted: string;
	factorinWorkflowCompletedNotice: string;
	factorinWorkflowFailed: string;
	factorinWorkflowFailedNotice: string;
	factorinWorkflowLaunchFailed: string;
	factorinWorkflowNoTarget: string;
	factorinWorkflowNotRunnable: string;
	factorinWorkflowOpen: string;
	factorinWorkflowOutputMissing: string;
	factorinWorkflowOutputPending: string;
	factorinWorkflowPathNotFound: string;
	factorinWorkflowPending: string;
	factorinWorkflowPrompt: string;
	factorinWorkflowPromptPlaceholder: string;
	factorinWorkflowPromptRequired: string;
	factorinWorkflowRibbon: string;
	factorinWorkflowRun: string;
	factorinWorkflowRunning: string;
	factorinWorkflowRunningHint: string;
	factorinWorkflowRunTaskConfirm: string;
	factorinWorkflowStatusBar: string;
	factorinWorkflowStop: string;
	factorinWorkflowStopFailed: string;
	factorinWorkflowStopped: string;
	factorinWorkflowStoppedNotice: string;
	factorinWorkflowWaiting: string;
	factorinWriteWithAi: string;
};

export const en: FactorinTranslations = {
	factorin: 'Factor.In',
	factorinAccountChoice: 'Account',
	factorinAccountChoiceDescription:
		'This token can reach several accounts. Choose which one to sync with.',
	factorinApiToken: 'API token',
	factorinApiTokenDescription:
		'Paste a Factor.In API token with Drive access (fi_…). It is kept in Obsidian’s secret storage, never in the settings file.',
	factorinApiTokenPlaceholder: 'fi_…',
	factorinConnect: 'Connect',
	factorinConnectFailed: 'Could not connect to Factor.In: {{message}}',
	factorinConnected: 'Connected as {{name}} · {{slug}}',
	factorinConnectedWithAccess: 'Connected as {{name}} · {{slug}} ({{access}} access)',
	factorinConnecting: 'Connecting…',
	factorinDescription: 'Sync this vault with your Factor.In workspace.',
	factorinDisconnect: 'Disconnect',
	factorinDisconnectDescription:
		'Forget this token and stop syncing. Files already in your vault stay.',
	factorinDisconnected: 'Disconnected from Factor.In.',
	factorinDriveRead: 'read',
	factorinDriveWrite: 'write',
	factorinNotConnected: 'Not connected',
	factorinPullOnly: 'Factor.In (pull only)',
	factorinRunTaskWithAi: 'Factor.In: Run Task with AI',
	factorinStatus: 'Status',
	factorinSyncNow: 'Sync now',
	factorinSyncNowDescription: 'Sync this vault with Factor.In immediately.',
	factorinTokenMissing: 'Paste your Factor.In API token first.',
	factorinTokenRejected:
		'Factor.In no longer accepts the saved token. Open the Factor.In settings to reconnect.',
	factorinWorkflowCancel: 'Cancel',
	factorinWorkflowClose: 'Close',
	factorinWorkflowCompleted: 'Completed',
	factorinWorkflowCompletedNotice:
		'Factor.In run "{{name}}" completed — syncing the result into your vault.',
	factorinWorkflowFailed: 'Failed',
	factorinWorkflowFailedNotice: 'Factor.In run "{{name}}" failed.',
	factorinWorkflowLaunchFailed: 'Factor.In could not run this: {{message}}',
	factorinWorkflowNoTarget: 'Open a Factor.In document, prompt, or task first.',
	factorinWorkflowNotRunnable:
		'This path is a workspace file, not a content item, so AI cannot run on it.',
	factorinWorkflowOpen: 'Open',
	factorinWorkflowOutputMissing:
		'The result has not synced into this vault yet — try again in a moment.',
	factorinWorkflowOutputPending: 'The result lands in your vault with the next sync.',
	factorinWorkflowPathNotFound:
		'This file isn’t a Factor.In content item, so AI cannot run on it.',
	factorinWorkflowPending: 'Queued',
	factorinWorkflowPrompt: 'Prompt',
	factorinWorkflowPromptPlaceholder: 'What should Factor.In write?',
	factorinWorkflowPromptRequired: 'Enter a prompt first.',
	factorinWorkflowRibbon: 'Factor.In: write or run with AI',
	factorinWorkflowRun: 'Run',
	factorinWorkflowRunning: 'Running',
	factorinWorkflowRunningHint:
		'You can close this window — the status bar keeps tracking the run.',
	factorinWorkflowRunTaskConfirm:
		'Run this task with AI on Factor.In? The result syncs back into this vault as a snapshot.',
	factorinWorkflowStatusBar: 'Factor.In · {{name}} · {{status}}',
	factorinWorkflowStop: 'Stop',
	factorinWorkflowStopFailed: 'Could not stop the Factor.In run: {{message}}',
	factorinWorkflowStopped: 'Stopped',
	factorinWorkflowStoppedNotice: 'Factor.In run "{{name}}" stopped.',
	factorinWorkflowWaiting: 'Waiting',
	factorinWriteWithAi: 'Factor.In: Write with AI',
};

export const zh: FactorinTranslations = {
	factorin: 'Factor.In',
	factorinAccountChoice: '账户',
	factorinAccountChoiceDescription: '该令牌可访问多个账户。请选择要同步的账户。',
	factorinApiToken: 'API 令牌',
	factorinApiTokenDescription:
		'粘贴具有 Drive 权限的 Factor.In API 令牌（fi_…）。令牌保存在 Obsidian 的密钥存储中，不会写入设置文件。',
	factorinApiTokenPlaceholder: 'fi_…',
	factorinConnect: '连接',
	factorinConnectFailed: '无法连接 Factor.In：{{message}}',
	factorinConnected: '已连接为 {{name}} · {{slug}}',
	factorinConnectedWithAccess: '已连接为 {{name}} · {{slug}}（{{access}}权限）',
	factorinConnecting: '连接中…',
	factorinDescription: '将此 vault 与您的 Factor.In 工作区同步。',
	factorinDisconnect: '断开连接',
	factorinDisconnectDescription: '忘记此令牌并停止同步。vault 中已有的文件将保留。',
	factorinDisconnected: '已断开与 Factor.In 的连接。',
	factorinDriveRead: '只读',
	factorinDriveWrite: '读写',
	factorinNotConnected: '未连接',
	factorinPullOnly: 'Factor.In（仅拉取）',
	factorinRunTaskWithAi: 'Factor.In：用 AI 运行任务',
	factorinStatus: '状态',
	factorinSyncNow: '立即同步',
	factorinSyncNowDescription: '立即将此 vault 与 Factor.In 同步。',
	factorinTokenMissing: '请先粘贴您的 Factor.In API 令牌。',
	factorinTokenRejected: 'Factor.In 已不再接受保存的令牌。请打开 Factor.In 设置重新连接。',
	factorinWorkflowCancel: '取消',
	factorinWorkflowClose: '关闭',
	factorinWorkflowCompleted: '已完成',
	factorinWorkflowCompletedNotice: 'Factor.In 运行“{{name}}”已完成——正在将结果同步到 vault。',
	factorinWorkflowFailed: '失败',
	factorinWorkflowFailedNotice: 'Factor.In 运行“{{name}}”失败。',
	factorinWorkflowLaunchFailed: 'Factor.In 无法运行：{{message}}',
	factorinWorkflowNoTarget: '请先打开一个 Factor.In 文档、提示词或任务。',
	factorinWorkflowNotRunnable: '该路径是工作区文件，不是内容条目，AI 无法运行。',
	factorinWorkflowOpen: '打开',
	factorinWorkflowOutputMissing: '结果尚未同步到此 vault——请稍后再试。',
	factorinWorkflowOutputPending: '结果将随下一次同步进入您的 vault。',
	factorinWorkflowPathNotFound: '该文件不是 Factor.In 内容条目，AI 无法运行。',
	factorinWorkflowPending: '排队中',
	factorinWorkflowPrompt: '提示词',
	factorinWorkflowPromptPlaceholder: '想让 Factor.In 写什么？',
	factorinWorkflowPromptRequired: '请先输入提示词。',
	factorinWorkflowRibbon: 'Factor.In：用 AI 撰写或运行',
	factorinWorkflowRun: '运行',
	factorinWorkflowRunning: '运行中',
	factorinWorkflowRunningHint: '可以关闭此窗口——状态栏会继续跟踪运行。',
	factorinWorkflowRunTaskConfirm: '在 Factor.In 上用 AI 运行此任务？结果将作为快照同步回此 vault。',
	factorinWorkflowStatusBar: 'Factor.In · {{name}} · {{status}}',
	factorinWorkflowStop: '停止',
	factorinWorkflowStopFailed: '无法停止 Factor.In 运行：{{message}}',
	factorinWorkflowStopped: '已停止',
	factorinWorkflowStoppedNotice: 'Factor.In 运行“{{name}}”已停止。',
	factorinWorkflowWaiting: '等待中',
	factorinWriteWithAi: 'Factor.In：用 AI 撰写',
};
