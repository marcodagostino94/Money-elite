# Money Elite 14.2 — Buoni pasto

Aggiornamento dalla 14.1: **non serve eseguire SQL**.

- Dentro il conto: quantità disponibile coerente con il saldo ad oggi, indipendente dal mese e dal filtro NC dell'elenco movimenti.
- Nella lista conti: saldo euro e quantità accanto, ad esempio “472,00 € · 59 buoni disponibili”. Nascondendo il saldo si nasconde anche la quantità.
- Il calcolo usa il valore unitario impostato nel conto, non un valore fisso di 8 euro; per i vecchi conti senza valore usa il valore predefinito dell'app (8 euro).
- Correzione applicata anche agli aggiornamenti offline e alle copie locali precedenti.
- Nessuna modifica alle transazioni, ai saldi in euro, al database o alle altre sezioni.
- Un saldo non multiplo del valore unitario viene mostrato con quantità decimale, senza inventare buoni interi né nascondere eventuali saldi negativi.

Sostituisci i sorgenti su GitHub e fai commit come al solito, conservando configurazione locale e cartella .git. Attendi build e deploy; riapri l'app e verifica 14.2 in Informazioni.

Lo SQL V14.1 incluso è mantenuto solo per chi proviene da versioni precedenti: se la 14.1 funziona già, non va rieseguito per questa correzione.
