# userscripts

Userscripts for [Tampermonkey](https://www.tampermonkey.net/) and similar managers.

| Script | What it does | Install |
|---|---|---|
| [Claude Talk and Listen](#claude-talk-and-listen) | Hands-free voice for claude.ai: replies are read aloud automatically, and you dictate with the Space key | [Install](https://raw.githubusercontent.com/QFortuna/userscripts/main/claude-talk-and-listen.user.js) |

---

## Claude Talk and Listen

Talk to Claude without touching the mouse. You dictate with the Space key, the message is sent, and Claude's reply is read aloud by itself.

### Features

**Talk (read aloud)**
- Reads Claude's reply aloud automatically, but only for replies to messages you sent in this tab. Opening an old chat stays silent.
- A **Read aloud: on/off** switch replaces the "Claude can make mistakes" line under the input box.
- Click **Read aloud:** to open a menu with voice and speed:
  - Voice: Female (Chiara) or Male (Dolce). This works for Italian only; other languages keep Claude's default voice.
  - Speed: Slow, Normal or Fast.
- Click any of Claude's messages to read it from the beginning. Click it again to stop.

**Settings in Claude's dictation panel**
- Open Claude's dictation settings (the panel with the microphone and **Language**). Under **Language** you find a **Claude Talk and Listen** section:
  - Read aloud: On / Off
  - Space dictation: On / Off (turns the Space shortcuts on or off)
  - Voice: Default, Female (Chiara), Male (Dolce)
  - Speed: Slow, Normal, Fast
- Tap a row to change its value.

**Listen (dictation)**

| Key | Action |
|---|---|
| Space twice, quickly | Start dictation |
| Space during dictation | Stop dictation and send the message |

- When dictation starts, any reading in progress stops, so the microphone does not record Claude's voice.
- After a dictated message is sent, the reply is read aloud as usual.

### Install

1. Install [Tampermonkey](https://www.tampermonkey.net/) in your browser.
2. Open the **[install link](https://raw.githubusercontent.com/QFortuna/userscripts/main/claude-talk-and-listen.user.js)**. Tampermonkey shows the install page.
3. Click **Install** and reload claude.ai.

On Android you can use a browser with extensions (for example Vivaldi or Kiwi) with Tampermonkey. If the link opens as plain text, save the file and use Tampermonkey → **Utilities** → **Import from file**.

### Notes

- Tested only on Vivaldi for Android with Tampermonkey. Other browsers may work but are untested.
- Works on claude.ai with the interface in English or Italian.
- Dictation uses Claude's own dictate button, so it must be available in your account and browser.
- The keyboard shortcuts need a physical keyboard.
- Settings (on/off, voice, speed) are saved in your browser.
- The script depends on claude.ai's page layout. If Claude changes its interface, parts of it may stop working until the script is updated.

### Changes

See [CHANGELOG.md](CHANGELOG.md).

### License

[MIT](LICENSE)
