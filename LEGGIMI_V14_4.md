# Money Elite 14.4 — Visualizzazione dei conti

## Aggiornamento

1. In Supabase, SQL Editor, esegui il contenuto di `SQL_AGGIORNAMENTO_V14_4.sql`.
   Aggiunge soltanto `verify_accounting` ai conti, inizialmente disattivata.
   Non modifica transazioni, importi, conferme, permessi o regole di sicurezza.
2. Pubblica i nuovi sorgenti su GitHub come al solito, conservando configurazione e cartella Git.
3. Dopo build e deploy apri online, chiudi e riapri e verifica la versione 14.4 in Informazioni.

## Verifica contabilizzazione

In creazione/modifica di qualsiasi conto operativo compare la spunta **Verifica contabilizzazione**.
Con la spunta attiva, nel dettaglio del conto:
- sopra: tutte le non contabilizzate di quel conto, di tutti i mesi;
- sotto un separatore: contabilizzate del mese selezionato;
- ogni gruppo è ordinato dalla data più recente alla più vecchia;
- NC nasconde il gruppo contabilizzate;
- contabilizzare un movimento lo sposta nel gruppo del suo mese, senza cambiarne la data.

Senza la spunta resta l'elenco mensile unico. Non cambia la schermata generale Transazioni.
La preferenza è salvata nel conto e sincronizzata sugli altri dispositivi; è inclusa anche nella copia offline.

## Saldi nel dettaglio del conto

**Saldo ad oggi**: importo iniziale più movimenti effettivi fino a oggi, contabilizzati e non.
**Saldo al [fine del mese selezionato]**: saldo comprendente anche i movimenti effettivi futuri fino a quella data.
Il secondo saldo compare solo quando ci sono movimenti futuri da includere.
Sono escluse le pianificate non ancora confermate e le spese della carta di credito (il rimborso carta invece conta).
Le entrate, uscite e i giroconti sono considerati nel verso e nella valuta del conto visualizzato.

Questi due indicatori sono una visualizzazione del dettaglio conto: non cambiano la logica dei totali della dashboard, dei report o del patrimonio, né confermano o contabilizzano automaticamente alcun movimento.
Restano incluse le correzioni offline della versione 14.3.

## Verifica pratica

Attiva la spunta su un conto con una transazione non contabilizzata del mese precedente: deve rimanere in alto anche cambiando mese. Contabilizzala e verifica che compaia nel suo mese.
Inserisci una transazione effettiva con data tra tre giorni: non deve cambiare il saldo ad oggi nel dettaglio, ma deve cambiare il saldo di fine mese (se la data rientra in quel mese).
