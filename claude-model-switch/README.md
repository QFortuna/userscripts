# Claude Model Switch

Change Claude's model with one click, without opening the menu.

## Features

- A short button sits next to claude.ai's model selector and shows the current model: **HKU** (Haiku), **SNT** (Sonnet) or **OPS** (Opus).
- Each click switches to the next model: HKU → SNT → OPS → HKU.
- If another model is active (for example Fable), the button shows **···** and a click switches to Haiku.
- The model name is hidden inside the selector, so the button takes its place.
- Clicking the selector opens the effort choice directly, without the extra menu step. The model items are hidden from that menu, because the button already switches models.

## Install

1. Install [Tampermonkey](https://www.tampermonkey.net/) in your browser.
2. Open the **[install link](https://raw.githubusercontent.com/QFortuna/userscripts/main/claude-model-switch/claude-model-switch.user.js)** and click **Install**.
3. Reload claude.ai.

## Notes

- Works on claude.ai with the interface in English or Italian.
- Only the models your account offers can be selected.
- The script depends on claude.ai's page layout. If Claude changes its interface, parts of it may stop working until the script is updated.

## Changes

See [CHANGELOG.md](CHANGELOG.md).

## License

[MIT](../LICENSE)
