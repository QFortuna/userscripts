# userscripts

Small [Tampermonkey](https://www.tampermonkey.net/) scripts for claude.ai and Google Search.

- 👂 [Ascolta](#ascolta): dictation with Space
- 🔗 [Claude Insert Chat Link](#claude-insert-chat-link): the chat's link with Alt+U
- 🧪 [Claude Lab](#claude-lab): **experiments**, may change or break
- 🗄️ [Archive links in Google](#google-archive-links): archived copies next to every result

---

<a id="ascolta"></a>
## 👂 Ascolta

**Talk to Claude instead of typing, without touching the mouse.** You use only the **space bar**, the long key at the bottom of your keyboard.

1. Open [claude.ai](https://claude.ai).
2. **Press the space bar twice, quickly** (within 1 second). Claude starts listening to your microphone.
3. **Say your message.**
4. **Press the space bar once.** Dictation stops and the message is sent to Claude.

The script presses Claude's own microphone (dictation) button and send button for you. The text is recognised by Claude, not by the script.

**You need**

- a computer, or any device with a physical keyboard;
- the [Tampermonkey](https://www.tampermonkey.net/) browser extension (in Chrome you may also have to turn on "Allow User Scripts" in the extension's details);
- any browser with Tampermonkey; claude.ai menus can be in any language.

**Good to know**

- A single press of the space bar still types a normal space.
- In the first second of dictation the space bar does nothing, so you cannot send by mistake.
- If you see "Dictate button not found", claude.ai is not showing its microphone button on that page.

**[⬇️ Install](https://raw.githubusercontent.com/QFortuna/userscripts/main/ascolta.user.js)**

It works together with Claude Lab: when you dictate, Claude's voice stops by itself.

---

<a id="claude-insert-chat-link"></a>
## 🔗 Claude Insert Chat Link

**Alt+U** takes the current chat's link. In the Tampermonkey menu, one button chooses where it goes:

1. message box (default)
2. message box and clipboard
3. clipboard only

**[⬇️ Install](https://raw.githubusercontent.com/QFortuna/userscripts/main/claude-insert-chat-link.user.js)**

---

<a id="claude-lab"></a>
## 🧪 Claude Lab

> ⚠️ **Experiments.** New ideas are tried here: things can change or break. For dictation only, use [Ascolta](#ascolta).

Hear Claude's replies read aloud, check your Italian. For dictation use [Ascolta](#ascolta).

**[⬇️ Install](https://raw.githubusercontent.com/QFortuna/userscripts/main/claude-talk-and-listen.user.js)**

**What it does**

- **Dictation: not here.** Ascolta does it. If Ascolta (or you) starts dictation, Claude Lab stops Claude's voice, so the microphone does not hear it.
- **Auto read** (off by default). Every reply to your message is played by itself. Two ways, you choose one:
  - **Voice:** the reply is read aloud, like the auto-play in Google Gemini.
  - **RSVP:** the reply appears one word at a time in the middle of the screen.
    - One red letter of each word (the optimal recognition point, a little left of its middle) always stays in the same place, so your eyes do not move.
    - Longer pause at the end of a sentence, a shorter one after a comma. Code blocks are skipped.
    - Click or tap the word to pause or go on. Click or tap outside it to close. It also closes by itself at the end, when you send a message or when you start dictation.

- **Grammar check** (off by default). When you send a message in Italian, Gemini finds the one serious error for B2 (if several errors compete, the one you are most likely to repeat) and shows a few words around it in the middle of the screen for 10 seconds. Errors are only shown on the screen, nothing is collected or saved. The wrong words are underlined, and the right words are right under them, a little bigger. Underline instead of colour, so it works on e-ink screens. If there is no serious error, nothing is shown. Messages under 4 words or not in Italian are skipped. It tries gemini-4-hydrogen first, then gemini-3.8-flash, gemini-3.6-flash, gemini-3.5-flash-lite and gemini-3.1-flash-lite; when a model's daily free limit is used up, it is skipped until the limit resets. Your messages are sent to Google.

- **Send text to quiz** (off by default): [Fortuna](https://qfortuna.github.io/apps/fortuna/).

**On claude.ai/code (Claude Code):** Grammar check, Send text to quiz and Auto read (voice, RSVP) work there too: same message box, Send button or Enter, and Claude Code has its own read-aloud button.

**Keyboard**

- **Esc:** close the RSVP word.

**Without a keyboard (Android)**

- Tap the RSVP word: pause / go on.
- Tap anywhere outside the word: close it.

**Settings**

In the Tampermonkey menu: on claude.ai, click the Tampermonkey icon, then click a setting to change it.

- Auto read: off / voice / RSVP
- RSVP speed: 200, 300, 400 or 500 words per minute
- Emoji on send: on / off (off by default). When you send a message, Gemini reads the text you sent and 3 emoji that picture what it is about appear in the middle of the screen for a moment (never random: it waits for Gemini, tries gemini-3.5-flash-lite then gemini-3.1-flash-lite, 10 seconds per model; if none answers, a notice says why and no emoji are shown). Needs the Gemini key.
- Rhythm score: on / off (on by default). After a dictated message a notice shows one percentage: how close your speed, pauses and evenness are to the average of Mattarella, Draghi, Alberto Angela and Barbero speaking without a text. Next to it, in Italian, what pulls it down the most (too fast, too slow, few pauses, too broken up, pauses too long or too short, uneven). Your recording goes to your quiz Worker, which has it transcribed by Whisper (Groq). Needs Quiz URL and Quiz secret. A typed message shows nothing. Speed counts only the time you are speaking, and a silence over 2 seconds is taken as thinking and not judged. The marks (numbers only, no audio and no text) are saved by the Worker; once a week a notice offers the statistics page in Fortuna, which compares the last 7 days with the 7 before. The menu item "Rhythm statistics" opens it at any time. Only messages dictated in Italian are scored. Under the percentage a drawing compares the ideal rhythm with yours: a dash is a syllable, a capsule is speech, a hole is a pause; it shows the first 10 seconds and stays 9 seconds or until you tap it. The statistics page draws the same with your weekly average.
- Echo (hear your voice): on / off (off by default). While you dictate, the script also records your voice; when you send the message, that recording is played back once. A typed message plays nothing. A click in the message box or Esc stops it. No key needed.
- Grammar check: on / off (off by default)
- Send text to quiz: on / off (off by default). Quiz URL and Quiz secret: the Worker URL and your secret
- Gemini key: click it and paste your key (you get one in Google AI Studio, aistudio.google.com). It is kept only in Tampermonkey, not in the page or in the code, and updates keep it.
- Speed: how fast Claude's voice reads (slow, normal or fast). RSVP has its own speed, above.

**Notes**

- Works with claude.ai in English or Italian.

---

<a id="google-archive-links"></a>
## 🗄️ Archive links in Google

Next to every organic result of Google Search (google.com, google.it, google.com.ua) two small links open an archived copy of the page in a new tab: **Wayback** (the latest copy in the Wayback Machine) and **archive.ph**. Ads and Google's own pages are skipped. The script makes no network requests.

**[⬇️ Install](https://raw.githubusercontent.com/QFortuna/userscripts/main/google-archive-links.user.js)**

---

If claude.ai or Google changes its layout, a script may break until it is updated. Changes: [CHANGELOG.md](CHANGELOG.md). License: [MIT](LICENSE).
