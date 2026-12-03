import type { ReactNode } from 'react';
import type { Currency } from '@kitty/shared/money/currency';
import { describeValue, FIELD_LABELS, listConflicts } from '@/entities/expense';
import { useLocalQuery } from '@/shared/model/services';
import { Card, Txt } from '@/shared/ui/kit';

type Props = {
  expenseId: string;
  currency: Currency;
  nameOf: (userId: string) => string;
  actions: ReactNode;
};

/** Both versions side by side; nothing is chosen for the person. */
export function ConflictView({ expenseId, currency, nameOf, actions }: Props) {
  const { data = [] } = useLocalQuery(['conflicts', expenseId], (db) =>
    listConflicts(db, expenseId),
  );
  if (data.length === 0) return null;
  return (
    <Card testID="conflict">
      <Txt variant="heading" tone="danger">
        Someone else changed this at the same time
      </Txt>
      {data.map((conflict) => (
        <Card key={conflict.field}>
          <Txt variant="small" tone="muted">
            {FIELD_LABELS[conflict.field] ?? conflict.field}
          </Txt>
          <Txt testID={`theirs-${conflict.field}`}>
            {`Current: ${describeValue(conflict.field, conflict.theirs, nameOf, currency)}`}
          </Txt>
          <Txt testID={`mine-${conflict.field}`}>
            {`Yours: ${describeValue(conflict.field, conflict.mine, nameOf, currency)}`}
          </Txt>
        </Card>
      ))}
      {actions}
    </Card>
  );
}
