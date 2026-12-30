/// <reference types="@spectreforge/sugarcube-hotkey" />
try {
	Hotkey.initialize({
		actions: {
			"demo-button": { type: "link-click", name: "Press Demo Button" },
		},
		keymap: { KeyB: "demo-button" },
		hints: { "demo-button": Hotkey.AUTO_HINT },
	});
} catch (e) {
	console.error("Failed to initialize hotkey module:", e);
}
