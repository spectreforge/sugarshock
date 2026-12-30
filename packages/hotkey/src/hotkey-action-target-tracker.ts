// Link lookup, implicit link & hint assignment

import type { HotkeySettings, ImplicitActionIds } from "./hotkey-settings";
import { noHotkeyPassage, noImplicitHotkeyPassage } from "./hotkey-passthrough";
import { formatAriaKeyshortcut } from "./hotkey-shortcut";
import { splitCssWordList } from "./hotkey-utils";

/**
 * Actions are attached to HTML elements via the `data-hotkey-action` attribute.
 *
 * The attribute may be located on the action target itself or an ancestor. Use
 * {@link targetOf} to retrieve the corresponding action target.
 */
const ACTION_SELECTOR = "[data-hotkey-action]";

type ActionTarget = HTMLAnchorElement | HTMLButtonElement;
type ActionTargets = Set<ActionTarget>;

/**
 * Watches over the DOM, i.e maintains element attributes (including hints) and
 * handles target lookup for dispatching link-click actions.
 */
export class ActionTargetTracker {
	readonly #settings: HotkeySettings;

	/**
	 * Dispatches re-indexing operations if changes to targets, their disabled
	 * state or action attributes are detected on the watched element (see
	 * constructor).
	 *
	 * @see {@link refreshTargetAttributes}
	 */
	readonly #targetObserver = new MutationObserver((records) => {
		if (
			records.some((record) =>
				record.type === "attributes"
					? record.attributeName === "data-hotkey-action" ||
						record.attributeName === "disabled" ||
						record.target.nodeName === "A" ||
						record.target.nodeName === "BUTTON"
					: hasTargetNode(record.addedNodes) ||
						hasTargetNode(record.removedNodes),
			)
		) {
			this.refreshTargetAttributes();
		}
	});

	/**
	 * To avoid spamming the console with overflow warnings, we keep track of
	 * those we've warned about.
	 */
	readonly #reportedOverflows = new Set<string>();

	/**
	 * Elements we've touched so far. We keep track of them to avoid cleansing
	 * attributes manually placed by the author.
	 */
	#annotatedTargets = new Set<ActionTarget>();

	#currentPassage: { name: string; content: HTMLElement } | null = null;

	constructor(settings: HotkeySettings) {
		this.#settings = settings;

		// Observe the whole page instead of individual passage elements to also
		// catch changes to the UIBar which might get re-rendered with e.g.
		// `UIBar.update` either in response to user actions or as an
		// asynchronous/timed action.
		this.#targetObserver.observe(document.body, {
			subtree: true,
			childList: true,
			attributeFilter: ["data-hotkey-action", "disabled", "aria-disabled"],
		});

		// N.B. :passagerender is only triggered on jQuery :/
		jQuery(document).on(":passagerender", this.#trackPassage);

		// in case `initialize()` is called first outside of the SC script bundle
		const passageEl = document.querySelector<HTMLElement>(
			"#passages > .passage:not(.passage-out)",
		);
		if (passageEl != null) {
			this.#currentPassage = {
				name: passageEl.dataset["passage"] ?? "<unknown>",
				content: passageEl,
			};
		}
	}
	dispose(): void {
		jQuery(document).off(":passagerender", this.#trackPassage);
		this.#targetObserver.disconnect();
		this.#targetObserver.takeRecords();
		this.#currentPassage &&
			assignImplicitActions(this.#currentPassage.content, null);
		for (const annotatedTarget of this.#annotatedTargets) {
			updateAnnotation(this.#settings, annotatedTarget, []);
		}
		this.#annotatedTargets.clear();
	}

	readonly #trackPassage = (ev: JQuery.PassageRenderingEvent) => {
		this.#currentPassage = {
			name: ev.detail.passage.name,
			content: ev.detail.content,
		};
		// Annotates the passage before it's attached, so that its targets never
		// show up without hints
		this.refreshTargetAttributes();
	};

	/**
	 * Re-annotates the action targets of the current passage and the explicit
	 * action targets outside of it, e.g. after the hints or bindings changed.
	 */
	refreshTargetAttributes(): void {
		const hotkeysEnabled = !noHotkeyPassage();

		if (this.#currentPassage != null) {
			const { name: passage, content } = this.#currentPassage;
			const { numOverflowed } = assignImplicitActions(
				content,
				hotkeysEnabled && !noImplicitHotkeyPassage()
					? this.#settings.implicitIds
					: null,
			);
			if (numOverflowed! > 0 && !this.#reportedOverflows.has(passage)) {
				this.#reportedOverflows.add(passage);
				console.warn(
					`Passage "${passage}" has ${numOverflowed} more eligible links than implicit actions. ` +
						`Exclude links with the data-hotkey-noimplicit attribute or disable implicit actions with the nohotkey-implicit passage tag.`,
				);
			}
		}

		this.#annotatedTargets = updateAnnotations(
			this.#settings,
			this.#annotatedTargets,
			this.#currentPassage?.content,
			hotkeysEnabled,
		);
		// Prevent infinite recursive updates. Calling `assignImplicitActions`
		// triggers the mutation observer which in turn calls this method.
		this.#targetObserver.takeRecords();
	}

	findTarget(actionId: string): ActionTarget | undefined {
		const candidates = document.querySelectorAll<HTMLElement>(
			`[data-hotkey-action~="${CSS.escape(actionId)}"]`,
		);

		// take the first candidate whose target is reachable, visible, interactive
		// (not `inert`) and not disabled.
		// N.B. hints get assigned regardless of visibility and `inert` as they're
		// hard to efficiently track.
		for (const el of candidates) {
			if (usableActionIds(this.#settings, el).includes(actionId)) {
				const target = targetOf(el);
				if (
					target !== undefined &&
					isReachable(this.#currentPassage?.content, target) &&
					target.checkVisibility({ visibilityProperty: true }) &&
					target.closest("[inert]") == null &&
					!isDisabled(target)
				) {
					return target;
				}
			}
		}
		return undefined;
	}
}

type ImplicitActionReport = {
	/**
	 * `> 0` => more eligible links have been detected than numbered actions
	 */
	numOverflowed?: number;
};

/**
 * Assigns the implicit actions to the eligible links in the given passage. A
 * link is eligible if and only if it...
 * - ...isn't borked
 * - ...and its ancestors don't have an explicit action attribute
 * - ...and its ancestors aren't explicitly excluded via
 *   `data-hotkey-noimplicit`
 *
 * If you want to remove all implicit link annotations from the passage you may
 * pass `null` for the `implicitIds` parameter.
 *
 * The links are numbered in document order and renumbered whenever this
 * function gets called again, i.e. an inserted link shifts the numbers after
 * it.  We always assign implicit actions to hidden and disabled links due to
 * inspecting the passage DOM before it gets attached to the document and
 * missing a performant API to track changes in this area (namely CSS changes).
 */
function assignImplicitActions(
	passage: HTMLElement,
	implicitIds: ImplicitActionIds | null,
): ImplicitActionReport {
	for (const el of passage.querySelectorAll<HTMLAnchorElement>(
		"a[data-hotkey-implicit]",
	)) {
		delete el.dataset["hotkeyImplicit"];
		delete el.dataset["hotkeyAction"];
	}

	if (implicitIds == null) {
		return {};
	}
	const { single, numbered } = implicitIds;
	const eligibleLinks = passage.querySelectorAll<HTMLAnchorElement>(
		// eligible links are those <a> elements that
		// - aren't borked
		// - don't have an explicit action (on themselves or an ancestor)
		// - aren't explicitly excluded (themselves or via an ancestor)
		"a:not(.link-broken, [data-hotkey-action], [data-hotkey-noimplicit], :is([data-hotkey-action], [data-hotkey-noimplicit]) a)",
	);
	if (eligibleLinks.length === 1) {
		eligibleLinks[0].dataset["hotkeyImplicit"] = "";
		// `single` goes first to hide the hint on pages with a single eligible link
		eligibleLinks[0].dataset["hotkeyAction"] = `${single} ${numbered[0]}`;
		return {};
	}
	const count = Math.min(eligibleLinks.length, numbered.length);
	for (let i = 0; i < count; i++) {
		eligibleLinks[i].dataset["hotkeyImplicit"] = "";
		eligibleLinks[i].dataset["hotkeyAction"] = numbered[i];
	}

	return { numOverflowed: eligibleLinks.length - numbered.length };
}

function updateAnnotations(
	settings: HotkeySettings,
	previouslyAnnotated: ActionTargets,
	passageEl: HTMLElement | undefined,
	enabled: boolean,
): ActionTargets {
	const actionElements = new Set(
		document.querySelectorAll<HTMLElement>(ACTION_SELECTOR),
	);
	// During `:passagerender` the passage isn't attached yet
	if (passageEl && !passageEl.isConnected) {
		for (const el of passageEl.querySelectorAll<HTMLElement>(ACTION_SELECTOR)) {
			actionElements.add(el);
		}
	}

	const annotatedTargets = new Set<ActionTarget>();
	for (const el of actionElements) {
		const target = targetOf(el);
		if (target === undefined || !isReachable(passageEl, target)) {
			continue;
		}
		updateAnnotation(
			settings,
			target,
			// The keys of a disabled target do nothing, see `findTarget`
			enabled && !isDisabled(target) ? usableActionIds(settings, el) : [],
		);
		annotatedTargets.add(target);
	}
	// E.g. an action target which is no longer the first one in its `<<hotlink>>`
	// container or a previously implicit link (see `assignImplicitActions`). The
	// targets of an outgoing passage keep their hints until they're gone to
	// prevent visual jittering
	for (const target of previouslyAnnotated) {
		if (!annotatedTargets.has(target) && isReachable(passageEl, target)) {
			updateAnnotation(settings, target, []);
		}
	}

	return annotatedTargets;
}

/**
 * Retrieves the anchor or button element corresponding to the given element's
 * `data-hotkey-action` attribute (see {@link ACTION_SELECTOR}).
 *
 * It might be the element itself or one of its descendants.
 */
function targetOf(el: Element): ActionTarget | undefined {
	return el instanceof HTMLAnchorElement || el instanceof HTMLButtonElement
		? el
		: Array.prototype.find.call(
				el.querySelectorAll<Element>("a, button"),
				// weed out targets wrapped in an action container
				// or having an action attribute themselves
				(candidate) => candidate.closest(ACTION_SELECTOR) === el,
			);
}

/**
 * Updates aria-keyshortcuts and hotkey-hint attributes on an action target.
 */
function updateAnnotation(
	settings: HotkeySettings,
	target: HTMLElement,
	actionIds: string[],
) {
	const ariaShortcuts = actionIds
		.flatMap((id) => settings.shortcutsForActionId(id))
		.map(formatAriaKeyshortcut)
		.filter((ariaShortcut) => ariaShortcut != null);

	target.ariaKeyShortcuts = ariaShortcuts.join(" ") || null;

	const hint =
		actionIds.length > 0 ? settings.hintForActionId(actionIds[0]) : null;
	// Unlike HiEv's Keyboard Links plugin we don't inject elements into the
	// target element due to the fact that some interactive macros (e.g.
	// <<linkappend>>) copy the anchor element's content into other containers and
	// we don't have a sane/robust way of tracking down those copies to remove the
	// hints later on. Therefore we set the `data-hotkey-hint` attribute to the
	// hint value and render it via CSS pseudo-elements. We leave it to the
	// stylesheet to ensure that hints only get rendered on anchor and button
	// elements as we don't track down stray hint attributes.
	if (hint != null) {
		target.dataset["hotkeyHint"] = hint;
	} else {
		delete target.dataset["hotkeyHint"];
	}
}

/**
 * Determines which actions are valid for the first action target in the given
 * HTML element (which might be the target itself). The rules basically boil
 * down to the mentioned action must be of type `link-click` and implicit
 * actions are only valid on implicit links, i.e. elements which have been
 * marked with `data-hotkey-implicit` to weed out attempts at explicitly
 * assigning them.
 */
function usableActionIds(
	{ actions, implicitIds }: HotkeySettings,
	{ dataset }: HTMLElement,
): string[] {
	const isImplicitLink = "hotkeyImplicit" in dataset;
	return splitCssWordList(dataset["hotkeyAction"]).filter(
		(id) =>
			actions[id]?.type === "link-click" &&
			(isImplicitLink || !implicitIds?.includes(id)),
	);
}

/**
 * Determines whether any node in the nodelist includes an anchor or button
 * element in its tree.
 */
function hasTargetNode(nodeList: NodeList) {
	return Array.prototype.some.call(nodeList, (node) => {
		return (
			node.nodeName === "A" ||
			node.nodeName === "BUTTON" ||
			(node instanceof Element && node.querySelector("a, button") != null)
		);
	});
}

/**
 * Mirrors and extends SC's `ariaClick()` definition of a disabled element.
 */
function isDisabled(target: Element) {
	return target.ariaDisabled === "true" || target.matches(":disabled");
}

/**
 * Determines whether the given element is part of the "active" element tree,
 * i.e. not in a passage transitioning out.
 *
 * @param currentPassage the currently active passage container element.
 */
function isReachable(currentPassage: HTMLElement | undefined, el: Element) {
	return currentPassage?.contains(el) || el.closest("#passages") == null;
}
