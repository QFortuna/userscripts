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
- Outside the text box, Space does not scroll the page (so the first press of Space x2 does not move it). To scroll, use the mouse wheel, the arrows or Page Down.
- Replies to your messages are read aloud automatically.
- Tap a message to read it. Tap again to stop.
- Settings (auto read, tap to read, Space, voice, speed) are in the Tampermonkey menu: on claude.ai, click the Tampermonkey icon and click a setting to change it.
- From version 1.24, Tampermonkey may ask you to allow the menu when it updates the script: accept.

Dictation needs a physical keyboard. Without one, auto read still works: every reply plays aloud by itself, like the auto-play in Google Gemini. Works with claude.ai in English or Italian.

---

<a id="claude-insert-chat-link"></a>
## 🔗 Claude Insert Chat Link

**Alt+U** puts the current chat's link into the message box.

**[⬇️ Install](https://raw.githubusercontent.com/QFortuna/userscripts/main/claude-insert-chat-link.user.js)**

---

If claude.ai changes its layout, a script may break until it is updated. Changes: [CHANGELOG.md](CHANGELOG.md). License: [MIT](LICENSE).
