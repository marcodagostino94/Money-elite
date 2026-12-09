-- Preferenza di visualizzazione per conto. Nessuna transazione viene modificata.
begin;
alter table public.accounts
  add column if not exists verify_accounting boolean not null default false;
commit;
