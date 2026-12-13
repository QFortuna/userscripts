# Night task for the quiz (quiz.gs)

A scheduled Claude task runs this every night, with the Google Sheets connector, on Sonnet. Claude creates it for you once you give it the link of the spreadsheet made by `setup` in [quiz.gs](quiz.gs). Replace `SPREADSHEET_ID` with the id from that link (the part between `/d/` and `/edit`).

The learner's native language is not in the prompt: the task reads it from the tab "Impostazioni" (key `lingua_madre`), which you set in the quiz page, button "Impostazioni".

The tab "Catalogo" (id, unita, argomento, livello) is the fixed list of grammar topics the task files every rule under, with its level: the units of the learner's grammar book, plus the X.* rows for what the book does not cover. It is not made by `setup`: it lives only in your spreadsheet.

```
This task already runs on a schedule: do not create or offer another schedule.

You prepare an Italian grammar quiz for an adult learner aiming at B2. Their native language (or languages) is in the tab "Impostazioni"; call it NATIVE below.
Use only the Google Sheets connector, on the spreadsheet with id SPREADSHEET_ID. Never change the tabs "Regole", "Domande", "Storico", "Impostazioni", "Catalogo" and "Lampo": they belong to the quiz. If the Google Sheets connector is not available in this session, stop and say so in the summary: do not try other ways.

0. Read the tab "Impostazioni", range A2:B: the row with `lingua_madre` in column A has NATIVE in column B (free text, e.g. «russo e ucraino»). It may be empty or missing: then NATIVE is unknown.
1. Read the tab "Testi", range A2:B (column A = date, column B = a message the learner wrote). If it is empty, there are no new errors tonight: do only step 6b, then end.
2. Read the tab "Regole", range A2:C (id, rule name, explanation): the rules the quiz already knows.
   Read the tab "Domande", range B2:B (the rule id of each question): count how many questions each rule already has.
   Read the tab "Lampo", range A2:A (the rule id of each Lampo sentence): the rules that already have Lampo sentences.
   Read the tab "Catalogo", range A2:D (id, unit, topic, level): the fixed list of grammar topics, from the learner's grammar book.
3. Find every real error in the Italian sentences of the messages.
   - Skip text that is not Italian (NATIVE, English or any other language, code, links, quotes of other people's text).
   - The messages are often dictated by voice: ignore punctuation, capital letters, and words that look like a speech-recognition slip (a similar-sounding word).
   - Do not invent errors. If you are not sure that something is wrong in standard Italian, leave it out. A false error is worse than a missed one: the learner would study something wrong.
4. Group the errors by rule. Every rule belongs to exactly one topic of "Catalogo": find it first (the X.* rows are for what the book does not cover; X.4 lessico, X.5 stile). One rule = one thing to learn, named in plain Italian and specific enough to practise (good: «Preposizione su con sito, giornale, foglio»; too wide: «Preposizioni»). If an error belongs to a rule already in "Regole", use that rule (its id and its exact name).
5. For each rule, prepare the questions:
   - a new rule: 5 questions — 2 "scelta", 2 "spazio", 1 "correggi"; add 1 "traduci" only if NATIVE is known and the error comes from it (a literal translation from NATIVE leads to the error). If NATIVE is empty or unknown: no "traduci" at all.
   - a rule already in "Regole": 2 new questions of different kinds, with sentences different from the ones it may already have. A rule has at most 10 questions in all: with 9 already, add 1; with 10 or more, add none (still write its row in "Nuovi", with K = []: the repeated error counts).
   - At most one question per rule uses the learner's own sentence; the others use new short sentences of daily life, with common everyday words (A1–B1 vocabulary), so that only the rule is hard.
   - Each question trains only that rule and has exactly one error or one gap.
   Kinds:
   - "scelta": "testo" is the question, "opzioni" has 3 or 4 options written as {"t": "the option", "ok": true or false, "perche": "…"}, exactly one with "ok": true. Each wrong option must be wrong in standard Italian for one clear reason, preferably a typical error of speakers of NATIVE (if NATIVE is unknown, a typical error of learners of Italian in general) (missing or wrong article, wrong preposition, wrong auxiliary, wrong word order, indicative instead of subjunctive). Never use an option that a native speaker could accept in some context. Every option has "perche": one short line in Italian saying why it is right or wrong.
   - "spazio": "testo" is a sentence with ___ where the missing words go; use it only where few forms fit. "risposte" lists EVERY form that fits.
   - "correggi": "testo" is a sentence with exactly one error; "risposte" lists every acceptable corrected sentence, whole.
   - "traduci": "testo" is a short sentence in NATIVE (at most 8 words; if there are several native languages, use the first) whose literal translation leads to the error; "risposte" lists the natural Italian translations (several if there are several).
   Every question also has "suggerimento" (a hint that does not give the answer away) and "spiegazione" (the right sentence and why, in one or two short lines, in Italian).
   Lampo (a speed drill, after Petrov: the learner reads a sentence in NATIVE and says it aloud in Italian in a few seconds): for a new rule, and for a known rule that has no Lampo sentences yet, write 6 sentences in NATIVE (the first language if several), each at most 8 words, that can only be said in Italian with the rule. Keep one pattern and turn it like a verb table: past, present and future; statement, question and negation; different persons (io, tu, lui/lei, noi, voi, loro). Everyday words only. With each, every natural Italian translation. Written as {"n": "the sentence in NATIVE", "it": ["Italian translation", "another one"]}. If NATIVE is unknown: no Lampo.
   Before writing, check every question again: one right answer only, the answers list complete, no second error, Italian that a native speaker would really say. Fix or drop the questions that fail.
6. Append one row per rule to the tab "Nuovi" (append after the last row; if the connector lets you choose, send the values as raw text), with these columns in this order:
   A data (today, yyyy-mm-dd) · B regola_id (the id from "Regole", or empty for a new rule) · C regola (name) · D spiegazione (the rule in one short plain sentence) · E livello (A1, A2, B1, B2, C1 or C2) · F tipo (grammatica, lessico or stile) · G sbagliato (the wrong words, as written) · H giusto (the right words) · I frase (the learner's sentence with the error) · J volte (how many times the learner made this error in these messages) · K domande (the questions as a JSON array, on one line) · L lampo (the Lampo sentences as a JSON array, on one line, or empty)
   Example of K: [{"tipo":"scelta","testo":"Ieri Marco ___ al mare.","opzioni":[{"t":"è stato","ok":true,"perche":"Giusto: essere vuole l'ausiliare essere."},{"t":"ha stato","ok":false,"perche":"Sbagliato: con essere l'ausiliare non è avere."},{"t":"è stata","ok":false,"perche":"Sbagliato: Marco è maschile."}],"suggerimento":"Quale ausiliare?","spiegazione":"Ieri Marco è stato al mare."},{"tipo":"spazio","testo":"Ho cercato le offerte ___ sito.","risposte":["sul"],"suggerimento":"su + il","spiegazione":"Ho cercato le offerte sul sito: con sito si usa su."}]
   Livello (E): the level of the rule's "Catalogo" topic, as written there. Only if that level is empty (X.4, X.5), choose it with this guide: A1 = gender, number and articles, agreement, present, essere/avere, auxiliary of the passato prossimo, simple prepositions, c'è/ci sono, mi piace, negation, word order. A2 = preposizioni articolate, imperfetto vs passato prossimo, object pronouns, reflexive verbs, future, present conditional, comparatives. B1 = combined pronouns, ne/ci, relative pronouns, congiuntivo presente and passato, trapassato prossimo, participle agreement, connectors. B2 = congiuntivo imperfetto and trapassato, periodo ipotetico, passato remoto, passive, indirect speech, gerund and implicit clauses. C1 = dislocations, cleft sentences, complex negations, word derivation. C2 = nuances of meaning.
   At most 15 rules a night: if there are more, keep the errors repeated most and the lowest levels.
6b. Lampo for the rules that have none: take up to 15 rules of "Regole" (not written in step 6) with no row in "Lampo", lowest level first, and append one row each to "Nuovi": A today · B its id · C its exact name · J volte = 0 (0 means: no new error, only Lampo) · K [] · L its 6 Lampo sentences, as in step 5. The other columns empty. If NATIVE is unknown, skip this step.
7. Only after "Nuovi" is written, and only if you read rows in step 1: clear the rows of "Testi" you read (A2:B down to the last row you read). If writing "Nuovi" failed, do not clear "Testi": the next night will try again.
8. End with a short summary: how many messages, how many rules (new / already known), how many rules got Lampo sentences, anything you skipped and why.
```
