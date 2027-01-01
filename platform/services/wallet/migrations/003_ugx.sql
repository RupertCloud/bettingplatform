-- Adds the Uganda shilling. Additive only: no existing balance changes currency.
ALTER TABLE accounts DROP CONSTRAINT accounts_currency_check;
ALTER TABLE accounts ADD CONSTRAINT accounts_currency_check CHECK (currency IN ('XAF', 'EUR', 'USD', 'UGX'));
ALTER TABLE adjustment_requests DROP CONSTRAINT adjustment_requests_currency_check;
ALTER TABLE adjustment_requests ADD CONSTRAINT adjustment_requests_currency_check CHECK (currency IN ('XAF', 'EUR', 'USD', 'UGX'));
