# Quiz di italiano — how the whole system works

> **Update 2026-12-16: the backend moved to Cloudflare.** The server is now the Worker in [`worker/`](../worker) (https://quiz.qfortuna-quiz.workers.dev, data in D1, deployed by GitHub Actions on every push to `worker/`). The Lampo voice check uses Gemini there; the night preparation is still done by the Claude scheduled task, now over HTTP with [quiz-nightly-prompt-worker.md](quiz-nightly-prompt-worker.md) instead of the Google Sheet. `quiz.gs` and the Sheet stay as the old backend until switched off; the sections below describe it. Admin actions (import, counts, key test): GitHub Actions → "Quiz admin".

A personal Italian grammar quiz built from your own mistakes. You write to Claude in Italian as usual; every night Claude (Sonnet) finds your errors, files them under a fixed list of grammar topics and writes practice questions; every morning you answer 10 questions, chosen by spaced repetition (FSRS) and by level, lowest first. Nothing to look up, no book to open: 10–30 minutes a day.

## The parts

| Part | Where it lives | What it does |
| --- | --- | --- |
| Claude Lab (userscript) | Tampermonkey, on claude.ai | Sends the text of every message you send (4 words or more) to your Apps Script. Menu: Send text to quiz, Quiz URL, Quiz secret. |
| `quiz.gs` | Your Google Apps Script, deployed as a web app | The server: receives texts, imports new rules, picks today's questions, checks answers, schedules reviews with FSRS. JSON API for the page. |
| The spreadsheet | Your Google Drive, made by `setup` | The database (tabs below). |
| The night task | A Claude scheduled task, Sonnet, Google Sheets connector | Reads the day's texts, finds the errors, writes rules and questions to "Nuovi". Prompt: [quiz-nightly-prompt.md](quiz-nightly-prompt.md). |
| The quiz page | GitHub Pages: https://qfortuna.github.io/userscripts/quiz/ | What you use every day. Same page for everyone; your Apps Script URL and secret stay in your browser. |
| The catalogue | Tab "Catalogo", from [quiz-catalogo.csv](quiz-catalogo.csv) | The fixed list of 94 grammar topics with their CEFR level. Every rule is filed under one of them and takes its level. |

## One day

1. **Day.** You write to Claude. Claude Lab adds each message to the tab "Testi".
2. **Night (03:47).** The night task reads "Testi", "Regole", "Domande" and "Catalogo". For every real error it finds the topic in "Catalogo" and the rule (a known one, or a new one with a short specific name). A new rule gets 5–6 questions; a rule seen again gets 2 more, up to 10 in all. It appends one row per rule to "Nuovi", then empties "Testi".
3. **Morning.** You open the page. `quiz.gs` moves "Nuovi" into "Regole" and "Domande" and builds the session: at most 10 questions, one per rule, rules of the lowest level first (A1, then A2…), reviews before new rules.
4. **Answering.** Wrong or "Non lo so" = Again; right with the hint = Hard; right = Good; "Facile" = Easy. FSRS sets the next date: a rule comes back when the chance that you still remember it falls to 90%. A rule you remember for 30 days or more is "padroneggiata" and comes back only every few months. If you make the same error in chat again, it is back the next morning.

## The tabs

| Tab | Written by | Content |
| --- | --- | --- |
| Testi | Claude Lab | Raw messages waiting for the night task. |
| Nuovi | Night task | New rules and questions waiting to be imported. |
| Regole | quiz.gs | One row per rule: level, state, FSRS stability and difficulty, next date, counts. |
| Domande | quiz.gs | One row per question: kind, text, options or answers, hint, explanation, how often used. |
| Storico | quiz.gs | Every answer (date, rule, grade, stability before and after), to fit FSRS to you later. |
| Impostazioni | The page | `lingua_madre`: your native language(s), for the "traduci" questions. |
| Lampo | quiz.gs | Lampo sentences: rule, sentence in your language, its Italian translations, a mark on the ones you missed last time, and how many times in a row you said each right (3 = retired). |
| Catalogo | You, once | The topic list (import [quiz-catalogo.csv](quiz-catalogo.csv)). |

## Question kinds

- **scelta** — pick the right form among 3–4 options; each option says why it is right or wrong.
- **spazio** — fill the gap; every form that fits is accepted.
- **correggi** — the sentence has one error: write it corrected.
- **traduci** — translate a short sentence from your native language (only when the error comes from it).

Questions use short everyday sentences with common words, so that only the rule is hard; at most one per rule uses your own sentence.

## Setup (about 15 minutes, once)

1. [script.google.com](https://script.google.com) → New project → paste the whole [quiz.gs](quiz.gs).
2. Pick `setup` → **Run** → allow access. The log shows the **SECRET** and the link of your new spreadsheet.
3. **Deploy → New deployment** → Web app, run as: Me, access: Anyone → copy the URL that ends with `/exec` (never `/dev`).
4. In the spreadsheet: **File → Import → Upload** [quiz-catalogo.csv](quiz-catalogo.csv) → "Insert new sheet(s)" → rename the new tab **Catalogo**.
5. Open the [quiz page](https://qfortuna.github.io/userscripts/quiz/): paste the `/exec` URL, the secret and your native language. On the phone: browser menu → **Add to Home screen**.
6. Install [Tampermonkey](https://www.tampermonkey.net/) and [Claude Lab](https://raw.githubusercontent.com/QFortuna/userscripts/main/claude-talk-and-listen.user.js). On claude.ai, Tampermonkey menu: **Quiz URL** = the `/exec` URL, **Quiz secret** = the secret, **Send text to quiz** = on.
7. In Claude: **Scheduled tasks → New task**, daily at night, model Sonnet, connector **Google Sheets** on. Paste the prompt of [quiz-nightly-prompt.md](quiz-nightly-prompt.md) with your spreadsheet id instead of `SPREADSHEET_ID` (the part of its link between `/d/` and `/edit`).
8. Optional, once: if you have old texts, build the starting card file from them with [quiz-archive-prompt.md](quiz-archive-prompt.md) (a one-off Sonnet chat). It keeps only the errors repeated on several days: your weak spots.

**Updating `quiz.gs`:** automatic. Every push to `main` that changes `apps-script/quiz.gs` is published by the GitHub Action [deploy-apps-script.yml](../.github/workflows/deploy-apps-script.yml) (clasp) to the same web-app deployment: the `/exec` URL stays the same. Nothing to paste. (By hand, if ever: paste the code, then **Deploy → Manage deployments → edit → Version: New version → Deploy**.)

### Automatic deploy: one-time setup

1. Open [script.google.com/home/usersettings](https://script.google.com/home/usersettings) and switch **Google Apps Script API** on.
2. On your computer: `npm i -g @google/clasp`, then `clasp login`. A browser opens: allow access. This writes the file `~/.clasprc.json`.
3. In the repository: **Settings → Secrets and variables → Actions → New repository secret**. Create three:
   - `CLASPRC_JSON`: the whole content of `~/.clasprc.json` (it is a login: keep it secret).
   - `SCRIPT_ID`: Apps Script → Project Settings → **Script ID**.
   - `DEPLOYMENT_ID`: Apps Script → Deploy → Manage deployments → the **Deployment ID** of your web app (starts with `AKfycb…`; it is inside the `/exec` URL: `…/macros/s/<DEPLOYMENT_ID>/exec`).
4. Run it once: **Actions → Deploy Apps Script → Run workflow**.

The Action keeps the manifest (`appsscript.json`) that is already in your project and pushes only `quiz.gs`. `errors-doc.gs` is a separate project and is not touched.

## Lampo ⚡ (speaking)

The quiz builds knowledge; Lampo takes it to the tongue. It borrows the drill of Dmitry Petrov's «Polyglot» courses: one pattern, turned fast through tenses, persons, questions and negations, said aloud from your own language until it comes without thinking.

After the quiz (button ⚡ Lampo): a sentence in your language appears with a 7-second bar. Say it aloud in Italian. **Space** shows the Italian and the browser reads it; repeat it. **1** = I said it right, **2** = wrong: it comes back at the end. It drills today's rules, lowest level first, six sentences each picked at random, so they change from day to day; **⚡ Ancora** runs the same rules again. In "Le mie regole", **⚡ Lampo (n)** next to a rule drills only that rule with all its sentences, as in Petrov's lessons. A sentence you miss at the first try comes back at the end of the run, and it is remembered (column "sbagliata" of the tab Lampo): every next run starts with it, whatever rules are on, until you say it right at the first try. A sentence said right at the first try 3 times in a row retires (column "giuste"): it is not shown any more, and the night task writes a new one for its rule, so the 20 sentences never turn into a list learnt by heart. Nothing else is scheduled and nothing is graded by FSRS: it is practice. The sentences are in the tab "Lampo", written by the night task: 20 per rule, covering the pattern across tenses, persons, questions and negations; up to 15 rules a night are topped up to 20.

## Keyboard

On the quiz page: **1–9** picks an option, then **Enter** or **Space** goes to the next question. In a text box **Enter** checks the answer.

## Your control

On the page: **Ho ragione io** (your answer was right too: accepted from then on), **Domanda sbagliata** (drops the question), **Non era un errore** / **scartata** (drops the rule), **La so già** (moves the rule out of the daily queue). In the sheet you can change any level in "Catalogo" or "Regole" by hand.

## Privacy and cost

- Your texts and rules stay in your own Google Drive; the page keeps the URL and the secret only in your browser. Whoever has the secret can read your rules: do not share it, and if it leaks, delete the property `TOKEN` in the Apps Script project settings and run `setup` again.
- Everything runs on your Claude subscription and the free tier of Google Apps Script. The night task takes a few minutes of Sonnet a day.

## Ideas for later

- Lampo by voice recognition, once self-grading shows its limits.
- New kinds: **riordina** (put the words in order, by tapping: word order, pronoun position) and **trasforma** (change the sentence as asked, e.g. into the passato prossimo).
- A black-and-white theme on the GitHub page for e-ink readers.
- Read the questions aloud, to train listening and speaking.
- Fit the FSRS parameters to you from "Storico" after a few hundred answers.
- `setup` could create "Catalogo" itself.

## Lampo voice check (Gemini)

In Lampo, 🎤 Parla records you; the audio goes to `quiz.gs`, which asks Gemini for a verbatim transcript (mistakes kept), then compares it with the accepted Italian sentences and returns transcript, verdict and a short explanation. "Detto giusto" / "Sbagliato" stay as the manual grade.

One-time setup (works from a phone, in the Apps Script editor):
1. Project Settings (gear) → Script Properties → Add: `GEMINI_KEY` = your key from Google AI Studio. Models: `gemini-3.5-flash-lite`, then `gemini-3.1-flash-lite` if the first fails; `GEMINI_MODEL` forces one.
   Transcription: `ELEVEN_KEY` (ElevenLabs Scribe), else Gemini. `GROQ_KEY` may stay saved but is not used for transcription.
2. The new permission "connect to an external service" must be accepted once: in the editor pick the function `testGemini` → Run → Review permissions → Allow. Without this, the web app answers with a permission error.
The key is only in Script Properties, never on the public page.
