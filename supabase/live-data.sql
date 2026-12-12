-- ============================================================
-- SMILEAGE DENTAL — live data from Google Sheets.
-- Adds records.source_key so the daily sync (lib/sheet-sync.ts) can tell which
-- sheet rows it has already imported. Safe to re-run.
-- ============================================================
alter table records add column if not exists source_key text;
create unique index if not exists records_source_key_uniq on records (source_key) where source_key is not null;
notify pgrst, 'reload schema';
