# Money Elite 14.5

Stesse funzionalità della 14.4.1, con numero di versione aggiornato e archivio ripulito.

## Aggiornamento

Sostituisci i sorgenti nel progetto GitHub e fai commit come al solito. Conserva la cartella `.git` e l'eventuale configurazione locale. La cartella `.github` inclusa è necessaria alla pubblicazione: su Mac puoi mostrarla con Cmd+Maiusc+Punto.
Attendi build e deploy, poi apri l'app online e verifica **14.5** in Informazioni; se necessario chiudila e riaprila dopo l'aggiornamento.

Non c'è una nuova SQL. Se hai già eseguito la SQL della 14.4 non devi ripeterla. Se provieni dalla 14.3, esegui prima `SQL_AGGIORNAMENTO_V14_4.sql`, inclusa soltanto per questo passaggio. Questo archivio aggiorna un'installazione esistente, non ricrea da zero il database.

## Funzioni conservate

- Apertura dai dati salvati, sincronizzazione in sottofondo e salvataggio locale delle nuove entrate, uscite e giroconti semplici. La prima apertura e il login richiedono Internet. Non cancellare i dati del sito con operazioni da sincronizzare.
- Verifica contabilizzazione, attivabile per conto: tutte le non contabilizzate in alto, contabilizzate del mese selezionato sotto. Nessun cambiamento allo stato delle transazioni.
- Nel dettaglio conto, saldo ad oggi e saldo di fine mese quando ci sono movimenti effettivi futuri; non include pianificate ancora da confermare.
- Etichetta Futura e sfondo azzurro leggero per movimenti con data successiva a oggi. Colori degli importi invariati; l'evidenziazione sparisce al raggiungimento della data.

## Pulizia dell'archivio

Esclusi vecchi LEGGIMI, SQL storica 14.1, modulo ChatGPT Auth non utilizzato, file generati, cache, dipendenze installate e output di compilazione. Conservati sorgenti, risorse grafiche utilizzate, configurazioni, lockfile, workflow GitHub e test di regressione.

Per sviluppo: `npm ci`; per verificare test e compilazione: `npm test`.
