# Quiz di italiano — how the whole system works

A personal Italian grammar quiz built from your own mistakes. You write to Claude in Italian as usual; every night Claude (Sonnet) finds your errors, files them under a fixed list of grammar topics and writes practice questions; every morning you answer 10 questions, chosen by spaced repetition (FSRS) and by level, lowest first. Nothing to look up, no book to open: 10–30 minutes a day.

## The parts

| Part | Where it lives | What it does |
| --- | --- | --- |
| Claude Lab (userscript) | Tampermonkey, on claude.ai | Sends the text of every message you send (4 words or more) to the Worker. Menu: Send text to quiz, Quiz URL, Quiz secret. |
| The Worker (`worker/`) | Cloudflare Workers + D1, https://quiz.qfortuna-quiz.workers.dev | The server: receives texts, imports new rules, picks today's questions, checks answers, schedules reviews with FSRS, checks Lampo by voice. JSON API for the page and the night task. Deployed by GitHub Actions on every push to `worker/`. |
| The database | D1 (SQLite) of the Worker | The tables below. Every user table has a `user_id`. |
| The night task | A Claude scheduled task, Sonnet | Reads the day's texts through the Worker, finds the errors, writes rules and questions as new rows. Prompt: [quiz-nightly-prompt.md](quiz-nightly-prompt.md). |
| The quiz page | GitHub Pages, repository QFortuna/apps, folder fortuna/: https://qfortuna.github.io/apps/fortuna/ | What you use every day. Same page for everyone; your Apps Script URL and secret stay in your browser. |
| The catalogue | Tab "Catalogo", from [quiz-catalogo.csv](quiz-catalogo.csv) | The fixed list of 94 grammar topics with their CEFR level. Every rule is filed under one of them and takes its level. |

## One day

1. **Day.** You write to Claude. Claude Lab adds each message to the tab "Testi".
2. **Night (03:47).** The night task reads "Testi", "Regole", "Domande" and "Catalogo". For every real error it finds the topic in "Catalogo" and the rule (a known one, or a new one with a short specific name). A new rule gets 5–6 questions; a rule seen again gets 2 more, up to 10 in all. It appends one row per rule to "Nuovi", then empties "Testi".
3. **Morning.** You open the page. The Worker moves "nuovi" into "regole" and "domande" and builds the session: at most 10 questions, one per rule, rules of the lowest level first (A1, then A2…), reviews before new rules.
4. **Answering.** Wrong or "Non lo so" = Again; right with the hint = Hard; right = Good; "Facile" = Easy. FSRS sets the next date: a rule comes back when the chance that you still remember it falls to 90%. A rule you remember for 30 days or more is "padroneggiata" and comes back only every few months. If you make the same error in chat again, it is back the next morning.

## The tabs

| Tab | Written by | Content |
| --- | --- | --- |
| testi | Claude Lab | Raw messages waiting for the night task. |
| Nuovi | Night task | New rules and questions waiting to be imported. |
| Regole | Worker | One row per rule: level, state, FSRS stability and difficulty, next date, counts. |
| Domande | Worker | One row per question: kind, text, options or answers, hint, explanation, how often used. |
| Storico | Worker | Every answer (date, rule, grade, stability before and after), to fit FSRS to you later. |
| Impostazioni | The page | `lingua_madre`: your native language(s), for the "traduci" questions. |
| Lampo | Worker | Lampo sentences: rule, sentence in your language, its Italian translations, a mark on the ones you missed last time, and how many times in a row you said each right (3 = retired). |
| Catalogo | You, once | The topic list (import [quiz-catalogo.csv](quiz-catalogo.csv)). |

## Question kinds

- **scelta** — pick the right form among 3–4 options; each option says why it is right or wrong.
- **spazio** — fill the gap; every form that fits is accepted.
- **correggi** — the sentence has one error: write it corrected.
- **traduci** — translate a short sentence from your native language (only when the error comes from it).

Questions use short everyday sentences with common words, so that only the rule is hard; at most one per rule uses your own sentence.

## Setup (once)

