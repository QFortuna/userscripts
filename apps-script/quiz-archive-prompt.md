# One-off: build the card file from the archive of old texts

Run this once, in a new claude.ai chat on Sonnet that can read your Claude doc «Diario» and has the Google Sheets connector. It may need several runs: it writes as it goes and goes on where it stopped.

It reads every raw text of the doc, keeps only the errors you make again and again, and writes those rules to "Nuovi" in the same format as the night task, so the quiz imports them as usual.

```
One-off job: do not create or offer any schedule.

You build the starting card file of an Italian grammar quiz from the learner's old texts. The learner is an adult aiming at B2.
Texts: the Claude doc «Diario» (https://claude.ai/artifact/Xqxwc43ye1duRjr69ehhCC), read with the Claude Docs tools, only its tabs «🎤 Grezzo» and «💬 Messaggi grezzi»: raw text the learner wrote, often dictated by voice. Read them only; never change the doc.
A piece = one day in «🎤 Grezzo» (the text under one date) or one chat section in «💬 Messaggi grezzi» (the messages under one heading). Name a piece like «Grezzo 2026-10-15» or «Messaggi: <the heading>».
Spreadsheet: id 1nzGQjepzYvtp0HSWbaJqZQMfeSQZr0LGhlK-Anh8MkQ, through the Google Sheets connector. Never change the tabs "Regole", "Domande", "Storico", "Impostazioni", "Catalogo" and "Testi". If you cannot reach the doc or the spreadsheet, stop and say so.

0. Read: "Impostazioni" A2:B (the row `lingua_madre` gives NATIVE, the learner's native language; it may be empty), "Catalogo" A2:D (id, unit, topic, level: the fixed list of grammar topics), "Regole" A2:C (id, name, explanation of the rules the quiz already has), "Domande" B2:B (the rule id of each question: count them per rule).

PASS 1 — collect the errors (it may take several runs)
1. If the tab "Archivio" does not exist, create it, with this header in row 1: pezzo · data · catalogo_id · regola · sbagliato · giusto · frase.
2. List every piece of the two tabs. A piece is done if column A of "Archivio" has a row with that piece's name and regola «(fine pezzo)»: skip it. Skip text that is not the learner's (Claude's answers, notes, indexes).
3. For each piece not done, oldest first:
   - Find every real error in its Italian sentences. Skip text that is not Italian, code, links, quotes of other people. Ignore punctuation, capital letters and words that look like a speech-recognition slip. Do not invent errors: if you are not sure something is wrong in standard Italian, leave it out.
   - Put each error under one topic of "Catalogo" (the X.* rows are for what the book does not cover; X.4 lessico, X.5 stile) and give it a rule: one thing to learn, named in plain Italian and specific enough to practise (good: «Preposizione su con sito, giornale, foglio»; too wide: «Preposizioni»). Use the same rule name every time the same thing comes back, and the name from "Regole" if the rule is already there.
   - Append one row per error to "Archivio" (as raw text): piece name · its date (yyyy-mm-dd) if it has one, else empty · catalogo_id · regola · the wrong words · the right words · the learner's sentence.
   - Then append the row: piece name · · · «(fine pezzo)». Write after each piece, so that nothing is lost if the run stops.
4. If you cannot finish every piece in this run, stop after a finished piece and say how many are left: the learner will start you again.

PASS 2 — only when every piece has its «(fine pezzo)» row
5. Read "Archivio". Group its rows by regola. For each rule count the errors and the different days they come from.
6. Keep the weak spots: rules with at least 3 errors on at least 2 different days. Sort them by number of errors, highest first, and keep at most 40. The others stay in "Archivio" only.
7. For each kept rule, prepare the questions:
   - a new rule: 5 questions — 2 "scelta", 2 "spazio", 1 "correggi"; add 1 "traduci" only if NATIVE is known and the error comes from it (a literal translation from NATIVE leads to the error). If NATIVE is empty: no "traduci".
   - a rule already in "Regole": 2 new questions of different kinds; a rule has at most 10 questions in all: with 9 already, add 1; with 10 or more, add none (K = []).
   - At most one question per rule uses one of the learner's own sentences; the others use new short sentences of daily life, with common everyday words (A1–B1 vocabulary), so that only the rule is hard.
   - Each question trains only that rule and has exactly one error or one gap.
   Kinds:
   - "scelta": "testo" is the question, "opzioni" has 3 or 4 options written as {"t": "the option", "ok": true or false, "perche": "…"}, exactly one with "ok": true. Each wrong option is wrong in standard Italian for one clear reason, preferably a typical error of speakers of NATIVE. Never an option a native speaker could accept in some context. "perche": one short line in Italian saying why it is right or wrong.
   - "spazio": "testo" is a sentence with ___ where the missing words go; only where few forms fit. "risposte" lists EVERY form that fits.
   - "correggi": "testo" is a sentence with exactly one error; "risposte" lists every acceptable corrected sentence, whole.
   - "traduci": "testo" is a short sentence in NATIVE (at most 8 words; with several native languages, the first) whose literal translation leads to the error; "risposte" lists the natural Italian translations.
   Every question also has "suggerimento" (a hint that does not give the answer away) and "spiegazione" (the right sentence and why, in one or two short lines, in Italian).
   Check every question again before writing: one right answer only, the answers list complete, no second error, Italian a native speaker would really say. Fix or drop the ones that fail.
8. Append one row per kept rule to "Nuovi" (as raw text), columns in this order:
   A data (today, yyyy-mm-dd) · B regola_id (the id from "Regole", or empty for a new rule) · C regola · D spiegazione (the rule in one short plain sentence) · E livello (the level of its "Catalogo" topic; if empty, your best estimate A1–C2) · F tipo (grammatica, lessico or stile) · G sbagliato (the most frequent wrong words) · H giusto (the right words) · I frase (one learner's sentence with the error) · J volte (the number of errors counted in step 5) · K domande (the questions as a JSON array, on one line)
   Example of K: [{"tipo":"scelta","testo":"Ieri Marco ___ al mare.","opzioni":[{"t":"è stato","ok":true,"perche":"Giusto: essere vuole l'ausiliare essere."},{"t":"ha stato","ok":false,"perche":"Sbagliato: con essere l'ausiliare non è avere."},{"t":"è stata","ok":false,"perche":"Sbagliato: Marco è maschile."}],"suggerimento":"Quale ausiliare?","spiegazione":"Ieri Marco è stato al mare."},{"tipo":"spazio","testo":"Ho cercato le offerte ___ sito.","risposte":["sul"],"suggerimento":"su + il","spiegazione":"Ho cercato le offerte sul sito: con sito si usa su."}]
9. End with a short summary in Ukrainian: pieces read, errors found, rules kept, the 10 weakest spots (rule, level, number of errors), rules left out.
```
