-- Tes katalog (BSD §13 #1 sampai #9), otomatis mencakup objek baru di skema aplikasi.
begin;
select plan(57);

-- #1 RLS ENABLE + FORCE di semua tabel app/audit kecuali app.settings.
select is_empty($$
  select n.nspname || '.' || c.relname from pg_class c join pg_namespace n on n.oid = c.relnamespace
  where n.nspname in ('app', 'audit') and c.relkind in ('r', 'p') and c.relname <> 'settings'
    and not (c.relrowsecurity and c.relforcerowsecurity) $$,
  'RLS aktif dan dipaksa di semua tabel app/audit');
select ok((select count(*) from pg_class c join pg_namespace n on n.oid = c.relnamespace
           where n.nspname in ('app', 'audit') and c.relkind = 'r' and c.relforcerowsecurity) >= 14,
          'tabel S4 dan S5 ikut terperiksa (>= 14 tabel ber-RLS)');

-- #2 Tidak ada fungsi yang bisa dieksekusi PUBLIC.
select is_empty($$
  select p.oid::regprocedure::text from pg_proc p join pg_namespace n on n.oid = p.pronamespace,
       aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a
  where n.nspname in ('app', 'api', 'private', 'jobs', 'audit') and a.grantee = 0 $$,
  'tanpa EXECUTE untuk PUBLIC');

-- #3 search_path dipatok kosong; DEFINER tanpa tabel sementara.
select is_empty($$
  select p.oid::regprocedure::text from pg_proc p join pg_namespace n on n.oid = p.pronamespace
  where n.nspname in ('app', 'api', 'private', 'jobs', 'audit')
    and (p.proconfig is null or not ('search_path=""' = any (p.proconfig))) $$,
  'search_path="" di semua fungsi');
select is_empty($$
  select p.oid::regprocedure::text from pg_proc p join pg_namespace n on n.oid = p.pronamespace
  where n.nspname in ('app', 'api', 'private', 'jobs', 'audit', 'auth')
    and p.prosecdef and p.prosrc ~* 'create\s+(temp|temporary)\s' $$,
  'DEFINER tanpa create temp table');

-- #4 Tanpa current_date/localtimestamp (jam selalu app.now()/app.today()).
select is_empty($$
  select p.oid::regprocedure::text from pg_proc p join pg_namespace n on n.oid = p.pronamespace
  where n.nspname in ('app', 'api', 'private', 'jobs', 'audit')
    and p.prosrc ~* 'current_date|localtimestamp' $$,
  'tanpa current_date/localtimestamp');

-- #5 Daftar tertutup DEFINER.
select set_eq($$
  select n.nspname || '.' || p.proname from pg_proc p join pg_namespace n on n.oid = p.pronamespace
  where p.prosecdef and n.nspname = 'app' $$,
  array['app.my_space_ids', 'app.space_roster', 'app.review_together_since', 'app.review_sendiri_mode'],
  'DEFINER baca di app = my_space_ids, space_roster, review_together_since (0170, hanya waktu gabung dan penanda mode Sendiri)');
select is_empty($$
  select p.oid::regprocedure::text from pg_proc p join pg_namespace n on n.oid = p.pronamespace
  where n.nspname = 'api' and p.prosecdef and p.proowner <> 'dompetku_api'::regrole $$,
  'semua fungsi api.* DEFINER milik dompetku_api');
select set_eq($$
  select p.proname from pg_proc p join pg_namespace n on n.oid = p.pronamespace
  where n.nspname = 'api' and p.prosecdef $$,
  array['bootstrap_owner', 'create_invitation', 'revoke_invitation', 'resend_invitation',
        'invitation_peek', 'decline_invitation', 'accept_invitation', 'list_invitations',
        'create_account', 'create_entry', 'create_transfer', 'update_entry', 'void_entry',
        'restore_entry', 'purge_entry', 'reconcile_balance', 'archive_account',
        'create_category', 'update_category', 'archive_category', 'mark_no_spend_day',
        'create_reimbursement', 'set_talangan_kas', 'update_user_settings', 'update_profile_name', 'create_beta_invite', 'revoke_beta_invite', 'resend_beta_invite', 'beta_invite_peek', 'redeem_beta_invite', 'admin_signup_overview', 'admin_list_signup_invites', 'admin_waitlist', 'create_waitlist_invite', 'admin_set_signup_mode', 'admin_set_max_accounts', 'payday_rule_info', 'set_payday_rule', 'request_account_deletion', 'cancel_account_deletion', 'leave_shared', 'remove_partner', 'join_partner', 'ack_separation_notice', 'move_entry_to_space', 'create_bill', 'update_bill', 'archive_bill',
        'post_bill_occurrence', 'skip_bill_occurrence', 'unskip_bill_occurrence', 'set_budget', 'set_mapped_budget',
        'delete_budget', 'copy_budgets', 'wa_create_link_code', 'wa_confirm_link',
        'wa_resolve_sender', 'wa_unlink', 'create_contact', 'rename_contact', 'archive_contact',
        'create_debt', 'update_debt_info', 'pay_debt', 'void_debt', 'restore_debt',
        'create_split', 'void_split', 'restore_split', 'settle_split', 'void_settlement',
        'receive_settlement', 'void_receipt', 'create_goal', 'update_goal', 'complete_goal', 'archive_goal',
        'restore_goal', 'set_goal_shares', 'stop_goal_shares', 'revalue_asset', 'buy_stock', 'sell_stock', 'open_stock_holding', 'void_stock_trade',
        'restore_stock_trade', 'set_stock_price', 'preview_sell', 'create_trip', 'update_trip', 'archive_trip',
        'restore_trip', 'set_entries_trip', 'dismiss_subscription', 'consume_ai_quota',
        'add_entry_attachment', 'delete_entry_attachment', 'request_price_refresh',
        'rate_limit_consume', 'rate_limit_release', 'update_wa_reminder_prefs', 'wa_outbox_claim',
        'wa_outbox_finish', 'update_reminder_prefs', 'update_reminder_channel_pref',
        'dismiss_in_app_reminder', 'reminder_claim', 'reminder_finish', 'propose_agreement', 'approve_agreement',
        'commit_csv_import', 'void_csv_import', 'csv_import_plan'],
  'daftar fungsi api DEFINER (tulis S4 + S5 + S6 + S7 + S9 tagihan + anggaran, invitation_peek, list_invitations, WA, utang S11, patungan S12, tujuan S13, aset dan saham S14, trip S15 + penanda entri)');
-- Fungsi baca api.* INVOKER (RLS tetap berlaku), milik owner, EXECUTE untuk web.
select set_eq($$
  select p.proname from pg_proc p join pg_namespace n on n.oid = p.pronamespace
  where n.nspname = 'api' and not p.prosecdef and p.provolatile = 's' $$,
  array['period_summary', 'month_summary', 'safe_to_spend', 'net_worth', 'activity_feed',
        'trash_list', 'suggest_categories', 'open_reimbursables', 'kas_overview', 'shared_activity',
        'member_contributions', 'pay_period', 'bill_list', 'bills_due', 'budget_progress',
        'budget_overview', 'spend_pace', 'category_summary', 'period_trend', 'excluded_summary',
        'wa_default_account', 'wa_last_cancellable', 'list_contacts', 'list_debts', 'debt_detail',
        'debt_totals', 'trading_overview', 'shared_balances', 'split_history', 'list_goals', 'goal_for_account',
        'goal_shares', 'preview_goal_shares', 'asset_overview', 'stock_overview', 'list_trips', 'trip_overview', 'trip_breakdown', 'trip_candidates',
        'cashflow_calendar', 'detect_subscriptions', 'ai_quota', 'get_user_settings', 'get_account_closure',
        'list_entry_attachments', 'get_entry_attachment', 'price_refresh_status',
        'get_wa_reminder_prefs', 'wa_reminder_bills', 'get_reminder_prefs', 'list_in_app_reminders', 'hidden_in_app_reminders',
        'review_money', 'review_category_changes', 'space_agreement', 'review_prompt', 'shared_money_change', 'leave_overview', 'list_archives', 'separation_notices',
        'list_csv_imports', 'find_csv_import_by_hash', 'household_features'],
  'daftar fungsi baca api INVOKER (S5, S6, S7, S8, S9 termasuk Laporan, WA, utang S11, kartu utang, modal trading, patungan S12, tujuan S13, aset S14, trip S15)');
select is_empty($$
  select p.oid::regprocedure::text from pg_proc p join pg_namespace n on n.oid = p.pronamespace
  where n.nspname = 'api' and not p.prosecdef and p.proowner <> 'dompetku_owner'::regrole $$,
  'fungsi baca api INVOKER milik dompetku_owner (own_api_functions hanya memindah DEFINER)');
-- Pengecualian tertutup (0123): dedupe pesan WA menulis app.wa_messages di bawah policy `own`
-- web (pola app.product_events), bukan lewat DEFINER.
select set_eq($$
  select p.proname from pg_proc p join pg_namespace n on n.oid = p.pronamespace
  where n.nspname = 'api' and not p.prosecdef and p.provolatile <> 's' $$,
  array['wa_claim_message', 'wa_finish_message', 'export_entries'],
  'fungsi api INVOKER hanya baca (STABLE), kecuali tulis pesan WA dan ekspor (audit event export)');
select set_eq($$
  select n.nspname || '.' || p.proname from pg_proc p join pg_namespace n on n.oid = p.pronamespace
  where p.prosecdef and p.proowner = 'dompetku_owner'::regrole
    and n.nspname in ('app', 'api', 'private', 'jobs', 'audit', 'auth') $$,
  array['app.my_space_ids', 'app.space_roster', 'app.review_together_since', 'app.review_sendiri_mode', 'audit.log',
        'jobs.purge_audit', 'jobs.purge_unfinished_users', 'jobs.purge_voided',
        'jobs.purge_idempotency', 'jobs.purge_wa_messages', 'jobs.purge_beta_invites', 'jobs.purge_beta_waitlist',
        'private.provision_user', 'private.tg_space_member_guard', 'private.tg_user_admission',
        'private.purge_entries', 'private.assert_entry_shape', 'private.assert_space_transfer_pair',
        'private.tg_entry_shape', 'private.tg_category_depth', 'private.tg_obligation_xor',
        'private.materialize_bill', 'jobs.materialize_bills', 'private.wa_audit',
        'private.tg_budget_tree', 'private.tg_budget_cascade', 'private.tg_split_guard',
        'private.tg_member_leave_guard', 'private.discard_empty_shared', 'private.tg_space_archived_guard', 'private.tg_space_close_guard', 'private.space_has_content', 'private.is_closing', 'private.revoke_closing_invites', 'private.waitlist_for_admin', 'private.waitlist_seats', 'private.new_shared_space', 'private.join_partner', 'private.separate_shared', 'private.separation_mail', 'private.tg_asset_ledger', 'private.tg_stock_guard',
        'jobs.price_targets', 'jobs.price_ingest', 'jobs.price_request_claim', 'jobs.price_request_finish', 'jobs.price_request_pending',
        'private.tg_nw_dirty', 'jobs.net_worth_snapshot',
        'jobs.wa_enqueue_reminders', 'jobs.wa_outbox_check',
        'private.bump_reminder_metric', 'jobs.enqueue_bill_h1_reminders',
        'jobs.dispatch_in_app_reminders', 'jobs.purge_reminder_deliveries',
        'jobs.purge_closed_accounts', 'private.purge_personal_space', 'private.purge_space_rows', 'private.purge_dead_shared', 'private.closure_audit', 'private.is_owner_account',
        'private.is_service_admin', 'private.live_account_count', 'private.signup_cap', 'private.wa_enabled_for_user',
        'private.signup_mode', 'private.reserved_seats', 'private.user_email', 'private.write_setting', 'private.email_registered', 'private.admin_audit', 'private.may_set_payday',
        'private.price_feed_enabled_for_space', 'private.tg_wa_link_code_gate', 'private.tg_wa_outbox_gate', 'private.tg_stock_price_gate'],
  'DEFINER milik dompetku_owner = daftar tertutup S4 + S5 + S9 (trigger kewajiban, materialisasi tagihan) + audit WA + trigger pohon anggaran S10 + penjaga patungan S12 + penjaga ledger aset dan saham S14 + fungsi job harga + hari kotor dan snapshot kekayaan');
-- S6: kategori awal ruang = DEFINER milik dompetku_api (NOBYPASSRLS, tunduk member_write).
select set_eq($$
  select n.nspname || '.' || p.proname from pg_proc p join pg_namespace n on n.oid = p.pronamespace
  where p.prosecdef and p.proowner = 'dompetku_api'::regrole
    and n.nspname in ('app', 'private', 'jobs', 'audit', 'auth') $$,
  array['private.seed_categories', 'private.tg_seed_categories'],
  'DEFINER milik dompetku_api di luar api = daftar tertutup S6 (kategori awal)');
select set_eq($$
  select n.nspname || '.' || p.proname from pg_proc p join pg_namespace n on n.oid = p.pronamespace
  where p.proowner = 'dompetku_auditor'::regrole $$,
  array['private.dq_run', 'jobs.dq_reconcile'], 'fungsi milik dompetku_auditor = dq_run, dq_reconcile');
select is((select p.proowner::regrole::text from pg_proc p join pg_namespace n on n.oid = p.pronamespace
           where n.nspname = 'private' and p.proname = 'require_user'),
          'dompetku_api', 'private.require_user milik dompetku_api (own_api_functions)');

-- #6 Matriks hak tabel (app, audit, auth, jobs) per role aplikasi. Tabel baru wajib masuk sini.
select set_eq($$
  select r.rolname, n.nspname || '.' || c.relname, p.priv
  from pg_class c join pg_namespace n on n.oid = c.relnamespace
  cross join (values ('dompetku_web'), ('dompetku_api'), ('dompetku_worker'), ('dompetku_auditor')) r (rolname)
  cross join (values ('SELECT'), ('INSERT'), ('UPDATE'), ('DELETE'), ('TRUNCATE'), ('REFERENCES'),
                     ('TRIGGER')) p (priv)
  where n.nspname in ('app', 'audit', 'auth', 'jobs') and c.relkind in ('r', 'p', 'v', 'm')
    and has_table_privilege(r.rolname, c.oid, p.priv) $$,
  $$ values
    ('dompetku_web', 'app.settings', 'SELECT'),
    ('dompetku_web', 'app.households', 'SELECT'),
    ('dompetku_web', 'app.spaces', 'SELECT'),
    ('dompetku_web', 'app.space_members', 'SELECT'),
    ('dompetku_web', 'app.profiles', 'SELECT'),
    ('dompetku_web', 'app.product_events', 'SELECT'),
    ('dompetku_web', 'app.product_events', 'INSERT'),
    ('dompetku_web', 'audit.events', 'SELECT'),
    ('dompetku_web', 'auth.user', 'SELECT'),
    ('dompetku_web', 'auth.user', 'INSERT'),
    ('dompetku_web', 'auth.user', 'UPDATE'),
    ('dompetku_web', 'auth.user', 'DELETE'),
    ('dompetku_web', 'auth.recovery_codes', 'SELECT'),
    ('dompetku_web', 'auth.recovery_codes', 'INSERT'),
    ('dompetku_web', 'auth.recovery_codes', 'UPDATE'),
    ('dompetku_web', 'auth.recovery_codes', 'DELETE'),
    ('dompetku_web', 'auth.session', 'SELECT'),
    ('dompetku_web', 'auth.session', 'INSERT'),
    ('dompetku_web', 'auth.session', 'UPDATE'),
    ('dompetku_web', 'auth.session', 'DELETE'),
    ('dompetku_web', 'auth.account', 'SELECT'),
    ('dompetku_web', 'auth.account', 'INSERT'),
    ('dompetku_web', 'auth.account', 'UPDATE'),
    ('dompetku_web', 'auth.account', 'DELETE'),
    ('dompetku_web', 'auth.verification', 'SELECT'),
    ('dompetku_web', 'auth.verification', 'INSERT'),
    ('dompetku_web', 'auth.verification', 'UPDATE'),
    ('dompetku_web', 'auth.verification', 'DELETE'),
    ('dompetku_web', 'auth.twoFactor', 'SELECT'),
    ('dompetku_web', 'auth.twoFactor', 'INSERT'),
    ('dompetku_web', 'auth.twoFactor', 'UPDATE'),
    ('dompetku_web', 'auth.twoFactor', 'DELETE'),
    ('dompetku_web', 'auth.passkey', 'SELECT'),
    ('dompetku_web', 'auth.passkey', 'INSERT'),
    ('dompetku_web', 'auth.passkey', 'UPDATE'),
    ('dompetku_web', 'auth.passkey', 'DELETE'),
    ('dompetku_web', 'auth.login_throttle', 'SELECT'),
    ('dompetku_web', 'auth.login_throttle', 'INSERT'),
    ('dompetku_web', 'auth.login_throttle', 'UPDATE'),
    ('dompetku_web', 'auth.login_throttle', 'DELETE'),
    ('dompetku_api', 'app.settings', 'SELECT'),
    ('dompetku_api', 'app.households', 'SELECT'),
    ('dompetku_api', 'app.spaces', 'SELECT'),
    ('dompetku_api', 'app.space_members', 'SELECT'),
    ('dompetku_api', 'app.profiles', 'SELECT'),
    ('dompetku_api', 'app.profiles', 'UPDATE'),
    ('dompetku_api', 'app.invitations', 'SELECT'),
    ('dompetku_api', 'app.invitations', 'INSERT'),
    ('dompetku_api', 'app.invitations', 'UPDATE'),
    ('dompetku_api', 'app.idempotency_keys', 'SELECT'),
    ('dompetku_api', 'app.idempotency_keys', 'INSERT'),
    ('dompetku_api', 'app.idempotency_keys', 'UPDATE'),
    ('dompetku_worker', 'app.settings', 'SELECT'),
    ('dompetku_auditor', 'app.settings', 'SELECT'),
    ('dompetku_auditor', 'app.households', 'SELECT'),
    ('dompetku_auditor', 'app.spaces', 'SELECT'),
    ('dompetku_auditor', 'app.space_members', 'SELECT'),
    ('dompetku_auditor', 'app.profiles', 'SELECT'),
    ('dompetku_auditor', 'app.idempotency_keys', 'SELECT'),
    ('dompetku_auditor', 'app.invitations', 'SELECT'),
    ('dompetku_auditor', 'app.product_events', 'SELECT'),
    -- S5 ledger: web baca saja; api tulis lewat fungsi (DELETE hanya entry_lines).
    ('dompetku_web', 'app.accounts', 'SELECT'),
    ('dompetku_web', 'app.categories', 'SELECT'),
    ('dompetku_web', 'app.entries', 'SELECT'),
    ('dompetku_web', 'app.entry_lines', 'SELECT'),
    ('dompetku_web', 'app.entry_history', 'SELECT'),
    ('dompetku_web', 'app.entry_tombstones', 'SELECT'),
    ('dompetku_web', 'app.account_balances', 'SELECT'),
    ('dompetku_web', 'app.report_lines', 'SELECT'),
    ('dompetku_api', 'app.accounts', 'SELECT'),
    ('dompetku_api', 'app.accounts', 'INSERT'),
    ('dompetku_api', 'app.accounts', 'UPDATE'),
    ('dompetku_api', 'app.categories', 'SELECT'),
    ('dompetku_api', 'app.categories', 'INSERT'),
    ('dompetku_api', 'app.categories', 'UPDATE'),
    ('dompetku_api', 'app.entries', 'SELECT'),
    ('dompetku_api', 'app.entries', 'INSERT'),
    ('dompetku_api', 'app.entries', 'UPDATE'),
    ('dompetku_api', 'app.entry_lines', 'SELECT'),
    ('dompetku_api', 'app.entry_lines', 'INSERT'),
    ('dompetku_api', 'app.entry_lines', 'DELETE'),
    ('dompetku_api', 'app.entry_history', 'SELECT'),
    ('dompetku_api', 'app.entry_history', 'INSERT'),
    ('dompetku_api', 'app.entry_tombstones', 'SELECT'),
    ('dompetku_api', 'app.account_balances', 'SELECT'),
    ('dompetku_api', 'app.report_lines', 'SELECT'),
    ('dompetku_auditor', 'app.accounts', 'SELECT'),
    ('dompetku_auditor', 'app.categories', 'SELECT'),
    ('dompetku_auditor', 'app.entries', 'SELECT'),
    ('dompetku_auditor', 'app.entry_lines', 'SELECT'),
    ('dompetku_auditor', 'app.entry_history', 'SELECT'),
    ('dompetku_auditor', 'app.entry_tombstones', 'SELECT'),
    ('dompetku_auditor', 'app.account_balances', 'SELECT'),
    ('dompetku_auditor', 'app.report_lines', 'SELECT'),
    -- S6: hari tanpa pengeluaran (pola ruang; api tulis lewat mark_no_spend_day).
    ('dompetku_web', 'app.no_spend_days', 'SELECT'),
    ('dompetku_api', 'app.no_spend_days', 'SELECT'),
    ('dompetku_api', 'app.no_spend_days', 'INSERT'),
    ('dompetku_api', 'app.no_spend_days', 'DELETE'),
    ('dompetku_auditor', 'app.no_spend_days', 'SELECT'),
    -- S9: tabel libur global (tanpa space_id; data publik SKB, bukan data pengguna); hanya dibaca.
    ('dompetku_web', 'app.holidays', 'SELECT'),
    ('dompetku_api', 'app.holidays', 'SELECT'),
    ('dompetku_worker', 'app.holidays', 'SELECT'),
    ('dompetku_auditor', 'app.holidays', 'SELECT'),
    -- S9: tagihan, kemunculan, anggaran (BSD §11: web baca; api tulis lewat fungsi, DELETE budgets
    -- dan (0118, api.update_bill) bill_occurrences; worker hanya lewat jobs.*), view bill_schedule
    -- (security_invoker).
    ('dompetku_web', 'app.bills', 'SELECT'),
    ('dompetku_web', 'app.bill_occurrences', 'SELECT'),
    ('dompetku_web', 'app.budgets', 'SELECT'),
    ('dompetku_web', 'app.bill_schedule', 'SELECT'),
    ('dompetku_api', 'app.bills', 'SELECT'),
    ('dompetku_api', 'app.bills', 'INSERT'),
    ('dompetku_api', 'app.bills', 'UPDATE'),
    ('dompetku_api', 'app.bill_occurrences', 'SELECT'),
    ('dompetku_api', 'app.bill_occurrences', 'INSERT'),
    ('dompetku_api', 'app.bill_occurrences', 'UPDATE'),
    ('dompetku_api', 'app.bill_occurrences', 'DELETE'),
    ('dompetku_api', 'app.budgets', 'SELECT'),
    ('dompetku_api', 'app.budgets', 'INSERT'),
    ('dompetku_api', 'app.budgets', 'UPDATE'),
    ('dompetku_api', 'app.budgets', 'DELETE'),
    ('dompetku_api', 'app.bill_schedule', 'SELECT'),
    ('dompetku_auditor', 'app.bills', 'SELECT'),
    ('dompetku_auditor', 'app.bill_occurrences', 'SELECT'),
    ('dompetku_auditor', 'app.budgets', 'SELECT'),
    ('dompetku_auditor', 'app.bill_schedule', 'SELECT'),
    -- WA (0123): web baca nomor sendiri, tulis pesan sendiri (policy own); api tulis tautan/kode.
    ('dompetku_web', 'app.wa_links', 'SELECT'),
    ('dompetku_web', 'app.wa_messages', 'SELECT'),
    ('dompetku_web', 'app.wa_messages', 'INSERT'),
    ('dompetku_web', 'app.wa_messages', 'UPDATE'),
    ('dompetku_api', 'app.wa_links', 'SELECT'),
    ('dompetku_api', 'app.wa_links', 'INSERT'),
    ('dompetku_api', 'app.wa_links', 'UPDATE'),
    ('dompetku_api', 'app.wa_links', 'DELETE'),
    ('dompetku_api', 'app.wa_link_codes', 'SELECT'),
    ('dompetku_api', 'app.wa_link_codes', 'INSERT'),
    ('dompetku_api', 'app.wa_link_codes', 'UPDATE'),
    ('dompetku_api', 'app.wa_link_codes', 'DELETE'),
    -- Pengingat WA (0163): web baca baris sendiri; api tulis saklar, ambil dan tutup antrean (tanpa insert/delete antrean).
    ('dompetku_web', 'app.wa_reminder_prefs', 'SELECT'),
    ('dompetku_web', 'app.wa_outbox', 'SELECT'),
    ('dompetku_api', 'app.wa_reminder_prefs', 'SELECT'),
    ('dompetku_api', 'app.wa_reminder_prefs', 'INSERT'),
    ('dompetku_api', 'app.wa_reminder_prefs', 'UPDATE'),
    ('dompetku_api', 'app.wa_outbox', 'SELECT'),
    ('dompetku_api', 'app.wa_outbox', 'UPDATE'),
    -- Pengingat pintar (0168): web baca baris sendiri; api tulis preferensi/kanal & ubah status pengiriman; auditor baca metrik harian.
    ('dompetku_web', 'app.reminder_prefs', 'SELECT'),
    ('dompetku_web', 'app.reminder_channel_prefs', 'SELECT'),
    ('dompetku_web', 'app.reminder_deliveries', 'SELECT'),
    ('dompetku_api', 'app.reminder_prefs', 'SELECT'),
    ('dompetku_api', 'app.reminder_prefs', 'INSERT'),
    ('dompetku_api', 'app.reminder_prefs', 'UPDATE'),
    ('dompetku_api', 'app.reminder_channel_prefs', 'SELECT'),
    ('dompetku_api', 'app.reminder_channel_prefs', 'INSERT'),
    ('dompetku_api', 'app.reminder_channel_prefs', 'UPDATE'),
    ('dompetku_api', 'app.reminder_deliveries', 'SELECT'),
    ('dompetku_api', 'app.reminder_deliveries', 'UPDATE'),
    ('dompetku_auditor', 'app.reminder_metrics_daily', 'SELECT'),
    -- Smart Import CSV (0169): pola ruang; web & auditor baca, api tulis lewat fungsi.
    ('dompetku_web', 'app.import_batches', 'SELECT'),
    ('dompetku_web', 'app.import_batch_items', 'SELECT'),
    ('dompetku_auditor', 'app.import_batches', 'SELECT'),
    ('dompetku_auditor', 'app.import_batch_items', 'SELECT'),
    ('dompetku_api', 'app.import_batches', 'SELECT'),
    ('dompetku_api', 'app.import_batches', 'INSERT'),
    ('dompetku_api', 'app.import_batches', 'UPDATE'),
    ('dompetku_api', 'app.import_batch_items', 'SELECT'),
    ('dompetku_api', 'app.import_batch_items', 'INSERT'),
    -- S11 (0130): kontak dan utang (pola ruang; api tulis tanpa DELETE), view sisa (security_invoker).
    ('dompetku_web', 'app.contacts', 'SELECT'),
    ('dompetku_web', 'app.debts', 'SELECT'),
    ('dompetku_web', 'app.debt_balances', 'SELECT'),
    ('dompetku_api', 'app.contacts', 'SELECT'),
    ('dompetku_api', 'app.contacts', 'INSERT'),
    ('dompetku_api', 'app.contacts', 'UPDATE'),
    ('dompetku_api', 'app.debts', 'SELECT'),
    ('dompetku_api', 'app.debts', 'INSERT'),
    ('dompetku_api', 'app.debts', 'UPDATE'),
    ('dompetku_api', 'app.debt_balances', 'SELECT'),
    ('dompetku_auditor', 'app.contacts', 'SELECT'),
    ('dompetku_auditor', 'app.debts', 'SELECT'),
    ('dompetku_auditor', 'app.debt_balances', 'SELECT'),
    -- S12 (0134): view modal trading (security_invoker); auditor untuk DQ15.
    ('dompetku_web', 'app.trading_capital', 'SELECT'),
    ('dompetku_api', 'app.trading_capital', 'SELECT'),
    ('dompetku_auditor', 'app.trading_capital', 'SELECT'),
    -- S12 (0135): patungan (pola ruang; api tulis lewat fungsi, tanpa DELETE), view saldo anggota.
    ('dompetku_web', 'app.splits', 'SELECT'),
    ('dompetku_web', 'app.split_shares', 'SELECT'),
    ('dompetku_web', 'app.settlements', 'SELECT'),
    ('dompetku_web', 'app.member_balances', 'SELECT'),
    ('dompetku_api', 'app.splits', 'SELECT'),
    ('dompetku_api', 'app.splits', 'INSERT'),
    ('dompetku_api', 'app.splits', 'UPDATE'),
    ('dompetku_api', 'app.split_shares', 'SELECT'),
    ('dompetku_api', 'app.split_shares', 'INSERT'),
    ('dompetku_api', 'app.settlements', 'SELECT'),
    ('dompetku_api', 'app.settlements', 'INSERT'),
    ('dompetku_api', 'app.settlements', 'UPDATE'),
    ('dompetku_api', 'app.member_balances', 'SELECT'),
    ('dompetku_auditor', 'app.splits', 'SELECT'),
    ('dompetku_auditor', 'app.split_shares', 'SELECT'),
    ('dompetku_auditor', 'app.settlements', 'SELECT'),
    ('dompetku_auditor', 'app.member_balances', 'SELECT'),
    -- S13 (0137): tujuan tabungan (pola ruang; api tulis lewat fungsi, tanpa DELETE), view progres.
    ('dompetku_web', 'app.goals', 'SELECT'),
    ('dompetku_web', 'app.goal_progress', 'SELECT'),
    ('dompetku_api', 'app.goals', 'SELECT'),
    ('dompetku_api', 'app.goals', 'INSERT'),
    ('dompetku_api', 'app.goals', 'UPDATE'),
    ('dompetku_api', 'app.goal_progress', 'SELECT'),
    ('dompetku_auditor', 'app.goals', 'SELECT'),
    ('dompetku_auditor', 'app.goal_progress', 'SELECT'),
    -- 0164: porsi setoran Tujuan Bersama (versi tidak ditimpa: api hanya INSERT, UPDATE hanya kolom ended_*).
    ('dompetku_web', 'app.goal_share_plans', 'SELECT'),
    ('dompetku_web', 'app.goal_share_parts', 'SELECT'),
    ('dompetku_api', 'app.goal_share_plans', 'SELECT'),
    ('dompetku_api', 'app.goal_share_plans', 'INSERT'),
    ('dompetku_api', 'app.goal_share_parts', 'SELECT'),
    ('dompetku_api', 'app.goal_share_parts', 'INSERT'),
    ('dompetku_auditor', 'app.goal_share_plans', 'SELECT'),
    ('dompetku_auditor', 'app.goal_share_parts', 'SELECT'),
    ('dompetku_web', 'app.space_agreements', 'SELECT'),
    ('dompetku_web', 'app.space_agreement_parts', 'SELECT'),
    ('dompetku_api', 'app.space_agreements', 'SELECT'),
    ('dompetku_api', 'app.space_agreements', 'INSERT'),
    ('dompetku_api', 'app.space_agreement_parts', 'SELECT'),
    ('dompetku_api', 'app.space_agreement_parts', 'INSERT'),
    ('dompetku_auditor', 'app.space_agreements', 'SELECT'),
    ('dompetku_auditor', 'app.space_agreement_parts', 'SELECT'),
    -- S14 (0140): rincian aset (pola ruang; api tulis lewat fungsi, tanpa DELETE).
    ('dompetku_web', 'app.asset_details', 'SELECT'),
    ('dompetku_api', 'app.asset_details', 'SELECT'),
    ('dompetku_api', 'app.asset_details', 'INSERT'),
    ('dompetku_api', 'app.asset_details', 'UPDATE'),
    ('dompetku_auditor', 'app.asset_details', 'SELECT'),
    -- S14 (0142): saham dan harga per ruang (pola ruang; api tulis lewat fungsi, tanpa DELETE; UPDATE trade
    -- hanya kolom batal = hak kolom, tidak muncul di has_table_privilege), view posisi.
    ('dompetku_web', 'app.stock_holdings', 'SELECT'),
    ('dompetku_web', 'app.stock_trades', 'SELECT'),
    ('dompetku_web', 'app.stock_prices', 'SELECT'),
    ('dompetku_web', 'app.stock_positions', 'SELECT'),
    ('dompetku_api', 'app.stock_holdings', 'SELECT'),
    ('dompetku_api', 'app.stock_holdings', 'INSERT'),
    ('dompetku_api', 'app.stock_trades', 'SELECT'),
    ('dompetku_api', 'app.stock_trades', 'INSERT'),
    ('dompetku_api', 'app.stock_prices', 'SELECT'),
    ('dompetku_api', 'app.stock_prices', 'INSERT'),
    ('dompetku_api', 'app.stock_prices', 'UPDATE'),
    ('dompetku_api', 'app.stock_positions', 'SELECT'),
    ('dompetku_auditor', 'app.stock_holdings', 'SELECT'),
    ('dompetku_auditor', 'app.stock_trades', 'SELECT'),
    ('dompetku_auditor', 'app.stock_prices', 'SELECT'),
    ('dompetku_auditor', 'app.stock_positions', 'SELECT'),
    -- S14 (0144): snapshot kekayaan bersih (web baca anggota, tulis hanya job owner); tanda hari kotor tanpa
    -- hak web/api/worker (trigger DEFINER owner); auditor untuk DQ08.
    ('dompetku_web', 'app.net_worth_snapshots', 'SELECT'),
    ('dompetku_auditor', 'app.net_worth_snapshots', 'SELECT'),
    ('dompetku_auditor', 'app.nw_dirty', 'SELECT'),
    -- S15 (0146): trip (pola ruang; api tulis lewat fungsi, tanpa DELETE).
    ('dompetku_web', 'app.trips', 'SELECT'),
    ('dompetku_api', 'app.trips', 'SELECT'),
    ('dompetku_api', 'app.trips', 'INSERT'),
    ('dompetku_api', 'app.trips', 'UPDATE'),
    ('dompetku_auditor', 'app.trips', 'SELECT'),
    -- S16 (0149): abaikan saran langganan (web/api baca anggota, api tulis lewat fungsi, tanpa UPDATE/DELETE).
    ('dompetku_web', 'app.subscription_dismissals', 'SELECT'),
    ('dompetku_api', 'app.subscription_dismissals', 'SELECT'),
    ('dompetku_api', 'app.subscription_dismissals', 'INSERT'),
    ('dompetku_auditor', 'app.subscription_dismissals', 'SELECT'),
    -- 0172: izin rumah tangga baru (hanya pengelola lewat api), perubahan tanggal gajian per ruang.
    ('dompetku_api', 'app.signup_grants', 'SELECT'),
    ('dompetku_api', 'app.signup_grants', 'INSERT'),
    ('dompetku_api', 'app.signup_grants', 'UPDATE'),
    ('dompetku_web', 'app.space_payday_changes', 'SELECT'),
    ('dompetku_api', 'app.space_payday_changes', 'SELECT'),
    ('dompetku_api', 'app.space_payday_changes', 'INSERT'),
    ('dompetku_api', 'app.space_payday_changes', 'DELETE'),
    ('dompetku_auditor', 'app.space_payday_changes', 'SELECT'),
    ('dompetku_web', 'app.price_refresh_requests', 'SELECT'),
    ('dompetku_api', 'app.price_refresh_requests', 'SELECT'),
    ('dompetku_api', 'app.price_refresh_requests', 'INSERT'),
    ('dompetku_api', 'app.price_refresh_requests', 'UPDATE'),
    ('dompetku_auditor', 'app.price_refresh_requests', 'SELECT'),
    -- BUG-06 (0162): batas laju per pengguna (web/api baca milik sendiri, api tulis lewat fungsi).
    ('dompetku_web', 'app.rate_hits', 'SELECT'),
    ('dompetku_api', 'app.rate_hits', 'SELECT'),
    ('dompetku_api', 'app.rate_hits', 'INSERT'),
    ('dompetku_api', 'app.rate_hits', 'DELETE'),
    ('dompetku_auditor', 'app.rate_hits', 'SELECT'),
    -- S17 (0150): kuota harian AI per pengguna (web/api baca milik sendiri, api tulis lewat fungsi, tanpa DELETE).
    ('dompetku_web', 'app.ai_usage', 'SELECT'),
    ('dompetku_api', 'app.ai_usage', 'SELECT'),
    ('dompetku_api', 'app.ai_usage', 'INSERT'),
    ('dompetku_api', 'app.ai_usage', 'UPDATE'),
    ('dompetku_auditor', 'app.ai_usage', 'SELECT'),
    -- Pengaturan (0154): preferensi per pengguna (web/api baca milik sendiri, api tulis lewat fungsi).
    ('dompetku_web', 'app.user_settings', 'SELECT'),
    ('dompetku_api', 'app.user_settings', 'SELECT'),
    ('dompetku_api', 'app.user_settings', 'INSERT'),
    ('dompetku_api', 'app.user_settings', 'UPDATE'),
    ('dompetku_auditor', 'app.user_settings', 'SELECT'),
    ('dompetku_web', 'app.account_closures', 'SELECT'),
    ('dompetku_api', 'app.account_closures', 'SELECT'),
    ('dompetku_api', 'app.account_closures', 'INSERT'),
    ('dompetku_api', 'app.account_closures', 'UPDATE'),
    ('dompetku_api', 'app.account_closures', 'DELETE'),
    ('dompetku_auditor', 'app.account_closures', 'SELECT'),
    -- 0175: pemberitahuan pisah untuk pasangan (api tulis lewat fungsi, web baca miliknya).
    ('dompetku_web', 'app.separation_notices', 'SELECT'),
    ('dompetku_api', 'app.separation_notices', 'SELECT'),
    ('dompetku_api', 'app.separation_notices', 'INSERT'),
    ('dompetku_api', 'app.separation_notices', 'UPDATE'),
    ('dompetku_api', 'app.separation_notices', 'DELETE'),
    ('dompetku_auditor', 'app.separation_notices', 'SELECT'),
    -- S18 (0151): lampiran foto struk terenkripsi (web/api baca anggota, api tulis & hapus permanen lewat fungsi).
    ('dompetku_web', 'app.entry_attachments', 'SELECT'),
    ('dompetku_api', 'app.entry_attachments', 'SELECT'),
    ('dompetku_api', 'app.entry_attachments', 'INSERT'),
    ('dompetku_api', 'app.entry_attachments', 'DELETE'),
    ('dompetku_auditor', 'app.entry_attachments', 'SELECT'),
    ('dompetku_worker', 'jobs.job_runs', 'SELECT'),
    ('dompetku_worker', 'jobs.job_runs', 'INSERT'),
    ('dompetku_worker', 'jobs.job_runs', 'UPDATE') $$,
  'matriks hak tabel web/api/worker/auditor');

-- BSD §12: role audit objek pgaudit punya S/I/U/D di semua tabel app/audit/auth, juga tabel baru.
select is_empty($$
  select n.nspname || '.' || c.relname || ' ' || p.priv
  from pg_class c join pg_namespace n on n.oid = c.relnamespace
  cross join (values ('SELECT'), ('INSERT'), ('UPDATE'), ('DELETE')) p (priv)
  where n.nspname in ('app', 'audit', 'auth') and c.relkind in ('r', 'p')
    and not has_table_privilege('dompetku_auditlog', c.oid, p.priv) $$,
  'dompetku_auditlog punya hak audit objek di semua tabel');
select set_eq($$
  select n.nspname::text from pg_default_acl d join pg_namespace n on n.oid = d.defaclnamespace,
         aclexplode(d.defaclacl) a
  where d.defaclrole = 'dompetku_owner'::regrole and d.defaclobjtype = 'r'
    and a.grantee = 'dompetku_auditlog'::regrole and a.privilege_type = 'DELETE' $$,
  array['app', 'audit', 'auth'], 'default privileges auditlog untuk tabel baru di app, audit, auth');

-- Matriks EXECUTE fungsi (pemilik fungsi otomatis punya hak).
select set_eq($$
  select r.rolname, n.nspname || '.' || p.proname
  from pg_proc p join pg_namespace n on n.oid = p.pronamespace
  cross join (values ('dompetku_web'), ('dompetku_api'), ('dompetku_worker'), ('dompetku_auditor')) r (rolname)
  where n.nspname in ('app', 'api', 'private', 'jobs', 'audit')
    and has_function_privilege(r.rolname, p.oid, 'EXECUTE') $$,
  $$ select r, f from unnest(array['dompetku_web', 'dompetku_api', 'dompetku_worker', 'dompetku_auditor']) r,
                      unnest(array['app.current_user_id', 'app.now', 'app.today']) f
     union all
     select r, f from unnest(array['dompetku_web', 'dompetku_api', 'dompetku_auditor']) r,
                      unnest(array['app.my_space_ids', 'app.space_roster', 'app.assert_member',
                                   'app.report_class', 'app.category_keywords', 'app.subscription_key', 'app.payday_rule_for', 'app.label_start']) f
     union all
     select r, f from unnest(array['dompetku_web', 'dompetku_api']) r,
                      unnest(array['app.effective_payday', 'app.pay_period',
                                   'app.period_of_label', 'app.stock_last_close', 'app.user_settings_for',
                                   'app.goal_share_calc', 'app.goal_share_view', 'app.goal_share_start',
                                   'app.goal_share_parts_check', 'app.review_together_since', 'app.review_sendiri_mode']) f
     union all
     select r, 'api.' || f from unnest(array['dompetku_web', 'dompetku_api']) r,
                      unnest(array['bootstrap_owner', 'create_invitation', 'revoke_invitation',
                                   'resend_invitation', 'invitation_peek', 'decline_invitation',
                                   'accept_invitation', 'list_invitations', 'create_account',
                                   'create_entry',
                                   'create_transfer', 'update_entry', 'void_entry',
                                   'restore_entry', 'purge_entry', 'reconcile_balance',
                                   'archive_account', 'create_category', 'update_category',
                                   'archive_category', 'mark_no_spend_day',
                                   'create_reimbursement', 'set_talangan_kas', 'update_user_settings', 'update_profile_name', 'create_beta_invite', 'revoke_beta_invite', 'resend_beta_invite', 'beta_invite_peek', 'redeem_beta_invite', 'admin_signup_overview', 'admin_list_signup_invites', 'admin_waitlist', 'create_waitlist_invite', 'admin_set_signup_mode', 'admin_set_max_accounts', 'payday_rule_info', 'set_payday_rule', 'move_entry_to_space',
                                   'request_account_deletion', 'cancel_account_deletion', 'leave_shared', 'remove_partner', 'join_partner', 'ack_separation_notice', 'create_bill', 'update_bill', 'archive_bill', 'post_bill_occurrence',
                                   'skip_bill_occurrence', 'unskip_bill_occurrence', 'set_budget', 'set_mapped_budget',
                                   'delete_budget', 'copy_budgets', 'wa_create_link_code',
                                   'wa_confirm_link', 'wa_resolve_sender', 'wa_unlink',
                                   'create_contact', 'rename_contact', 'archive_contact',
                                   'create_debt', 'update_debt_info', 'pay_debt', 'void_debt',
                                   'restore_debt', 'create_split', 'void_split', 'restore_split',
                                   'settle_split', 'void_settlement', 'receive_settlement',
                                   'void_receipt', 'create_goal', 'update_goal', 'complete_goal',
                                   'archive_goal', 'restore_goal', 'set_goal_shares', 'stop_goal_shares',
                                   'revalue_asset', 'buy_stock',
                                   'sell_stock', 'open_stock_holding', 'void_stock_trade',
                                   'restore_stock_trade', 'set_stock_price', 'preview_sell',
                                   'create_trip', 'update_trip', 'archive_trip', 'restore_trip', 'set_entries_trip',
                                   'dismiss_subscription', 'consume_ai_quota', 'request_price_refresh',
                                   'add_entry_attachment', 'delete_entry_attachment', 'rate_limit_consume',
                                   'rate_limit_release', 'update_wa_reminder_prefs',
                                   'wa_outbox_finish', 'update_reminder_prefs',
                                   'update_reminder_channel_pref', 'dismiss_in_app_reminder',
                                   'reminder_claim', 'reminder_finish', 'propose_agreement',
                                   'approve_agreement',
                                   'commit_csv_import', 'void_csv_import', 'csv_import_plan']) f
     union all
     select 'dompetku_api', 'api.wa_outbox_claim'
     union all
     select 'dompetku_web', 'api.' || f from unnest(array['period_summary', 'month_summary',
                      'safe_to_spend', 'net_worth', 'activity_feed', 'trash_list',
                      'suggest_categories', 'open_reimbursables', 'kas_overview', 'shared_activity',
                      'member_contributions', 'pay_period', 'bill_list', 'bills_due',
                      'budget_progress', 'budget_overview', 'spend_pace', 'category_summary',
                      'period_trend', 'excluded_summary', 'wa_default_account',
                      'wa_last_cancellable', 'wa_claim_message', 'wa_finish_message',
                      'export_entries', 'list_contacts', 'list_debts', 'debt_detail',
                      'debt_totals', 'trading_overview', 'shared_balances', 'split_history',
                      'list_goals', 'goal_for_account', 'goal_shares', 'preview_goal_shares',
                      'asset_overview', 'stock_overview',
                      'list_trips', 'trip_overview', 'trip_breakdown', 'trip_candidates',
                      'cashflow_calendar', 'detect_subscriptions', 'ai_quota', 'get_user_settings', 'get_account_closure',
                      'list_entry_attachments', 'get_entry_attachment', 'price_refresh_status', 'household_features',
                      'get_wa_reminder_prefs', 'wa_reminder_bills', 'wa_outbox_claim',
                      'get_reminder_prefs', 'list_in_app_reminders', 'hidden_in_app_reminders',
                      'review_money', 'review_category_changes', 'space_agreement', 'review_prompt', 'shared_money_change', 'leave_overview', 'list_archives', 'separation_notices',
                      'list_csv_imports', 'find_csv_import_by_hash']) f
     union all
     select 'dompetku_api', 'private.' || f from unnest(array['require_read_committed', 'lock_agreements',
                      'check_agreement_period', 'join_partner', 'separate_shared', 'separation_mail', 'space_has_content', 'is_closing', 'revoke_closing_invites', 'waitlist_for_admin', 'waitlist_seats',
                      'require_user', 'provision_user', 'req_hash', 'idem_begin', 'idem_finish',
                      'lock_accounts', 'get_account', 'balance', 'assert_balance',
                      'entry_snapshot', 'write_history', 'check_date', 'check_amount',
                      'clean_text', 'set_void_state', 'purge_entries', 'seed_categories',
                      'tg_seed_categories', 'materialize_bill', 'check_bill', 'lock_occurrence',
                      'occurrence_posted', 'wa_audit', 'closure_audit', 'is_owner_account', 'assert_debt_space', 'lock_debt',
                      'lock_contact', 'insert_contact', 'debt_numbers', 'debt_effects',
                      'assert_split_space', 'patungan_account', 'split_payer_account', 'lock_split',
                      'lock_settlement', 'split_entry_ids', 'split_set_void', 'split_pair', 'lock_goal',
                      'check_goal', 'stock_cost_removed', 'price_verdict', 'stock_check',
                      'stock_account', 'stock_cash_account', 'stock_entry', 'stock_assert_after',
                      'stock_holding', 'lock_stock_trade', 'lock_trip', 'check_trip', 'lock_trip_share',
                      'assert_trip_taggable', 'assert_entries_trip', 'next_active_window',
                      'bump_reminder_metric', 'is_service_admin', 'wa_enabled_for_user',
                      'signup_mode', 'reserved_seats', 'user_email', 'write_setting', 'email_registered', 'admin_audit', 'may_set_payday',
                      'signup_cap', 'live_account_count',
                      'price_feed_enabled_for_space']) f

     union all
     select 'dompetku_auditor', f from unnest(array['private.dq_run', 'jobs.dq_reconcile']) f
     union all
     -- S9 (0119): DQ13 satu kewajiban di dq_run memakai fungsi periode (INVOKER).
     select 'dompetku_auditor', f from unnest(array['private.bill_due_in_label', 'private.bill_first_on',
                      'app.period_of_label', 'app.effective_payday', 'app.pay_period']) f
     union all
     -- S14 (0144): kekayaan bersih per tanggal untuk api.net_worth (web) dan DQ08 (auditor).
     select r, 'app.net_worth_at' from unnest(array['dompetku_web', 'dompetku_auditor']) r
     union all
     select 'dompetku_auditor', 'app.stock_last_close'
     union all
     -- S20 (0152): jatuh tempo tagihan per rentang untuk api.cashflow_calendar (web) dan DQ13 (auditor).
     select r, 'app.bill_dues' from unnest(array['dompetku_web', 'dompetku_auditor']) r
     union all
     select 'dompetku_worker', 'jobs.' || f from unnest(array['purge_unfinished_users',
                      'purge_audit', 'purge_voided', 'purge_idempotency', 'dq_reconcile',
                      'materialize_bills', 'purge_wa_messages', 'price_targets', 'price_ingest',
                      'price_request_claim', 'price_request_finish', 'price_request_pending',
                      'net_worth_snapshot', 'purge_closed_accounts', 'wa_enqueue_reminders', 'wa_outbox_check',
                      'enqueue_bill_h1_reminders', 'dispatch_in_app_reminders', 'purge_reminder_deliveries', 'purge_beta_invites', 'purge_beta_waitlist']) f
     union all
     select r, 'audit.log' from unnest(array['dompetku_web', 'dompetku_worker']) r $$,
  'matriks EXECUTE fungsi');

-- Role: hanya owner dan auditor yang BYPASSRLS; web/worker READ COMMITTED (BSD §3).
select set_eq($$ select rolname::text from pg_roles where rolname like 'dompetku\_%' and rolbypassrls $$,
              array['dompetku_owner', 'dompetku_auditor'], 'BYPASSRLS hanya owner dan auditor');
select ok((select bool_and('default_transaction_isolation=read committed' = any (s.setconfig))
           from pg_db_role_setting s join pg_roles r on r.oid = s.setrole
           where r.rolname in ('dompetku_web', 'dompetku_worker'))
          and (select count(*) from pg_db_role_setting s join pg_roles r on r.oid = s.setrole
               where r.rolname in ('dompetku_web', 'dompetku_worker')) = 2,
          'default READ COMMITTED di role web dan worker');

-- Skema pgboss (S7, 0112): milik owner, hanya worker yang punya USAGE + CREATE (tabel pg-boss
-- milik worker); tidak ada role aplikasi dengan CREATE/TEMPORARY di database.
select is((select nspowner::regrole::text from pg_namespace where nspname = 'pgboss'), 'dompetku_owner',
  'skema pgboss milik dompetku_owner');
select set_eq($$
  select r.rolname::text, p.priv from pg_roles r
  cross join (values ('USAGE'), ('CREATE')) p (priv)
  where r.rolname like 'dompetku\_%' and r.rolname not in ('dompetku_owner', 'dompetku_test')
    and has_schema_privilege(r.oid, 'pgboss', p.priv) $$,
  $$ values ('dompetku_worker', 'USAGE'), ('dompetku_worker', 'CREATE') $$,
  'hak skema pgboss hanya untuk worker');
select is_empty($$
  select r.rolname || ' ' || p.priv from pg_roles r
  cross join (values ('CREATE'), ('TEMPORARY')) p (priv)
  where r.rolname like 'dompetku\_%' and r.rolname not in ('dompetku_owner', 'dompetku_test')
    and has_database_privilege(r.oid, current_database(), p.priv) $$,
  'role aplikasi tanpa CREATE/TEMPORARY di database');

-- #7 Setiap FK punya indeks non-parsial dengan kolom terdepan = kolom FK (sebagai himpunan).
select is_empty($$
  select c.conrelid::regclass::text || ' ' || c.conname from pg_constraint c
  join pg_namespace n on n.oid = c.connamespace
  where c.contype = 'f' and n.nspname in ('app', 'audit', 'auth')
    and not exists (
      select 1 from pg_index i
      where i.indrelid = c.conrelid and i.indpred is null
        and (select array_agg(k order by k)
               from unnest((string_to_array(i.indkey::text, ' ')::int2[])[1:cardinality(c.conkey)]) k)
            = (select array_agg(k order by k) from unnest(c.conkey) k)) $$,
  'setiap FK berindeks');

-- FK domain ke auth."user" selalu on delete restrict (BSD §5); hanya tabel di skema auth cascade.
select set_eq($$
  select c.conrelid::regclass::text, c.confdeltype::text from pg_constraint c
  join pg_class t on t.oid = c.confrelid join pg_namespace n on n.oid = t.relnamespace
  where c.contype = 'f' and n.nspname = 'auth' and t.relname = 'user' and c.confdeltype <> 'r' $$,
  $$ values ('auth.recovery_codes', 'c'), ('auth.session', 'c'), ('auth.account', 'c'),
            ('auth."twoFactor"', 'c'), ('auth.passkey', 'c') $$,
  'FK ke auth.user restrict, kecuali tabel auth (kode pemulihan, Better Auth) cascade');

-- Indeks unik nama (S7, 0109): nama dompet aktif unik per ruang tanpa beda huruf besar/spasi;
-- server memetakan 23505 dari indeks ini ke name_taken, jadi nama dan bentuknya dikunci di sini.
select is((select indexdef from pg_indexes where schemaname = 'app' and indexname = 'accounts_name_unique'),
  'CREATE UNIQUE INDEX accounts_name_unique ON app.accounts USING btree (space_id, lower(btrim(name))) WHERE ((archived_at IS NULL) AND (pocket <> ''patungan''::app.pocket))',
  'indeks unik nama dompet aktif per ruang (S12: dompet sistem patungan tidak dihitung)');
-- S12 (0135): satu dompet sistem patungan per ruang, hanya Bersama.
select is((select indexdef from pg_indexes where schemaname = 'app' and indexname = 'accounts_patungan_one'),
  'CREATE UNIQUE INDEX accounts_patungan_one ON app.accounts USING btree (space_id) WHERE (pocket = ''patungan''::app.pocket)',
  'satu dompet sistem patungan per ruang');
-- S11 (0130): nama kontak aktif unik per ruang (kontrak name_taken yang sama).
select is((select indexdef from pg_indexes where schemaname = 'app' and indexname = 'contacts_name_unique'),
  'CREATE UNIQUE INDEX contacts_name_unique ON app.contacts USING btree (space_id, lower(btrim(name))) WHERE (archived_at IS NULL)',
  'indeks unik nama kontak aktif per ruang');
-- S13 (0137): 1 dompet = 1 tujuan aktif; api 0138 memetakan 23505 dari indeks ini ke goal_exists.
select is((select indexdef from pg_indexes where schemaname = 'app' and indexname = 'goals_one_active_per_account'),
  'CREATE UNIQUE INDEX goals_one_active_per_account ON app.goals USING btree (account_id) WHERE (status = ''active''::text)',
  'satu tujuan aktif per dompet');

-- S15 (0146): nama trip aktif unik per ruang; api 0147 memetakan 23505 dari indeks ini ke name_taken.
select is((select indexdef from pg_indexes where schemaname = 'app' and indexname = 'trips_name_unique'),
  'CREATE UNIQUE INDEX trips_name_unique ON app.trips USING btree (space_id, lower(btrim(name))) WHERE (archived_at IS NULL)',
  'indeks unik nama trip aktif per ruang');

-- #8 Penanda lingkungan.
select is(tests.owner_val(null, $$select value from app.settings where key = 'env'$$), 'prod', 'app.settings env = prod');

-- Trigger penjaga terpasang.
select has_trigger('auth', 'user', 'user_admission', 'trigger pendaftaran di auth.user');
select has_trigger('app', 'space_members', 'space_member_guard', 'penjaga anggota ruang Pribadi');
select ok((select count(*) = 2 from pg_trigger g join pg_class c on c.oid = g.tgrelid
           join pg_namespace n on n.oid = c.relnamespace
           where n.nspname = 'audit' and c.relname = 'events' and g.tgname in ('audit_events_append_only', 'audit_events_no_truncate')),
          'audit.events append-only (UPDATE/DELETE/TRUNCATE)');
select ok((select count(*) = 2 from pg_trigger g join pg_class c on c.oid = g.tgrelid
           join pg_namespace n on n.oid = c.relnamespace
           where n.nspname = 'app' and c.relname = 'entry_history'
             and g.tgname in ('entry_history_append_only', 'entry_history_no_truncate')),
          'entry_history append-only (UPDATE/DELETE/TRUNCATE)');
-- Cek bentuk lines dan pasangan berjalan sebagai constraint trigger DEFERRABLE INITIALLY DEFERRED.
select set_eq($$
  select c.relname || '.' || g.tgname from pg_trigger g join pg_class c on c.oid = g.tgrelid
  join pg_namespace n on n.oid = c.relnamespace
  where n.nspname = 'app' and g.tgconstraint <> 0 and g.tgdeferrable and g.tginitdeferred $$,
  array['entries.entries_shape', 'entry_lines.entry_lines_shape',
        'entries.entries_asset_guard', 'entry_lines.entry_lines_asset_guard'],
  'cek bentuk entri dan penjaga ledger aset (S14) = constraint trigger deferred');
-- S14 (0140): penjaga ledger aset DEFINER milik owner (saldo dari semua line dompet), penjaga rincian dan
-- tagihan rutin INVOKER milik owner (dompet ruang lain tidak terlihat = DK404 tanpa oracle).
select set_eq($$
  select c.relname || '.' || g.tgname || ':' || p.prosecdef from pg_trigger g join pg_class c on c.oid = g.tgrelid
  join pg_namespace n on n.oid = c.relnamespace join pg_proc p on p.oid = g.tgfoid
  where n.nspname = 'app' and p.proname in ('tg_asset_guard', 'tg_asset_ledger')
    and p.proowner = 'dompetku_owner'::regrole $$,
  array['asset_details.asset_guard:false', 'bills.asset_guard:false', 'entries.entries_asset_guard:true',
        'entry_lines.entry_lines_asset_guard:true'],
  'trigger penjaga aset terpasang (rincian dan tagihan INVOKER, ledger DEFINER)');
select has_trigger('app', 'categories', 'category_depth', 'penjaga kedalaman kategori');
-- S9: satu kewajiban (tagihan ATAU anggaran wajib) dijaga trigger di kedua tabel.
select set_eq($$
  select c.relname || '.' || g.tgname || '.' || fn.nspname || '.' || f.proname from pg_trigger g
  join pg_class c on c.oid = g.tgrelid join pg_namespace n on n.oid = c.relnamespace
  join pg_proc f on f.oid = g.tgfoid join pg_namespace fn on fn.oid = f.pronamespace
  where n.nspname = 'app' and fn.nspname = 'private' and f.proname = 'tg_obligation_xor' $$,
  array['bills.bills_obligation_xor.private.tg_obligation_xor',
        'budgets.budgets_obligation_xor.private.tg_obligation_xor'],
  'trigger satu kewajiban di bills dan budgets');
select has_trigger('app', 'space_members', 'seed_categories', 'kategori awal saat anggota masuk ruang');
-- S11 (0130): penjaga utang INVOKER (kontak aktif ruang yang sama tanpa oracle, kolom tetap).
select ok((select not p.prosecdef and p.proowner = 'dompetku_owner'::regrole
           from pg_trigger g join pg_proc p on p.oid = g.tgfoid
           join pg_class c on c.oid = g.tgrelid join pg_namespace n on n.oid = c.relnamespace
           where n.nspname = 'app' and c.relname = 'debts' and g.tgname = 'debt_guard'),
          'trigger debt_guard di app.debts memakai private.tg_debt_guard INVOKER milik owner');
-- S13 (0137): penjaga tujuan INVOKER (dompet tabungan ruang yang sama tanpa oracle, dompet/ruang tetap).
select ok((select not p.prosecdef and p.proowner = 'dompetku_owner'::regrole
           from pg_trigger g join pg_proc p on p.oid = g.tgfoid
           join pg_class c on c.oid = g.tgrelid join pg_namespace n on n.oid = c.relnamespace
           where n.nspname = 'app' and c.relname = 'goals' and g.tgname = 'goal_guard'),
          'trigger goal_guard di app.goals memakai private.tg_goal_guard INVOKER milik owner');
-- S15 (0146): penjaga trip INVOKER (ruang trip tetap).
select ok((select not p.prosecdef and p.proowner = 'dompetku_owner'::regrole
           from pg_trigger g join pg_proc p on p.oid = g.tgfoid
           join pg_class c on c.oid = g.tgrelid join pg_namespace n on n.oid = c.relnamespace
           where n.nspname = 'app' and c.relname = 'trips' and g.tgname = 'trip_guard'),
          'trigger trip_guard di app.trips memakai private.tg_trip_guard INVOKER milik owner');
-- S12 (0135): penjaga patungan DEFINER milik owner di entri, baris, dompet, tagihan rutin, dan anggota.
select set_eq($$
  select c.relname || '.' || g.tgname from pg_trigger g join pg_class c on c.oid = g.tgrelid
  join pg_namespace n on n.oid = c.relnamespace join pg_proc p on p.oid = g.tgfoid
  where n.nspname = 'app' and p.proname in ('tg_split_guard', 'tg_member_leave_guard')
    and p.prosecdef and p.proowner = 'dompetku_owner'::regrole $$,
  array['entries.split_guard', 'entry_lines.split_guard', 'accounts.split_guard', 'bills.split_guard',
        'space_members.member_leave_guard'],
  'trigger penjaga patungan terpasang');
-- private.split_ctx tidak bisa ditulis web/worker (konteks fungsi patungan tidak bisa dipalsukan).
select is(tests.owner_val(null, $q$select not has_table_privilege('dompetku_web', 'private.split_ctx', 'INSERT')
          and not has_table_privilege('dompetku_worker', 'private.split_ctx', 'INSERT')
          and not has_schema_privilege('dompetku_web', 'private', 'USAGE')$q$), 'true',
          'konteks patungan hanya untuk dompetku_api');
-- S14 (0142): penjaga jalur generik dompet saham DEFINER milik owner; konteks trade hanya untuk dompetku_api.
select set_eq($$
  select c.relname || '.' || g.tgname from pg_trigger g join pg_class c on c.oid = g.tgrelid
  join pg_namespace n on n.oid = c.relnamespace join pg_proc p on p.oid = g.tgfoid
  where n.nspname = 'app' and p.proname = 'tg_stock_guard' and p.prosecdef and p.proowner = 'dompetku_owner'::regrole $$,
  array['entry_lines.stock_guard', 'entries.stock_guard_ins', 'entries.stock_guard_upd', 'entries.stock_guard_del'],
  'trigger penjaga dompet saham terpasang');
select is(tests.owner_val(null, $q$select not has_table_privilege('dompetku_web', 'private.stock_ctx', 'INSERT')
          and not has_table_privilege('dompetku_worker', 'private.stock_ctx', 'INSERT')
          and has_table_privilege('dompetku_api', 'private.stock_ctx', 'INSERT')$q$), 'true',
          'konteks trade hanya untuk dompetku_api');
select is((select indexdef from pg_indexes where schemaname = 'app' and indexname = 'entries_stock_trade_kind'),
  'CREATE UNIQUE INDEX entries_stock_trade_kind ON app.entries USING btree (stock_trade_id, kind) WHERE (stock_trade_id IS NOT NULL)',
  'satu entri per kind per trade');
select is((select indexdef from pg_indexes where schemaname = 'app' and indexname = 'entries_debt_principal_live'),
  'CREATE UNIQUE INDEX entries_debt_principal_live ON app.entries USING btree (debt_id) WHERE ((kind = ''debt_principal''::app.entry_kind) AND (voided_at IS NULL))',
  'satu pokok hidup per utang');

-- S11 (0129): urutan label entry_kind; nilai baru ditambah di akhir (ALTER TYPE ADD VALUE).
select enum_has_labels('app', 'entry_kind',
  array['income', 'expense', 'transfer', 'space_transfer', 'opening_balance', 'adjustment',
        'reimbursement', 'debt_principal', 'debt_payment', 'valuation'],
  'label entry_kind lengkap dan berurutan (S11: debt_principal, debt_payment; S14: valuation)');

-- #9 app.report_class tidak NULL untuk setiap kombinasi enum (termasuk yang ditolak cek bentuk).
select is(tests.owner_val(null, $$
  select count(*) filter (where app.report_class(k, r, p, s, d, x) is null) || '/' || count(*)
  from unnest(enum_range(null::app.entry_kind)) k, unnest(enum_range(null::app.line_role)) r,
       unnest(enum_range(null::app.pocket)) p, unnest(enum_range(null::app.space_kind)) s,
       (select unnest(enum_range(null::app.entry_direction)) union all select null) dd (d),
       unnest(array[true, false]) x $$),
  '0/2160', 'report_class tidak NULL untuk semua kombinasi (10 x 3 x 6 x 2 x 3 x 2; S14: valuation, aset)');

-- S12 (0133): urutan label pocket; trading dan patungan ditambah di akhir.
select enum_has_labels('app', 'pocket', array['operasional', 'tabungan', 'kantor', 'trading', 'patungan', 'aset'],
  'label pocket lengkap dan berurutan (S12: trading, patungan; S14: aset)');

-- Review S4 (butir parkir): event sistem = event yang ditulis langsung ke audit.events oleh fungsi
-- DEFINER/owner (atau lewat private.purge_entries), ditambah deploy dan db_manual_access dari skrip
-- host. Semuanya wajib ada di daftar reserved audit.log agar web/worker tidak bisa memalsukannya.
-- Event baru di fungsi sistem tanpa memperbarui audit.log gagal di sini.
create temp table audit_ev on commit drop as
with allowed as (
  select (regexp_matches(pg_get_constraintdef(c.oid), '''([a-z_]+)''::text', 'g'))[1] as ev
  from pg_constraint c
  join pg_class t on t.oid = c.conrelid join pg_namespace tn on tn.oid = t.relnamespace
  where tn.nspname = 'audit' and t.relname = 'events' and c.contype = 'c'
    and pg_get_constraintdef(c.oid) ~ '\(event = ANY'
), reserved as (
  select (regexp_matches(substring(p.prosrc from 'p_event in \(([^)]*)\)'), '''([a-z_]+)''', 'g'))[1] as ev
  from pg_proc p join pg_namespace n on n.oid = p.pronamespace
  where n.nspname = 'audit' and p.proname = 'log'
), sys as (
  select (regexp_matches(p.prosrc, '''([a-z_]+)''', 'g'))[1] as ev
  from pg_proc p join pg_namespace n on n.oid = p.pronamespace
  where n.nspname in ('app', 'api', 'private', 'jobs', 'audit')
    and not (n.nspname = 'audit' and p.proname = 'log')
    and (p.prosrc ~* 'insert\s+into\s+audit\.events' or p.prosrc ~ 'private\.purge_entries\(')
  union select unnest(array['deploy', 'db_manual_access'])
)
select 'allowed' as k, ev from allowed
union all select 'reserved', ev from reserved
union all select 'system', ev from sys where ev in (select ev from allowed);
select set_eq($$ select ev from audit_ev where k = 'system' $$,
  array['space_member_change', 'unfinished_user_purged', 'entry_purged', 'purge_voided',
        'deploy', 'db_manual_access', 'wa_linked', 'wa_unlinked',
        'account_deletion_requested', 'account_deletion_cancelled', 'account_closed',
        'beta_invite_created', 'beta_invite_revoked', 'signup_mode_changed', 'signup_cap_changed',
        'space_separated'],
  'event sistem terdeteksi dari fungsi DEFINER/owner + skrip host');
select is_empty($$
  select ev from audit_ev where k = 'system'
  except select ev from audit_ev where k = 'reserved' $$,
  'setiap event sistem ada di daftar reserved audit.log');
select is_empty($$
  select ev from audit_ev where k = 'reserved'
  except select ev from audit_ev where k = 'allowed' $$,
  'daftar reserved audit.log bagian dari CHECK audit.events');

select * from finish();
rollback;
