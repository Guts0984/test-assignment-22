-- Rules Prisma cannot express. Money correctness is enforced by the database itself.

ALTER TABLE users ADD CONSTRAINT users_email_lower CHECK (email = lower(email));

ALTER TABLE expenses
  ADD CONSTRAINT expenses_amount CHECK (amount_minor > 0 AND amount_minor <= 1000000000000),
  ADD CONSTRAINT expenses_rate CHECK (
    (rate_status = 'not_needed' AND rate_e9 IS NULL AND base_amount_minor IS NOT NULL)
    OR (rate_status = 'pending' AND rate_e9 IS NULL AND base_amount_minor IS NULL)
    OR (rate_status = 'fixed' AND rate_e9 > 0 AND base_amount_minor IS NOT NULL)
  );

ALTER TABLE settlements
  ADD CONSTRAINT settlements_amount CHECK (amount_minor > 0 AND amount_minor <= 1000000000000),
  ADD CONSTRAINT settlements_parties CHECK (from_user <> to_user);

ALTER TABLE group_members ADD CONSTRAINT members_role CHECK (role IN ('owner', 'member'));

ALTER TABLE receipts ADD CONSTRAINT receipts_status
  CHECK (status IN ('awaiting_upload', 'uploaded', 'verified', 'rejected'));

ALTER TABLE push_batches ADD CONSTRAINT push_batches_status
  CHECK (status IN ('open', 'sent', 'dropped'));

-- At most one open batch per device and group, so two workers group into the same push.
CREATE UNIQUE INDEX push_batches_one_open ON push_batches (device_id, group_id) WHERE status = 'open';

-- Debits equal credits for every expense and settlement, checked at commit.
CREATE FUNCTION assert_source_balanced() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  target uuid := COALESCE(NEW.source_id, OLD.source_id);
BEGIN
  IF (SELECT COALESCE(sum(net_minor), 0) FROM ledger_entries WHERE source_id = target) <> 0 THEN
    RAISE EXCEPTION 'ledger entries of % do not sum to zero', target USING ERRCODE = 'check_violation';
  END IF;
  RETURN NULL;
END $$;

CREATE CONSTRAINT TRIGGER ledger_balanced
  AFTER INSERT OR UPDATE OR DELETE ON ledger_entries
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION assert_source_balanced();

-- The materialized balances of a group always sum to zero.
CREATE FUNCTION assert_group_balanced() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  target uuid := COALESCE(NEW.group_id, OLD.group_id);
BEGIN
  IF (SELECT COALESCE(sum(net_minor), 0) FROM member_balances WHERE group_id = target) <> 0 THEN
    RAISE EXCEPTION 'balances of group % do not sum to zero', target USING ERRCODE = 'check_violation';
  END IF;
  RETURN NULL;
END $$;

CREATE CONSTRAINT TRIGGER group_balanced
  AFTER INSERT OR UPDATE OR DELETE ON member_balances
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION assert_group_balanced();

-- History is append-only.
CREATE FUNCTION reject_history_change() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'history is append-only' USING ERRCODE = 'check_violation';
END $$;

CREATE TRIGGER history_append_only BEFORE UPDATE OR DELETE ON history
  FOR EACH ROW EXECUTE FUNCTION reject_history_change();
