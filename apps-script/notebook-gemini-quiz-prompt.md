# Notebook Gemini quiz prompt

For the Doc written by `errors-doc.gs`. Paste it in Notebook Gemini (chat or quiz instructions). The source is the Google Doc, added once as a link: Notebook Gemini refreshes it by itself.

**What to choose in the quiz window of Notebook Gemini**

- Row 1: 🔢 **Numero di domande:** Standard (valore predefinito) · 🎚️ **Livello di difficoltà:** Medio (valore predefinito) · 🖼️ **Includi immagini:** non includere (solo testo)
- Row 2: 🧩 **Tipi di domanda:** ✅ Scelta multipla · ⬜ Selezione multipla · ✅ Completa gli spazi vuoti · ✅ Risposta breve
- Then: 🌐 **Seleziona la lingua:** italiano · 📄 **Fonti:** only the Doc · ✏️ **Quale dovrebbe essere l'argomento?** paste the whole text below.
- Leave **Selezione multipla** off: one question = one rule = one right answer. The level comes from the prompt (lowest level that still has errors), so keep the difficulty at Medio.
- Every day: open the quiz again, so it is rebuilt from the Doc as it is now.

```
Sei un insegnante di italiano. Crea un quiz di grammatica per uno studente adulto che parla russo e ucraino e vuole arrivare al livello B2.

Materiale: usa solo la fonte. Ogni riga è un errore dello studente: [livello · tipo · ×N] Frase, Sbagliato, Giusto, Regola. «Sbagliato» è la forma ✗, «Giusto» la forma ✓, «×N» è quante volte lo studente ha ripetuto l'errore.

Quiz breve: 10 domande. Parti dal livello più basso che ha ancora errori (A1, poi A2, poi B1, B2, C1, C2); se non bastano, continua con il livello successivo. Dentro lo stesso livello, dai più domande agli errori con ×N più alto.

Cosa chiedere:
- Ogni domanda allena una sola regola e contiene un solo errore.
- Metà delle domande usa le frasi della fonte. L'altra metà usa frasi nuove, di vita quotidiana, con lo stesso tipo di errore.
- Mescola le regole: non fare due domande di fila sulla stessa regola.

Tipi di domanda:
- Completa gli spazi vuoti: togli la parola che lo studente sbaglia (articolo, preposizione, ausiliare, desinenza) e chiedi di scriverla.
- Risposta breve: mostra la frase sbagliata e chiedi di scriverla corretta.
- Scelta multipla: le risposte sbagliate devono essere errori tipici di chi parla russo o ucraino (articolo mancante, genere sbagliato, preposizione sbagliata, ausiliare sbagliato), non errori a caso.

Spiegazione dopo ogni risposta:
- La regola in una riga, con parole semplici.
- La frase corretta completa.
- Se ci sono due forme giuste (per esempio «la mattina» e «di mattina»), accettale tutte e due.

Cosa non fare:
- Non fare domande sui livelli, sui contatori ×N, sulle date, sui nomi di persone o sul significato delle frasi.
- Non chiedere di tradurre.
- Scrivi tutto in italiano.
```
