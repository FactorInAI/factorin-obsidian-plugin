import { mock } from 'bun:test';

/**
 * SVG bodies passed to `addIcon`, keyed by icon id.
 *
 * Deliberately self-contained rather than reusing `@repo/shared/obsidian-mock`,
 * which `AGENTS.md` names as the home for Obsidian API mocks. Two reasons: that
 * mock has none of the surface this file stubs and adding it there would mean
 * editing an upstream file for a fork-only test, and these are recording spies
 * rather than the plain stubs that file holds. `packages/factorin` also takes no
 * workspace dependency at all — see this package's README.
 */
const registeredIcons = new Map<string, string>();

/**
 * What `src/api/` passes to `requestUrl`, recorded per call. `fetchBootstrap`
 * only ever sets `headers`/`throw`/`url`; the writing endpoints in
 * `src/api/workflows.ts` add the rest.
 */
export type RequestUrlCall = {
	body?: string;
	contentType?: string;
	headers?: Record<string, string>;
	method?: string;
	throw?: boolean;
	url: string;
};

/** The slice of Obsidian's `RequestUrlResponse` the API client reads. */
export type RequestUrlReply = { json?: unknown; status: number };

/** Every `requestUrl` invocation since the last `length = 0` reset. */
export const requestUrlCalls: Array<RequestUrlCall> = [];

const DEFAULT_REPLY: RequestUrlReply = { json: {}, status: 200 };

let requestUrlReplies: Array<RequestUrlReply> = [DEFAULT_REPLY];

/**
 * Arm the next `requestUrl` call(s). Each call consumes the next reply and the
 * last one sticks, so a single argument answers every call (what every
 * single-round-trip test relies on) while a sequence drives multi-call flows
 * such as the workflow poller — `replyWith(running, running, completed)`.
 */
export function replyWith(...replies: Array<RequestUrlReply>) {
	requestUrlReplies = replies.length ? [...replies] : [DEFAULT_REPLY];
}

/** Messages shown via `new Notice(...)`, oldest first. */
export const notices: Array<string> = [];

/**
 * A DOM-less stand-in for the `HTMLElement`s the workflow UI touches — status
 * bar items, ribbon icons, and `Modal` containers. Records the Obsidian helper
 * calls (`setText`, `addClass`, `createEl`) the code under test makes; `bun
 * test` has no DOM, so this is the whole element surface.
 */
export class ElementStub {
	children: Array<ElementStub> = [];
	classes = new Set<string>();
	cls?: string;
	listeners = new Map<string, (event: unknown) => unknown>();
	removed = false;
	tag?: string;
	text = '';

	addClass(cls: string) {
		this.classes.add(cls);
	}

	addEventListener(type: string, listener: (event: unknown) => unknown) {
		this.listeners.set(type, listener);
	}

	createEl(tag: string, options?: { cls?: string; text?: string }) {
		const el = new ElementStub();
		el.tag = tag;
		el.cls = options?.cls;
		el.text = options?.text ?? '';
		this.children.push(el);
		return el;
	}

	empty() {
		this.children.length = 0;
	}

	remove() {
		this.removed = true;
	}

	removeClass(cls: string) {
		this.classes.delete(cls);
	}

	setText(text: string) {
		this.text = text;
	}
}

/**
 * Obsidian's `Modal`, reduced to its lifecycle: `open()` runs `onOpen`,
 * `close()` runs `onClose`, and the container elements are {@link ElementStub}s.
 * Subclasses (the workflow modal) override the hooks; a test drives them
 * through `open()`/`close()` exactly as Obsidian would.
 */
export class ModalStub {
	contentEl = new ElementStub();
	modalEl = new ElementStub();
	opened = false;
	title = '';
	titleEl = new ElementStub();

	constructor(readonly app: unknown) {}

	close() {
		if (!this.opened) return;
		this.opened = false;
		(this as { onClose?: () => void }).onClose?.();
	}

	open() {
		this.opened = true;
		openedModals.push(this);
		(this as { onOpen?: () => void }).onOpen?.();
	}

