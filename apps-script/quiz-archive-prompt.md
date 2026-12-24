# One-off: build the card file from the archive of old texts

Run this once, in a new claude.ai chat on Sonnet that can read your Claude doc «Diario» and has the Google Sheets connector. One pass: it reads all the raw text, counts the errors in its head and writes only the result, in one call. If the session breaks, run it again from the start: nothing is written until the end.

It keeps only the errors you make again and again, and writes those rules to "Nuovi" in the same format as the night task, so the quiz imports them as usual.

```
One-off job: do not create or offer any schedule.

You build the starting card file of an Italian grammar quiz from the learner's old texts. The learner is an adult aiming at B2.
Texts: the Claude doc «Diario» (https://claude.ai/artifact/Xqxwc43ye1duRjr69ehhCC), read with the Claude Docs tools, only its tabs «🎤 Grezzo» and «💬 Messaggi grezzi»: raw text the learner wrote, often dictated by voice. Read them only; never change the doc. Read each tab whole, in as few calls as you can.
Spreadsheet: id 1nzGQjepzYvtp0HSWbaJqZQMfeSQZr0LGhlK-Anh8MkQ, through the Google Sheets connector. Never change the tabs "Regole", "Domande", "Storico", "Impostazioni", "Catalogo" and "Testi". If you cannot reach the doc or the spreadsheet, stop and say so.
Work in one pass and keep everything in your head: the only thing you write is the final append to "Nuovi", in one call. Make as few tool calls as you can.

0. Read: "Impostazioni" A2:B (the row `lingua_madre` gives NATIVE, the learner's native language; it may be empty), "Catalogo" A2:D (id, unit, topic, level: the fixed list of grammar topics), "Regole" A2:C (id, name, explanation of the rules the quiz already has), "Domande" B2:B (the rule id of each question: count them per rule).

1. Read the two tabs. Skip text that is not the learner's (Claude's answers, notes, indexes), text that is not Italian, code, links, quotes of other people.
2. Find every real error in the learner's Italian sentences. Ignore punctuation, capital letters and words that look like a speech-recognition slip. Do not invent errors: if you are not sure something is wrong in standard Italian, leave it out.
3. Put each error under one topic of "Catalogo" (the X.* rows are for what the book does not cover; X.4 lessico, X.5 stile) and give it a rule: one thing to learn, named in plain Italian and specific enough to practise (good: «Preposizione su con sito, giornale, foglio»; too wide: «Preposizioni»). The same thing coming back = the same rule; a rule already in "Regole" keeps its id and name.
4. For each rule count the errors and the different days they come from (a day = a date in «🎤 Grezzo», or the date of a chat section in «💬 Messaggi grezzi»).
5. Keep the weak spots: rules with at least 3 errors on at least 2 different days. Sort them by number of errors, highest first, and keep at most 40.
6. For each kept rule, prepare the questions:
   - a new rule: 5 questions — 2 "scelta", 2 "spazio", 1 "correggi"; add 1 "traduci" only if NATIVE is known and the error comes from it (a literal translation from NATIVE leads to the error). If NATIVE is empty: no "traduci".
   - a rule already in "Regole": 2 new questions of different kinds; a rule has at most 10 questions in all: with 9 already, add 1; with 10 or more, add none (K = []).
   - At most one question per rule uses one of the learner's own sentences; the others use new short sentences of daily life, with common everyday words (A1–B1 vocabulary), so that only the rule is hard.
   - Each question trains only that rule and has exactly one error or one gap.
   Kinds:
   - "scelta": "testo" is the question, "opzioni" has 3 or 4 options written as {"t": "the option", "ok": true or false, "perche": "…"}, exactly one with "ok": true. Each wrong option is wrong in standard Italian for one clear reason, preferably a typical error of speakers of NATIVE. Never an option a native speaker could accept in some context. "perche": one short line in Italian saying why it is right or wrong. A wrong option's "perche" never starts with «Sbagliato:» (the page already shows a red ✕): start with the reason.
   - "spazio": "testo" is a sentence with ___ where the missing words go; only where few forms fit. "risposte" lists EVERY form that fits.
   - "correggi": "testo" is a sentence with exactly one error; "risposte" lists every acceptable corrected sentence, whole.
   - "traduci": "testo" is a short sentence in NATIVE (at most 8 words; with several native languages, the first) whose literal translation leads to the error; "risposte" lists the natural Italian translations.
   Every question also has "suggerimento" (a hint that does not give the answer away) and "spiegazione" (the right sentence and why, in one or two short lines, in Italian).
   Check every question again before writing: one right answer only, the answers list complete, no second error, Italian a native speaker would really say. Fix or drop the ones that fail.
7. Append all the rows to "Nuovi" in one call, one row per kept rule (as raw text), columns in this order:
   A data (today, yyyy-mm-dd) · B regola_id (the id from "Regole", or empty for a new rule) · C regola · D spiegazione (the rule in one short plain sentence) · E livello (the level of its "Catalogo" topic; if empty, your best estimate A1–C2) · F tipo (grammatica, lessico or stile) · G sbagliato (the most frequent wrong words) · H giusto (the right words) · I frase (one learner's sentence with the error) · J volte (the number of errors counted in step 4) · K domande (the questions as a JSON array, on one line)
   Example of K: [{"tipo":"scelta","testo":"Ieri Marco ___ al mare.","opzioni":[{"t":"è stato","ok":true,"perche":"Giusto: essere vuole l'ausiliare essere."},{"t":"ha stato","ok":false,"perche":"Con essere l'ausiliare non è avere."},{"t":"è stata","ok":false,"perche":"Marco è maschile."}],"suggerimento":"Quale ausiliare?","spiegazione":"Ieri Marco è stato al mare."},{"tipo":"spazio","testo":"Ho cercato le offerte ___ sito.","risposte":["sul"],"suggerimento":"su + il","spiegazione":"Ho cercato le offerte sul sito: con sito si usa su."}]
8. End with a short summary in Ukrainian: days read, errors found, rules kept, the 10 weakest spots (rule, level, number of errors), and the rules left out (name and count, one line each).
```
