-- A batch is frozen before it is sent: events that arrive later open a new batch, so a
-- resend after a crash carries exactly the events of the first attempt.
ALTER TABLE push_batches DROP CONSTRAINT push_batches_status;
ALTER TABLE push_batches ADD CONSTRAINT push_batches_status
  CHECK (status IN ('open', 'sending', 'sent', 'dropped'));