	setTitle(title: string) {
		this.title = title;
		return this;
	}
}

/** Every `Modal` `open()`ed since the last `length = 0` reset, oldest first. */
export const openedModals: Array<ModalStub> = [];

/**
 * Component stubs behind `SettingStub`. Each records the chained configuration
 * `src/setting.ts` applies and exposes the registered callback (`changed` /
 * `click`) so tests can drive the UI without a DOM.
 */
export class TextStub {
	changed: (value: string) => void = () => {};
	inputEl = { type: 'text' };
	placeholder = '';
	value = '';

	onChange(callback: (value: string) => void) {
		this.changed = callback;
		return this;
	}

	setPlaceholder(placeholder: string) {
		this.placeholder = placeholder;
		return this;
	}

	setValue(value: string) {
		this.value = value;
		return this;
	}
}

export class ButtonStub {
	click: () => unknown = () => {};
	cta = false;
	disabled = false;
	text = '';
	warning = false;

	onClick(callback: () => unknown) {
		this.click = callback;
		return this;
	}

	setButtonText(text: string) {
		this.text = text;
		return this;
	}

	setCta() {
		this.cta = true;
		return this;
	}

	setDisabled(disabled: boolean) {
		this.disabled = disabled;
		return this;
	}

	setWarning() {
		this.warning = true;
		return this;
	}
}

export class DropdownStub {
	changed: (value: string) => unknown = () => {};
	options: Array<[string, string]> = [];
	value = '';

	addOption(value: string, display: string) {
		this.options.push([value, display]);
		return this;
	}

	onChange(callback: (value: string) => unknown) {
		this.changed = callback;
		return this;
	}

	setValue(value: string) {
		this.value = value;
		return this;
	}
}

/**
 * Obsidian's `Setting`, reduced to a recorder: each `new Setting(el)` pushes
 * itself onto {@link renderedSettings} in creation order, so a test reads the
 * section top-to-bottom exactly as `display()` built it.
 */
export class SettingStub {
	button?: ButtonStub;
	/** Every `addButton`, in order — the workflow modal renders Run + Cancel pairs. */
	buttons: Array<ButtonStub> = [];
	cls?: string;
	desc?: string;
	dropdown?: DropdownStub;
	heading = false;
	name?: string;
	text?: TextStub;
	textArea?: TextStub;

	constructor(_el: unknown) {
		renderedSettings.push(this);
	}

	addButton(configure: (button: ButtonStub) => void) {
		this.button = new ButtonStub();
		this.buttons.push(this.button);
		configure(this.button);
		return this;
	}

	addTextArea(configure: (text: TextStub) => void) {
		this.textArea = new TextStub();
		configure(this.textArea);
		return this;
	}

	setClass(cls: string) {
		this.cls = cls;
		return this;
	}

	addDropdown(configure: (dropdown: DropdownStub) => void) {
		this.dropdown = new DropdownStub();
		configure(this.dropdown);
		return this;
	}

	addText(configure: (text: TextStub) => void) {
		this.text = new TextStub();
		configure(this.text);
		return this;
	}

	setDesc(desc: string) {
		this.desc = desc;
		return this;
	}

	setHeading() {
		this.heading = true;
		return this;
	}

	setName(name: string) {
		this.name = name;
		return this;
	}
}

/** Every `Setting` created since the last `length = 0` reset, in DOM order. */
export const renderedSettings: Array<SettingStub> = [];

void mock.module('obsidian', () => ({
	Modal: ModalStub,
	Notice: class {
		constructor(message: string) {
			notices.push(message);
		}

		hide() {
			return;
		}
	},
	Setting: SettingStub,
	addIcon: (iconId: string, svgContent: string) => {
		registeredIcons.set(iconId, svgContent);
	},
	requestUrl: async (params: RequestUrlCall): Promise<RequestUrlReply> => {
		requestUrlCalls.push(params);
		const reply = requestUrlReplies[0];
		if (requestUrlReplies.length > 1) requestUrlReplies.shift();
		return reply;
	},
}));

export default registeredIcons;
