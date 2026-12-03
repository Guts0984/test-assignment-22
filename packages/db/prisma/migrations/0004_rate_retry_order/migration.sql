-- Unfixable pending rates (a date the table will never cover) must not be picked for ever.
ALTER TABLE expenses ADD COLUMN rate_tried_at timestamptz(3);

CREATE INDEX expenses_rate_pending ON expenses (rate_tried_at NULLS FIRST, id)
  WHERE rate_status = 'pending' AND deleted_at IS NULL;