1. Cloudflare: an API token (template "Edit Cloudflare Workers" + D1 Edit) and the Account ID.
2. GitHub repository secrets: `CLOUDFLARE_API_TOKEN`, `CLOUDFLARE_ACCOUNT_ID`, `QUIZ_TOKEN` (your quiz secret: any long random string), `ELEVEN_KEY`, `GEMINI_KEY_FREE1`, `GEMINI_KEY_FREE2` and `GEMINI_KEY_PAID` (the last two optional), plus `GOOGLE_CLIENT_ID` and `ALLOWED_EMAILS` for Google sign-in.
3. Push to `main` (or Actions → **Deploy quiz Worker** → Run workflow): it creates the D1 database and the tables, deploys the Worker, registers the workers.dev address and sets the secrets. `GEMINI_ACTIVE` in `worker/wrangler.toml` chooses which Gemini key goes first.
4. Fill the table `catalogo` once with [quiz-catalogo.csv](quiz-catalogo.csv) (the topic list).
5. Open the [quiz page](https://qfortuna.github.io/apps/fortuna/): Impostazioni → the Worker URL and the secret (or sign in with Google), and your native language. On the phone: browser menu → **Add to Home screen**.
6. Claude Lab (Tampermonkey menu on claude.ai): **Quiz URL** = the Worker URL, **Quiz secret** = the secret, **Send text to quiz** = on.
7. In Claude: **Scheduled tasks → New task**, daily at night, model Sonnet. Paste the prompt of [quiz-nightly-prompt.md](quiz-nightly-prompt.md) with your secret instead of `QUIZ_SECRET`. The task's cloud environment must allow the Worker host (network settings).
8. Optional, once: build the starting card file from old texts with [quiz-archive-prompt.md](quiz-archive-prompt.md).

Admin: Actions → **Quiz admin** → `conta` prints the number of rows of every table.

## Lampo ⚡ (speaking)

The quiz builds knowledge; Lampo takes it to the tongue. It borrows the drill of Dmitry Petrov's «Polyglot» courses: one pattern, turned fast through tenses, persons, questions and negations, said aloud from your own language until it comes without thinking.

After the quiz (button ⚡ Lampo): a sentence in your language appears with a 7-second bar. Say it aloud in Italian. **Space** shows the Italian and the browser reads it; repeat it. **1** = I said it right, **2** = wrong: it comes back at the end. It drills today's rules, lowest level first, six sentences each picked at random, so they change from day to day; **⚡ Ancora** runs the same rules again. In "Le mie regole", **⚡ Lampo (n)** next to a rule drills only that rule with all its sentences, as in Petrov's lessons. A sentence you miss at the first try comes back at the end of the run, and it is remembered (column "sbagliata" of the tab Lampo): every next run starts with it, whatever rules are on, until you say it right at the first try. A sentence said right at the first try 3 times in a row retires (column "giuste"): it is not shown any more, and the night task writes a new one for its rule, so the 20 sentences never turn into a list learnt by heart. Nothing else is scheduled and nothing is graded by FSRS: it is practice. The sentences are in the tab "Lampo", written by the night task: 20 per rule, covering the pattern across tenses, persons, questions and negations; up to 15 rules a night are topped up to 20.

## Keyboard

On the quiz page: **1–9** picks an option, then **Enter** or **Space** goes to the next question. In a text box **Enter** checks the answer.

## Your control

On the page: **Ho ragione io** (your answer was right too: accepted from then on), **Domanda sbagliata** (drops the question), **Non era un errore** / **scartata** (drops the rule), **La so già** (moves the rule out of the daily queue). In the sheet you can change any level in "Catalogo" or "Regole" by hand.

## Privacy and cost

- Your texts and rules are in the D1 database of your own Cloudflare account. Whoever has the secret can read your rules: do not share it. If it leaks, change the GitHub secret `QUIZ_TOKEN`, deploy, and enter the new one in the page and Claude Lab.
- Cloudflare Workers and D1 free tiers are enough for one person. The night task takes a few minutes of Sonnet a day; the voice check uses a few Gemini and ElevenLabs calls.

## Ideas for later

- Lampo by voice recognition, once self-grading shows its limits.
- New kinds: **riordina** (put the words in order, by tapping: word order, pronoun position) and **trasforma** (change the sentence as asked, e.g. into the passato prossimo).
- A black-and-white theme on the GitHub page for e-ink readers.
- Read the questions aloud, to train listening and speaking.
- Fit the FSRS parameters to you from "Storico" after a few hundred answers.
- `setup` could create "Catalogo" itself.

## Lampo voice check (Gemini)

In Lampo, 🎤 Parla records you; the audio goes to the Worker, which gets a verbatim transcript (ElevenLabs Scribe with `ELEVEN_KEY`, Gemini if it is missing), then asks Gemini (`gemini-3.5-flash-lite`, then `gemini-3.1-flash-lite`) to compare it with the accepted Italian sentences. You get transcript, verdict and a short explanation in Italian. "Detto giusto" / "Sbagliato" stay as the manual grade. Gemini is used only for this check: the questions and sentences are all prepared by Claude at night. The keys are Worker secrets, never on the public page.
