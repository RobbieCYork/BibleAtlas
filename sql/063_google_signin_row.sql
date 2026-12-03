-- ============================================================================
-- 063_google_signin_row.sql — THE feature_release ROW FOR "CONTINUE WITH GOOGLE"
--
-- STATUS: WRITTEN. **NOT APPLIED TO PRODUCTION.**
--   Apply with: node automation/manager/apply-063/run-063.mjs   (prints ALL OK)
--
-- The Continue with Google button (commit 48f5753) is drawn only when feature_release has a row
-- google_signin with live = true. set_feature_stage() (sql/039 s4) only UPDATEs existing rows and
-- raises "unknown feature" for any other key, so the owner's Features tab cannot switch Google
-- sign-in on until the row exists. This inserts it, as live = false: the button stays hidden, exactly
-- as today. The owner then flips it in Admin Console > Features, which is audited like every other
-- stage change.
--
-- Data only. It does not touch set_feature_stage(), current_user_is_owner(), any policy or any grant.
-- IDEMPOTENT: on conflict do nothing, so re-running never changes an existing row (it will not turn
-- the button back off after the owner has turned it on).
-- Rollback: delete from feature_release where feature = 'google_signin';  (no log rows reference it
-- until the owner has flipped it once; after that, feature_release_log's FK is on delete restrict.)
-- ============================================================================

insert into feature_release (feature, live) values ('google_signin', false)
on conflict (feature) do nothing;
