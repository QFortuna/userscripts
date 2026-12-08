# userscripts

Userscripts for [Tampermonkey](https://www.tampermonkey.net/) and similar managers.

| Script | What it does | Install |
|---|---|---|
| 🎙️ [Claude Talk and Listen](#claude-talk-and-listen) | Hands-free voice for claude.ai: replies are read aloud automatically, and you dictate with the Space key | ⬇️ [Install](https://raw.githubusercontent.com/QFortuna/userscripts/main/claude-talk-and-listen.user.js) |
| 🔁 [Claude Model Switch](#claude-model-switch) | One button cycles Haiku, Sonnet and Opus; the model selector opens the effort choice directly | ⬇️ [Install](https://raw.githubusercontent.com/QFortuna/userscripts/main/claude-model-switch.user.js) |
| 🔗 [Claude Insert Chat Link](#claude-insert-chat-link) | Alt+U puts the link of the current chat into the message box | ⬇️ [Install](https://raw.githubusercontent.com/QFortuna/userscripts/main/claude-insert-chat-link.user.js) |

---

<a id="claude-talk-and-listen"></a>
## 🎙️ Claude Talk and Listen

Talk to Claude without touching the mouse. You dictate with the Space key, the message is sent, and Claude's reply is read aloud by itself.

### ✨ Features

**🔊 Talk (read aloud)**
- Reads Claude's reply aloud automatically, but only for replies to messages you sent in this tab. Opening an old chat stays silent.
- Click any of Claude's messages to read it from the beginning. Click it again to stop.

**⚙️ Settings**

All settings are in Claude's dictation panel (the panel with the microphone and **Language**). Under **Language** there is a **Claude Talk and Listen** section. Tap a row to change its value:

| Setting | Values |
|---|---|
| Auto read | On / Off (read each reply aloud by itself) |
| Tap to read | On / Off (tap a message to read it or stop it) |
| Space dictation | On / Off (turns the Space shortcuts on or off) |
| Voice | Default, Chiara (female), Dolce (male). Chiara and Dolce work for Italian only |
| Speed | Slow, Normal, Fast |

**🎤 Listen (dictation)**

| Key | Action |
|---|---|
| Space twice, quickly | Start dictation |
| Space during dictation | Stop dictation and send the message |

- When dictation starts, any reading in progress stops, so the microphone does not record Claude's voice.
- After a dictated message is sent, the reply is read aloud as usual.

### 📦 Install

1. Install [Tampermonkey](https://www.tampermonkey.net/) in your browser.
2. Open the **[install link](https://raw.githubusercontent.com/QFortuna/userscripts/main/claude-talk-and-listen.user.js)**. Tampermonkey shows the install page.
3. Click **Install** and reload claude.ai.

On Android you can use a browser with extensions (for example Vivaldi or Kiwi) with Tampermonkey. If the link opens as plain text, save the file and use Tampermonkey → **Utilities** → **Import from file**.

### 📌 Notes

- Tested on an Android 10 e-reader (Qualcomm Snapdragon 636 processor, 3 GB of RAM) with Vivaldi and Tampermonkey. Other browsers and devices may work but are untested.
- Built to be light on slow devices such as e-readers: no frequent scanning of the page. Auto read looks for the reply only after you send a message, the settings panel is searched for only after a click or when it appears, and everything else reacts to your own key presses and clicks.
- Works on claude.ai with the interface in English or Italian.
- Dictation uses Claude's own dictate button, so it must be available in your account and browser.
- The keyboard shortcuts need a physical keyboard.
- Settings are saved in your browser.
- The script depends on claude.ai's page layout. If Claude changes its interface, parts of it may stop working until the script is updated.

---

<a id="claude-model-switch"></a>
## 🔁 Claude Model Switch

Change Claude's model with one click, without opening the menu.

### ✨ Features

- A short button sits next to claude.ai's model selector and shows the current model: **HKU** (Haiku), **SNT** (Sonnet) or **OPS** (Opus).
- Each click switches to the next model: HKU → SNT → OPS → HKU.
- If another model is active (for example Fable), the button shows **···** and a click switches to Haiku.
- The model name is hidden inside the selector, so the button takes its place.
- In the selector, **Automatic** and **Manual** are shortened to **ATM** and **MNL**.
- The effort is shortened too: **BSS** (Low), **MDO** (Medium), **LTO** (High), **MSS** (Max).
- Clicking the selector opens the effort choice directly, without the extra menu step. The model items are hidden from that menu, because the button already switches models.

### 📦 Install

1. Install [Tampermonkey](https://www.tampermonkey.net/) in your browser.
2. Open the **[install link](https://raw.githubusercontent.com/QFortuna/userscripts/main/claude-model-switch.user.js)** and click **Install**.
3. Reload claude.ai.

### 📌 Notes

- Works on claude.ai with the interface in English or Italian.
- Only the models your account offers can be selected.
- The script depends on claude.ai's page layout. If Claude changes its interface, parts of it may stop working until the script is updated.

---

<a id="claude-insert-chat-link"></a>
## 🔗 Claude Insert Chat Link

Put the link of the current chat into your message with one shortcut.

### ✨ Features

- ⌨️ **Alt+U** inserts the link of the chat you are in at the cursor in the message box, followed by a space.
- 🧭 Useful to reference this chat in your own message, for example to save it in your notes or index.
- 📋 The link goes only into the message box. The clipboard is not touched.

### 📦 Install

1. Install [Tampermonkey](https://www.tampermonkey.net/) in your browser.
2. Open the **[install link](https://raw.githubusercontent.com/QFortuna/userscripts/main/claude-insert-chat-link.user.js)** and click **Install**.
3. Reload claude.ai.

### 📌 Notes

- Needs a physical keyboard.
- Works with any keyboard layout, because it reads the U key by its position.

---

## 📝 Changes

See [CHANGELOG.md](CHANGELOG.md).

## ⚖️ License

[MIT](LICENSE)
