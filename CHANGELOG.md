# Changelog

All notable changes to the scripts in this repository. Newest first.

## Archive links in Google (google-archive-links.user.js)

### 2 — 2026-12-22
- Fix: the links were upside down where Google flips the result header (`transform: scaleY(-1)`).

### 1 — 2026-12-22
- New script: Wayback and archive.ph links next to every Google Search result.

## Claude Lab (claude-talk-and-listen.user.js)

### 1.76 — 2026-12-16
- The quiz backend can now be a Cloudflare Worker (workers.dev): added to @connect, menu texts updated.

## Claude Insert Chat Link

### 1.1 — 2026-12-10
- New Tampermonkey menu button: Alt+U puts the link in the message box, in the message box and the clipboard, or only in the clipboard.

## Quiz (worker/, quiz/)

### 2026-12-16
- The quiz backend moved from Google Apps Script + Google Sheet to a Cloudflare Worker with a D1 database (`worker/`), deployed by GitHub Actions. `quiz.gs`, its deploy workflow and the Sheet are gone. The night preparation is still done by the Claude scheduled task, now over HTTP (prompt: apps-script/quiz-nightly-prompt.md). Gemini is used only for the Lampo voice check. Every user table has a `user_id`; Google sign-in was added.

### 2026-12-13
- Lampo rotation: a sentence said right at the first try 3 times in a row retires, and the night task writes a new one in its place. **Redeploy quiz.gs.**
- Lampo remembers the sentences missed at the first try: they come back in every next run until said right. **Redeploy quiz.gs.** The buttons have no key numbers any more (the keys still work).
- Lampo: 20 sentences per rule (the night task tops up 15 rules a night). The mixed run takes 6 at random per rule, so they change every day; **⚡ Lampo (n)** in "Le mie regole" drills one rule with all its sentences; **⚡ Ancora** repeats the same rules.
- New: **Lampo** ⚡, a speed drill after Petrov's method, for speaking. After the quiz (or when nothing is due): a sentence in your language, you say it aloud in Italian before the bar runs out (7 s), Space shows and reads the Italian, 1 = said right, 2 = wrong (it comes back at the end). Six sentences per rule, one pattern turned like a verb table (tenses, question, negation, persons). quiz.gs: new tab "Lampo", column "lampo" in "Nuovi", action "lampo"; a row of "Nuovi" with volte = 0 brings only extra material, not a new error. The night task writes Lampo sentences for new rules and, 15 a night, for the rules that have none.
- Quiz page: keyboard. 1–9 picks an option (each option shows its number; hidden on touch screens); after the answer Enter or Space goes to the next question. In a text box Enter checks the answer.
- Tab "Catalogo" ([apps-script/quiz-catalogo.csv](apps-script/quiz-catalogo.csv)): a fixed list of 94 grammar topics with their CEFR level. The night task files every rule under one topic and takes its level from there, instead of naming and grading rules freely.
- Night task: at most 10 questions per rule; the new sentences use common everyday words (A1–B1), so that only the rule is hard.
- New one-off prompt [apps-script/quiz-archive-prompt.md](apps-script/quiz-archive-prompt.md): builds the starting card file from your old texts in one pass, keeping only the errors repeated on several days (at most 40 rules).
- New [apps-script/QUIZ.md](apps-script/QUIZ.md): the whole system in one page (parts, a day, tabs, question kinds, setup, privacy, ideas).

### 2026-12-12
- New static page on GitHub Pages, https://qfortuna.github.io/userscripts/quiz/ (quiz/index.html): same look and functions as the page of the Apps Script, dark background also behind the system bar (theme-color, safe areas), web manifest so "Add to Home screen" opens it full screen. It asks once for the /exec URL, the secret and the native language, and keeps them in localStorage: the secret is no longer in the link.
- quiz.gs: JSON API in doPost with a field "azione" (sessione, rispondi, regole, stato, scartaDomanda, impostazioni); text/plain POST, no CORS preflight. Without "azione" doPost is unchanged (Claude Lab). doGet and the old page still work.
- New tab "Impostazioni" (key/value, created automatically) with `lingua_madre`. The night prompt reads it instead of the fixed Russian and Ukrainian; with it empty there are no "traduci" questions.

## Claude Lab

### Apps Script quiz — 2026-12-12
- quiz.gs: 10 questions a day; the rules due are chosen by level, the basics first (A1, then A2 … C2): if a level has nothing due, the next one comes in. In the same level, reviews before new rules. What does not fit stays due for the next days. The quiz page is white and black, for e-ink readers.

