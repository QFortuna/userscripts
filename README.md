# userscripts

Small [Tampermonkey](https://www.tampermonkey.net/) scripts for claude.ai.

- 🎙️ [Claude Talk and Listen](#claude-talk-and-listen): hands-free voice chat with Claude
- 🔗 [Claude Insert Chat Link](#claude-insert-chat-link): put the chat's link into your message

---

<a id="claude-talk-and-listen"></a>
## 🎙️ Claude Talk and Listen

Talk to Claude hands-free: dictate with Space, hear the reply read aloud.

**[⬇️ Install](https://raw.githubusercontent.com/QFortuna/userscripts/main/claude-talk-and-listen.user.js)**

- **Space twice:** start dictation. **Space:** stop and send.
- Replies to your messages are read aloud automatically.
- Tap a message to read it. Tap again to stop.
- Settings (auto read, tap to read, Space, quote on send, voice, speed) are in Claude's dictation panel, under **Language**.
- **Quote on send** (off by default): when you send a message, a random sentence from one of Claude's replies in the chat appears in the middle of the screen.

Dictation needs a physical keyboard. Without one, auto read still works: every reply plays aloud by itself, like the auto-play in Google Gemini. Works with claude.ai in English or Italian.

---

<a id="claude-insert-chat-link"></a>
## 🔗 Claude Insert Chat Link

**Alt+U** puts the current chat's link into the message box.

**[⬇️ Install](https://raw.githubusercontent.com/QFortuna/userscripts/main/claude-insert-chat-link.user.js)**

---

If claude.ai changes its layout, a script may break until it is updated. Changes: [CHANGELOG.md](CHANGELOG.md). License: [MIT](LICENSE).
