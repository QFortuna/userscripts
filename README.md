# userscripts

Small [Tampermonkey](https://www.tampermonkey.net/) scripts for claude.ai.

- 👂 [Ascolta](#ascolta): dictation with Space
- 🔗 [Claude Insert Chat Link](#claude-insert-chat-link): the chat's link with Alt+U
- 🧪 [Claude Lab](#claude-lab): **experiments**, may change or break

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

- **Grammar check** (off by default). When you send a message in Italian, Gemini finds the one serious error for B2 (if several errors compete, the one you are most likely to repeat) and shows a few words around it in the middle of the screen for 10 seconds. The wrong words are underlined, and the right words are right under them, a little bigger. Underline instead of colour, so it works on e-ink screens. If there is no serious error, nothing is shown. Messages under 4 words or not in Italian are skipped. It tries gemini-4-hydrogen first, then gemini-3.8-flash, gemini-3.6-flash, gemini-3.5-flash-lite and gemini-3.1-flash-lite; when a model's daily free limit is used up, it is skipped until the limit resets. Your messages are sent to Google.

- **Collect errors** (off by default). With the Gemini key set, every Italian message you send is checked for **all** its errors (grammar, wrong words, style), not only the typical ones for Russian and Ukrainian speakers; those get a tag. Each error is saved with the sentence around it, the correction, the rule and its level (A1–C2). The Doc keeps the errors of the last 30 days, grouped by level, the most frequent first; the same error again is not repeated, its counter goes up (×2, ×3). Use that Doc as a source in Notebook Gemini for a daily quiz: the prompt is in [apps-script/notebook-gemini-quiz-prompt.md](apps-script/notebook-gemini-quiz-prompt.md). A userscript cannot write to Drive by itself, so the Doc is written by a small Google Apps Script of yours: follow the steps at the top of [apps-script/errors-doc.gs](apps-script/errors-doc.gs). Only the sentences with errors are saved, not whole messages. Your messages are sent to Google (Gemini).

- **Send text to quiz** (off by default). Your own Italian quiz with spaced repetition, instead of Notebook Gemini. Every message you send (4 words or more) goes as it is to a Google spreadsheet of yours, no Gemini needed. At night a scheduled Claude task (Sonnet) reads it, finds the errors, groups them by rule and writes ready questions: multiple choice with a reason under every option, fill the gap, correct the sentence, translate from your native language. In the morning you open the [quiz page](https://qfortuna.github.io/userscripts/quiz/): only the rules due today, checked at once. When a rule comes back is decided by FSRS, the scheduler of Anki: it learns for every rule how long you remember it and asks it again when the chance of remembering falls to 90%. Wrong = Again, right with the hint = Hard, right = Good, the button "Facile" = Easy. A rule you remember for 30 days or more is "padroneggiata" and comes back only every few months. If you make the same error in chat again, it counts as Again and the rule is in the quiz the same morning. Every answer is kept in the tab "Storico", so FSRS can later be fitted to you. The tab "Regole" lists what you master, what is in progress and what is new. Buttons: "Ho ragione io" (your answer was right too: it is accepted from then on), "Domanda sbagliata", "Non era un errore", "La so già". Setup: see below and the top of [apps-script/quiz.gs](apps-script/quiz.gs); the night task's prompt is [apps-script/quiz-nightly-prompt.md](apps-script/quiz-nightly-prompt.md). Whole messages are saved in your Drive until the night task reads them.

**Italian quiz page and setup (about 15 minutes, once)**

The whole system (parts, a day, tabs, question kinds, setup, privacy) is described in [apps-script/QUIZ.md](apps-script/QUIZ.md).

The quiz page is a static page on GitHub Pages: **https://qfortuna.github.io/userscripts/quiz/**. It is the same for everyone; each person has their own Apps Script and their own spreadsheet. The page keeps the URL of your Apps Script, the secret and your native language in the browser (localStorage); the secret is never in the address.

1. Go to [script.google.com](https://script.google.com) → New project. Paste the whole [apps-script/quiz.gs](apps-script/quiz.gs).
2. Pick `setup` in the toolbar → **Run** → allow access. The Execution log shows the **SECRET** and the link of your spreadsheet.
3. **Deploy → New deployment** → type "Web app", run as: Me, access: Anyone → copy the URL (ends with `/exec`).
4. Open the [quiz page](https://qfortuna.github.io/userscripts/quiz/). It asks for the `/exec` URL, the secret and your native language (free text, e.g. "russo"; can stay empty). Save. On the phone: browser menu → **Add to Home screen**: it opens full screen with a dark system bar.
5. Claude Lab (Tampermonkey menu on claude.ai): **Quiz URL** = the `/exec` URL, **Quiz secret** = the secret, **Send text to quiz** = on.
6. In the spreadsheet: **File → Import → Upload** [apps-script/quiz-catalogo.csv](apps-script/quiz-catalogo.csv) → "Insert new sheet(s)" → rename the tab **Catalogo**: the fixed list of grammar topics with their level, which the night task files every rule under.
7. The night task. In Claude: **Scheduled tasks → New task**, daily at night (for example 03:00), model Sonnet, connector **Google Sheets** on. Paste the prompt of [apps-script/quiz-nightly-prompt.md](apps-script/quiz-nightly-prompt.md) and put the id of your spreadsheet instead of `SPREADSHEET_ID` (the part of its link between `/d/` and `/edit`). The task reads your native language from the tab "Impostazioni"; with it empty there are no "traduci" questions.
8. Optional, once: build the starting card file from your old texts with [apps-script/quiz-archive-prompt.md](apps-script/quiz-archive-prompt.md).
9. Updating quiz.gs later: paste it again, then **Deploy → Manage deployments → edit → New version** (the URL stays the same).

Without GitHub Pages the page is also served by the Apps Script itself at `/exec?k=SECRET` (the secret is in the link: do not share it).

**On claude.ai/code (Claude Code):** Grammar check, Collect errors, Send text to quiz and Auto read (voice, RSVP) work there too: same message box, Send button or Enter, and Claude Code has its own read-aloud button.

**Set up the Italian error quiz (about 15 minutes, once)**

1. Install [Tampermonkey](https://www.tampermonkey.net/) and [Claude Lab](https://raw.githubusercontent.com/QFortuna/userscripts/main/claude-talk-and-listen.user.js).
2. Get a free Gemini key at [aistudio.google.com](https://aistudio.google.com). On claude.ai, Tampermonkey menu → **Gemini key** → paste it.
3. Go to [script.google.com](https://script.google.com) → New project. Paste the whole [apps-script/errors-doc.gs](apps-script/errors-doc.gs).
4. Pick `setup` in the toolbar → **Run** → allow access. The Execution log shows a **SECRET** and the link of your new Google Doc.
5. **Deploy → New deployment** → type "Web app", run as: Me, access: Anyone → copy the URL (ends with `/exec`).
6. Tampermonkey menu on claude.ai: **Doc URL** = that URL, **Doc secret** = the SECRET, **Collect errors** = on.
7. Write to Claude in Italian. After each message a toast says how many errors went to the Doc.
8. In [Notebook Gemini](https://notebooklm.google.com), create a notebook and add the Doc as a source (Google Drive → "Notebook Gemini · Errori di italiano").
9. Create a **Quiz** and set its window like this:  
   - Row 1: 🔢 **Numero di domande:** Standard (valore predefinito) · 🎚️ **Livello di difficoltà:** Medio (valore predefinito) · 🖼️ **Includi immagini:** Solo testo
   - Row 2: 🧩 **Tipi di domanda:** ✅ Scelta multipla · ⬜ Selezione multipla · ✅ Completa gli spazi vuoti · ✅ Risposta breve
   - Then: 🌐 **Seleziona la lingua:** italiano · 📄 **Fonti:** only the Doc · ✏️ **Quale dovrebbe essere l'argomento?** paste the [quiz prompt](apps-script/notebook-gemini-quiz-prompt.md).
   - Leave **Selezione multipla** off: the prompt makes one question for one rule with one error, so there is one right answer. The level comes from the prompt (it starts from the lowest level that still has errors), so keep the difficulty at Medio.
10. Next days: open the quiz again, it is rebuilt from the updated Doc.

**Keyboard**

- **Esc:** close the RSVP word.

**Without a keyboard (Android)**

- Tap the RSVP word: pause / go on.
- Tap anywhere outside the word: close it.

**Settings**

In the Tampermonkey menu: on claude.ai, click the Tampermonkey icon, then click a setting to change it.

- Auto read: off / voice / RSVP
- RSVP speed: 200, 300, 400 or 500 words per minute
- Emoji on send: on / off (off by default). When you send a message, 3 random emoji appear in the middle of the screen for a moment.
- Grammar check: on / off (off by default)
- Collect errors: on / off (off by default). Doc URL and Doc secret: from the Apps Script (see above)
- Send text to quiz: on / off (off by default). Quiz URL and Quiz secret: from quiz.gs (see "Italian quiz page and setup")
- Gemini key: click it and paste your key (you get one in Google AI Studio, aistudio.google.com). It is kept only in Tampermonkey, not in the page or in the code, and updates keep it.
- Speed: how fast Claude's voice reads (slow, normal or fast). RSVP has its own speed, above.

**Notes**

- Works with claude.ai in English or Italian.

---

If claude.ai changes its layout, a script may break until it is updated. Changes: [CHANGELOG.md](CHANGELOG.md). License: [MIT](LICENSE).