### 1.75 — 2026-12-14
- Emoji on send: only gemini-3.5-flash-lite, then gemini-3.1-flash-lite (the other models are left to the grammar check).

### 1.74 — 2026-12-14
- With "Grammar check" off, the notices stay but say "Quiz: …" (not "Grammar check: …"), together with "Text sent to the quiz".

### 1.73 — 2026-12-14
- Removed "Collect errors" (the Google Doc collection, with its Doc URL and Doc secret menu entries). Grammar check keeps showing the error on screen.
- Fixed: with "Grammar check" off, its messages ("under 4 words, skipped", "message text not found") no longer appear when only "Send text to quiz" is on.

### 1.72 — 2026-12-14
- Emoji on send: 10 s per model before the next one (was 60 s). A model whose daily limit is used up is remembered until 09:00 Rome time and skipped.

### 1.71 — 2026-12-14
- Emoji on send: never random any more. It waits for Gemini as long as needed (60 s per model, with retries and the model chain); if nothing answers, a toast says why and no emoji are shown. Also works for short texts.

### 1.70 — 2026-12-14
- Emoji on send: a toast says why the emoji were random (no key, model timeout, error code, no answer); per-model wait 6 s, total 12 s.

### 1.69 — 2026-12-14
- "Emoji on send": the 3 emoji are no longer random. Gemini reads the text you sent and picks 3 emoji that picture what it is about, using the same model chain as the grammar check (hydrogen, 3.8 flash, 3.6 flash, 3.5 flash-lite, 3.1 flash-lite; a model with its daily limit used up is skipped). With no Gemini key, a text under 4 words, or no answer in 6 seconds, the emoji are random as before.

### 1.68 — 2026-12-12
- New: **Send text to quiz**. Your messages go as they are to your own quiz (apps-script/quiz.gs, Google Apps Script + spreadsheet); a Claude task finds the errors at night and writes the questions (apps-script/quiz-nightly-prompt.md). The quiz schedules the rules with FSRS-5 (default parameters, 90% retention; Again / Hard with the hint / Good / Easy with "Facile"; padroneggiata from 30 days of stability; every answer logged in the tab "Storico"), checks every answer at once, and lists the rules you master. Menu: Send text to quiz, Quiz URL, Quiz secret. Grammar check and Collect errors are unchanged.

### 1.67 — 2026-12-12
- claude.ai/code (Claude Code): checked against its page. It has the read-aloud button, so auto read (voice, RSVP) works there; RSVP now takes the text of the assistant message only (no hidden headings), and the dictation button "Detta" is recognised, so Claude's voice stops when you dictate.

