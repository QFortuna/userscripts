-- Multi-user ready: every user-owned table has user_id (single user 'u1' for now). catalogo is shared.
-- Idempotent: the deploy workflow runs this on every deploy. Same tabs as the old Google Sheet.
CREATE TABLE IF NOT EXISTS testi (id INTEGER PRIMARY KEY AUTOINCREMENT, user_id TEXT NOT NULL DEFAULT 'u1', data TEXT, testo TEXT);
CREATE TABLE IF NOT EXISTS nuovi (id INTEGER PRIMARY KEY AUTOINCREMENT, user_id TEXT NOT NULL DEFAULT 'u1', data TEXT, regola_id TEXT, regola TEXT, spiegazione TEXT, livello TEXT, tipo TEXT,
  sbagliato TEXT, giusto TEXT, frase TEXT, volte TEXT, domande TEXT, lampo TEXT);
CREATE TABLE IF NOT EXISTS regole (user_id TEXT NOT NULL DEFAULT 'u1', id TEXT, regola TEXT, spiegazione TEXT, livello TEXT, tipo TEXT, stato TEXT, casella TEXT, prossima TEXT,
  giuste TEXT, sbagliate TEXT, errori_in_chat TEXT, ultimo_errore TEXT, padroneggiata_il TEXT, tornata TEXT, esempio TEXT, stabilita TEXT, difficolta TEXT, ultimo_ripasso TEXT, PRIMARY KEY (user_id, id));
CREATE TABLE IF NOT EXISTS domande (user_id TEXT NOT NULL DEFAULT 'u1', id TEXT, regola_id TEXT, tipo TEXT, testo TEXT, opzioni TEXT, risposte TEXT, suggerimento TEXT, spiegazione TEXT, usata TEXT, ultima TEXT, PRIMARY KEY (user_id, id));
CREATE TABLE IF NOT EXISTS storico (id INTEGER PRIMARY KEY AUTOINCREMENT, user_id TEXT NOT NULL DEFAULT 'u1', data TEXT, regola_id TEXT, voto TEXT, giorni_trascorsi TEXT, stabilita_prima TEXT, stabilita_dopo TEXT, difficolta_dopo TEXT, fonte TEXT);
CREATE TABLE IF NOT EXISTS impostazioni (user_id TEXT NOT NULL DEFAULT 'u1', chiave TEXT, valore TEXT, PRIMARY KEY (user_id, chiave));
CREATE TABLE IF NOT EXISTS lampo (id INTEGER PRIMARY KEY AUTOINCREMENT, user_id TEXT NOT NULL DEFAULT 'u1', regola_id TEXT, nativo TEXT, italiano TEXT, sbagliata TEXT, giuste TEXT);
CREATE TABLE IF NOT EXISTS catalogo (id TEXT, unita TEXT, argomento TEXT, livello TEXT);
CREATE INDEX IF NOT EXISTS i_testi_u ON testi (user_id, id);
CREATE INDEX IF NOT EXISTS i_nuovi_u ON nuovi (user_id, id);
CREATE INDEX IF NOT EXISTS i_domande_r ON domande (user_id, regola_id);
CREATE INDEX IF NOT EXISTS i_lampo_u ON lampo (user_id, regola_id);
-- where the right option lands in multiple-choice questions (check that the shuffle is fair)
CREATE TABLE IF NOT EXISTS pos_log (id INTEGER PRIMARY KEY AUTOINCREMENT, user_id TEXT NOT NULL DEFAULT 'u1', data TEXT, domanda_id TEXT, n INTEGER, pos INTEGER, orig INTEGER, lunga INTEGER);
-- Claude Lab rhythm score, one row per dictated message: marks 0-100 and the raw measures (no audio, no text)
CREATE TABLE IF NOT EXISTS ritmo (id INTEGER PRIMARY KEY AUTOINCREMENT, user_id TEXT NOT NULL DEFAULT 'u1', data TEXT, totale INTEGER, velocita INTEGER, pause INTEGER, regolarita INTEGER, sillabe REAL, frase REAL, pausa REAL, salti REAL, secondi REAL);
CREATE INDEX IF NOT EXISTS i_ritmo_u ON ritmo (user_id, data);
-- rule -> square of the programme map (quiz/programma.json); diagnosi = '1' while the rule is a first check not answered yet
CREATE TABLE IF NOT EXISTS programma_link (user_id TEXT NOT NULL DEFAULT 'u1', regola_id TEXT, programma_id TEXT, diagnosi TEXT DEFAULT '', PRIMARY KEY (user_id, regola_id));
