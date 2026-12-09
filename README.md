# userscripts

Small [Tampermonkey](https://www.tampermonkey.net/) scripts for claude.ai.

- 🎙️ [Claude Talk and Listen](#claude-talk-and-listen): hands-free voice chat with Claude
- 🔗 [Claude Insert Chat Link](#claude-insert-chat-link): put the chat's link into your message

---

<a id="claude-talk-and-listen"></a>
## 🎙️ Claude Talk and Listen

Talk to Claude hands-free: dictate with Space, hear the reply read aloud.

**[⬇️ Install](https://raw.githubusercontent.com/QFortuna/userscripts/main/claude-talk-and-listen.user.js)**

**What it does**

- **Dictation with Space.** Space twice starts dictation. Space again stops it and sends the message.
- **Auto read** (off by default). Every reply to your message is played by itself. Two ways, you choose one:
  - **Voice:** the reply is read aloud, like the auto-play in Google Gemini.
  - **RSVP:** the reply appears one word at a time in the middle of the screen.
    - One red letter of each word (the optimal recognition point, a little left of its middle) always stays in the same place, so your eyes do not move.
    - Option "RSVP without vowels": the vowels in the middle of a word are dropped, the first and the last letter always stay (for example, "Questa" becomes "Qsta").
    - Longer pause at the end of a sentence, a shorter one after a comma. Code blocks are skipped.
    - Click or tap the word to pause or go on. Click or tap outside it to close. It also closes by itself at the end, when you send a message or when you start dictation.

**Keyboard**

- **Space, Space** (within 1 second): start dictation.
- **Space** (while dictating): stop and send the message.
- **Esc:** close the RSVP word.

**Without a keyboard (Android)**

- Tap the RSVP word: pause / go on.
- Tap anywhere outside the word: close it.

**Settings**

In the Tampermonkey menu: on claude.ai, click the Tampermonkey icon, then click a setting to change it.

- Auto read: off / voice / RSVP
- RSVP speed: 200, 300, 400 or 500 words per minute
- RSVP without vowels: on / off (off by default)
- Space dictation: on / off
- Emoji on dictation: on / off (off by default). When dictation starts or stops with Space twice, 3 random emoji appear in the middle of the screen for a moment.
- Speed: slow, normal or fast

**Notes**

- Dictation needs a physical keyboard. Auto read works without one.
- Outside the text box, Space does not scroll the page. To scroll, use the mouse wheel, the arrows or Page Down.
- Works with claude.ai in English or Italian.

---

<a id="claude-insert-chat-link"></a>
## 🔗 Claude Insert Chat Link

**Alt+U** puts the current chat's link into the message box.

**[⬇️ Install](https://raw.githubusercontent.com/QFortuna/userscripts/main/claude-insert-chat-link.user.js)**

---

If claude.ai changes its layout, a script may break until it is updated. Changes: [CHANGELOG.md](CHANGELOG.md). License: [MIT](LICENSE).