### 1.66 — 2026-12-12
- Send button also recognised as Send / Submit (Claude Code's is "Invia").
- Notebook Gemini (was NotebookLM): renamed everywhere; README and the quiz prompt say what to choose in the quiz window. After updating, run `setup` in the Apps Script again to rename the Doc.

### Apps Script — 2026-12-12
- errors-doc.gs: in the same sentence, an entry that contains the wrong words of a smaller entry is dropped (no more "un città lontano" + "lontano" + "un città").

### 1.65 — 2026-12-12
- Levels in the collect prompt now follow the Diario syllabus (CLIQ): A1–C2. errors-doc.gs knows C1 and C2. Quiz prompt starts from the lowest level that still has errors.

### 1.64 — 2026-12-12
- The toast also lists the models that were skipped and why (daily limit, busy, timeout, 404).

### 1.63 — 2026-12-12
- The toast after a check shows which Gemini model answered, whether thinking was used, and the seconds it took.

### 1.62 — 2026-12-12
- Medium thinking is not used on gemini-4-hydrogen (only on the fallback models).

### 1.61 — 2026-12-12
- Collect errors: Gemini thinks at "medium" level (fewer missed errors), timeout 45 s; if a model rejects the setting, it is retried without it.

### 1.60 — 2026-12-12
- Collect errors: level guide in the prompt (A1/A2/B1/B2 no longer all A1) and no duplicate entries for one mistake.

### 1.59 — 2026-12-12
- Says "no errors found" when the message has none (silence looked like a failure).
- Collect errors: Gemini is asked to write the same error the same way each time (whole verb group), so repeated errors are merged more often.

### 1.58 — 2026-12-12
- Gemini models: gemini-4-hydrogen, gemini-3.8-flash and gemini-3.6-flash first (20 requests a day each), then gemini-3.5-flash-lite and gemini-3.1-flash-lite (500 a day).

### 1.57 — 2026-12-12
- Gemini models: gemini-4-hydrogen first (smartest on the free tier, 20 requests a day), then gemini-3.5-flash-lite and gemini-3.1-flash-lite (500 a day). When a model's daily limit is used up, it is skipped until 09:00 Rome time.

### 1.56 — 2026-12-12
- Collect errors: when the Doc does not accept the errors, the message now says why (for example "bad secret").

### 1.55 — 2026-12-12
- Removed Space dictation and its menu button: Ascolta does it. Claude's voice still stops when dictation starts.

### 1.54 — 2026-12-11
- New: Collect errors. All the errors Gemini finds in your Italian messages are saved, with the sentence around them, the correction, the rule and the level, in a Google Doc (written by the Apps Script in apps-script/errors-doc.gs).

### 1.53 — 2026-12-10
- Claude Talk and Listen is now called Claude Lab: the place for experiments.

## Ascolta

### 1.5 — 2026-12-23
- With two chats side by side (a claude.ai/code project and one of its threads), the double space starts dictation in the chat where the cursor is, and the send goes to the same chat. Before, it always took the first chat on the page.

### 1.4 — 2026-12-12
- On claude.ai/code, if the dictation button does not switch on after the double space, a plain click is tried; if it still does not, a toast says so.

### 1.3 — 2026-12-12
- Works on claude.ai/code: finds its dictation button ("Detta"), its send button ("Invia") and its message box. Before, it said "Dictate button not found" there.

### 1.2 — 2026-12-10
- Sends also when the claude.ai menus are not in English or Italian: if there is no send button with a known name, the script presses Enter once the dictated text has stopped changing.

### 1.1 — 2026-12-10
- Clearer description. No change in how it works.

### 1.0 — 2026-12-10
- First version: dictation with Space (twice = start, once = send), taken from Claude Talk and Listen.

## Claude Talk and Listen

### 1.52 — 2026-12-10
- If Ascolta is installed, it handles the Space key.

## Claude Insert Chat Link

### 1.0 — 2026-12-08
- First public version: Alt+U inserts the link of the current chat into the message box.

## Claude Model Switch

### Removed — 2026-12-08
- The script was removed from this repository. Last version: 1.11.

### 1.11 — 2026-12-08
- Faster on slow devices (e-readers): the script no longer runs 60 times a second. It wakes only when the page changes, and skips work that is already done.

### 1.10 — 2026-12-08
- Fixed: ATM/MNL no longer sit a little higher than the other labels.

### 1.9 — 2026-12-08
- The buttons are on the right again, as in Claude's own layout.
- Same small gap between the model button, the effort and ATM/MNL.

### 1.8 — 2026-12-08
- Fixed: the smaller padding now really applies (Claude's own styles were winning), so the gaps are smaller.
- The layout report also shows the model button, the selector and hidden boxes.

### 1.7 — 2026-12-08
- Fixed: the long press for the layout report now works on touch screens.

### 1.6 — 2026-12-08
- Fixed: the hidden model name no longer leaves an empty space in the selector, so the effort no longer looks pushed to the right.

### 1.5 — 2026-12-08
- Effort shown as three capital letters: BSS (Low), MDO (Medium), LTO (High), MSS (Max).
- Temporary: a long press on the model button writes a short layout report into the message box (to fix spacing problems).

### 1.4 — 2026-12-08
- The model button, the effort and ATM/MNL are aligned to the left (undone in 1.9).

### 1.3 — 2026-12-08
- Smaller gaps: about one space between the model button, the effort and ATM/MNL.
- ATM/MNL now sit on the same line as the other labels.

### 1.2 — 2026-12-08
- Fixed: the button no longer covers the buttons next to it. It now sits in the toolbar and takes its own space.
- ATM/MNL now also work when "Automatic" or "Manual" is a separate button in the toolbar.

### 1.1 — 2026-12-08
- In the model selector, "Automatic" and "Manual" are shown as **ATM** and **MNL** to save space.

### 1.0 — 2026-12-08
- First public version: one button cycles HKU → SNT → OPS; the model selector opens the effort choice directly.

## Claude Talk and Listen

### 1.51 — 2026-12-09
- Grammar check: shorter. Only a few words around the error are shown, not the whole sentence. The wrong words are underlined and the right words are right under them, a little bigger.

### 1.50 — 2026-12-09
- Grammar check: under your underlined sentence, centred and a little bigger, you now see the right version.
- Only serious errors for B2 are shown. Minor ones are skipped.

### 1.49 — 2026-12-09
- Grammar check: the prompt no longer mentions voice dictation or speech-recognition slips. Every error counts; only punctuation, capital letters and style are ignored.

### 1.48 — 2026-12-09
- Grammar check: new, shorter prompt for Gemini. Clear steps, a rule for choosing between several errors (the one you are most likely to repeat), and the key rule repeated at the end.

### 1.47 — 2026-12-09
- Grammar check is now a challenge: it shows only your sentence with the mistakes underlined. The right version is not shown, you find it yourself.

### 1.46 — 2026-12-09
- Grammar check: each sentence stays on one line. If a sentence is too wide for the screen, the text gets smaller (down to 12 px) instead of wrapping.

### 1.45 — 2026-12-09
- Grammar check now shows two lines: ✗ your sentence with the mistakes underlined, and ✓ the right sentence with the corrections underlined and in bold. Underline instead of colour, so it reads well on black and white screens (e-ink). White box with a black border.

### 1.44 — 2026-12-09
- The grammar correction is shown in bigger text (36 px, was 22).

### 1.43 — 2026-12-09
- Grammar check now shows only the one correction worth knowing (for example "ho andato → sono andato"), in the middle of the screen for 10 seconds (twice as long as before). The emoji, the score and the streak are gone. If there is nothing worth knowing, nothing is shown. Still off by default.

### 1.42 — 2026-12-09
- Grammar check: if a model does not answer within 15 seconds, the other model is tried before showing an error.

### 1.41 — 2026-12-09
- Grammar check: when Google is too busy ("high demand"), the script waits and tries again twice, then tries the other model, before showing an error.

### 1.40 — 2026-12-09
- Grammar check uses gemini-3.1-flash-lite (gemini-2.5-flash-lite is no longer available to new users). If Google refuses a model, the next cheap one is tried by itself.

### 1.39 — 2026-12-09
- Grammar check errors stay on screen for 12 seconds, long enough to read Google's message.

### 1.38 — 2026-12-09
- The send button is recognised more broadly (any button whose label starts with "Send" or "Invia").

### 1.37 — 2026-12-09
- Grammar check tells what happens at each step (checking, skipped and why, missing key, error with Google's message), so a silent failure is visible.
- Grammar check finds the message text more reliably.

### 1.36 — 2026-12-09
- Grammar check now uses gemini-2.5-flash-lite, the cheapest and fastest Gemini model.

### 1.35 — 2026-12-09
- New, off by default: "Grammar check". When you send a message in Italian (4 words or more), Gemini scores its grammar for a B2 learner and the script shows an emoji (🤩 😎 🙂 😬 😵), the score, your streak of messages from 85 up (🔥) with your record, and the most important error. Needs your own Gemini API key, set once in the Tampermonkey menu ("Gemini key"). The key and the streak are kept in Tampermonkey's storage, so updates keep them.

### 1.34 — 2026-12-09
- The 3 random emoji now appear when a message is sent (Enter, the send button, or Space while dictating), not when dictation starts. The setting is now called "Emoji on send" (still off by default; your choice is kept).

### 1.33 — 2026-12-09
- Removed the option "RSVP without vowels".

### 1.32 — 2026-12-09
- New RSVP option "RSVP without vowels" (off by default): the vowels in the middle of a word are dropped; the first and the last letter always stay, even if they are vowels. Latin vowels (without y) and Cyrillic vowels.

### 1.31 — 2026-12-09
- Back, as an option: 3 random emoji in the middle of the screen when you start dictation with Space x2 (4 times bigger than normal text, no background). Setting "Emoji on dictation", off by default.

### 1.30 — 2026-12-09
- RSVP without a keyboard (Android): tap the word to pause or go on, tap anywhere outside it to close.

### 1.29 — 2026-12-09
- RSVP: each word is centred on its optimal recognition point (ORP): one letter, slightly left of the middle of the word, is highlighted in red and always stays at the same place on the screen. Punctuation around the word does not count.

### 1.28 — 2026-12-09
- New: RSVP, an alternative to the voice. "Auto read" now has three values: Off, Voice, RSVP. With RSVP, each reply to your message is shown one word at a time in the middle of the screen (code blocks are skipped). Click the word to pause or go on; Esc closes it. It also closes when you send a message or start dictation.
- New setting "RSVP speed": 200, 300, 400 or 500 words per minute. Longer pause at the end of a sentence.
- If you had Auto read on, it is now "Voice", as before.

### 1.27 — 2026-12-09
- Removed the choice of voice (Chiara / Dolce) and its menu entry. Claude's own voice is always used.

### 1.26 — 2026-12-09
- Auto read is now off by default. Turn it on in the Tampermonkey menu. If you already changed this setting, your choice is kept.

### 1.25 — 2026-12-09
- Removed "tap a message to read it" and its setting. The read-aloud button of Claude still works as usual.

### 1.24 — 2026-12-09
- Settings moved from Claude's dictation panel to the Tampermonkey menu (click the Tampermonkey icon on claude.ai). Lighter: the script no longer watches every change of the page to find the panel.

### 1.23 — 2026-12-09
- Lighter: the check for the end of the voice runs only while something is read (before: every 0.3 s, always).
- Lighter: the search for Claude's dictation panel runs only after a click on a button, not after every click on the page.
- Code tidied after today's changes.

### 1.22 — 2026-12-09
- Removed the chat size traffic light. Space x2 starts dictation and shows nothing.

### 1.21 — 2026-12-09
- New: a traffic light (🟢 🟡 🔴) for the size of the chat appears in the middle of the screen when dictation starts, and goes away when the "you can speak" sound plays. It counts the visible text of the chat: 🟡 from 100,000 characters, 🔴 from 200,000 (better start a new chat). Setting "Chat size light", on by default.
- Removed the random quote on send.

### 1.20 — 2026-12-09
- The quote on send now has the same width as the chat's text column, and sits over it.

### 1.19 — 2026-12-09
- Script description now mentions the optional quote on send.

### 1.18 — 2026-12-09
- The random sentence on send is now a setting, "Quote on send", off by default.

### 1.17 — 2026-12-09
- Space x2 no longer shows anything (the random emoji are gone).

### 1.16 — 2026-12-09
- The random sentence from Claude now appears when you send a message (Enter, the send button, or Space while dictating), not when dictation starts. Space x2 shows the 3 random emoji again.

### 1.15 — 2026-12-09
- Fixed: the random sentence did not appear (only emoji). Claude's messages are now also found through their read-aloud button.

### 1.14 — 2026-12-09
- The random sentence now comes only from Claude's messages (any message of the chat), and is shown in the middle of the screen.

### 1.13 — 2026-12-09
- Space x2 now shows a random sentence from a random message of the current chat (👤 yours, 🤖 Claude's), for 4 seconds, with no background. In an empty chat: the 3 random emoji as before.

### 1.12 — 2026-12-09
- Space x2 window is now 1 second (was 0.5).
- Dictation ON/OFF is now shown as 3 random emoji, 3 times bigger, with no background.

### 1.11 — 2026-12-09
- The random emoji now comes from all emoji, not from a short list.

### 1.10 — 2026-12-09
- The "Dictation ON/OFF" message now starts with a random emoji.

### 1.9 — 2026-12-08
- Auto read now watches the page only while a reply is awaited (from the moment you send a message until the reply's read-aloud button appears, at most 15 minutes). No periodic check while you read or idle.

### 1.8 — 2026-12-08
- With "Auto read" off, the script no longer scans the page for read-aloud buttons every second.

### 1.7 — 2026-12-08
- Lighter on slow devices: the settings panel is no longer searched for 3 times a second. The script looks for it only after a click, or when its title appears on the page.

### 1.6 — 2026-12-08
- New setting: Tap to read on/off (tap a message to read it or stop it).
- "Read aloud" setting renamed to "Auto read".

### 1.5 — 2026-12-08
- Fixed: in the dictation panel the value now replaces Claude's "Auto" text instead of covering it.
- Shorter voice names: Default, Chiara, Dolce.

### 1.4 — 2026-12-08
- Removed the "Read aloud: on/off" switch under the input box and its menu. All settings are now only in Claude's dictation panel.
- Claude's "can make mistakes" line is no longer hidden.

### 1.3 — 2026-12-08
- All settings are now also in Claude's dictation panel, under Language: Read aloud, Space dictation, Voice, Speed.
- New setting: Space dictation on/off.
- Voice can be set back to Claude's default voice.
- Fixed: the "Read aloud" switch no longer covers Claude's dictation panel.

### 1.2 — 2026-12-08
- No code changes. Version bump to test automatic updates in Tampermonkey.

### 1.1 — 2026-12-08
- Removed the Ctrl+M shortcut. Dictation now uses only the Space key.

### 1.0 — 2026-12-08
- First public release.
- Merges two earlier private scripts: auto read-aloud and Space-key dictation.
- Auto read-aloud of Claude's replies, only for messages sent in the current tab.
- "Read aloud: on/off" switch with a voice and speed menu (voice choice for Italian only).
- Click a message to read it from the beginning; click again to stop.
- Space twice starts dictation; Space during dictation stops it and sends the message.
- Starting dictation stops any reading in progress, so the microphone does not record Claude's voice.
- Works with the claude.ai interface in English and Italian.
