# Money Elite 14.3 — Avvio offline

Non occorre eseguire SQL. Nessuna modifica allo schema o ai dati esistenti.

- Apertura dai dati già salvati sul dispositivo, con sincronizzazione in sottofondo.
- Attesa limitata per le richieste e il rinnovo della sessione: una rete che sembra connessa ma non risponde non blocca più il logo.
- Nuove entrate, uscite e giroconti semplici salvati prima sul dispositivo, anche con Internet, e poi inviati con identificativo stabile per evitare duplicati.
- Coda mantenuta fino al salvataggio della copia aggiornata dal server. Nuovo tentativo al ritorno della rete, quando si riapre l'app e ogni 30 secondi mentre è visibile.
- HTML, script e stili necessari all'avvio salvati insieme. Conservata la cache della versione precedente per le schermate già aperte.
- Modifiche, rimborsi, contabilizzazione e operazioni sulle pianificate richiedono ancora Internet. Un movimento in coda va prima sincronizzato.

## Aggiornamento e prova su iPhone

Pubblica i sorgenti come al solito, conservando configurazione e cartella Git. Attendi che build e deploy siano completati. Apri l'app con Internet, poi chiudila e riaprila e verifica **14.3** in Informazioni. Lascia terminare la sincronizzazione prima della prova.

Attiva modalità aereo e spegni anche il Wi-Fi; chiudi e riapri l'app. Deve aprirsi con i dati salvati. Inserisci una spesa di prova: deve apparire come da sincronizzare. Chiudi e riapri ancora offline per verificarne la persistenza. Riattiva Internet: la spesa deve sincronizzarsi una sola volta. Puoi poi eliminarla normalmente.

L'offline richiede almeno una precedente apertura online sullo stesso dispositivo, con sessione e dati salvati. Non cancellare dati del sito o disinstallare l'app mentre ci sono movimenti da sincronizzare. Il primo accesso e un nuovo login richiedono Internet.
