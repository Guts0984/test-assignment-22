import type { Currency } from '@kitty/shared/money/currency';
import { describeValue, FIELD_LABELS, listHistory } from '@/entities/expense';
import { listMembers, memberName } from '@/entities/group';
import { useLocalQuery } from '@/shared/model/services';
import { Card, Txt } from '@/shared/ui/kit';

const VERBS = { created: 'added', updated: 'changed', deleted: 'deleted' } as const;
const NOUNS = { expense: 'an expense', settlement: 'a payment', member: 'a member' } as const;

export function HistoryFeed({ groupId, currency }: { groupId: string; currency: Currency }) {
  const history = useLocalQuery(['history', groupId], (db) => listHistory(db.background, groupId));
  const members = useLocalQuery(['members', groupId], (db) => listMembers(db, groupId));
  const nameOf = (id: string) => memberName(members.data ?? [], id);

  return (
    <>
      {history.data?.length === 0 ? <Txt tone="muted">No changes yet.</Txt> : null}
      {history.data?.map((entry) => {
        const title = entry.changes.find((c) => c.field === 'title');
        const named = title ? ` "${String(title.new ?? title.old)}"` : '';
        return (
          <Card key={entry.id} testID="history-entry">
            <Txt>{`${nameOf(entry.actorId)} ${VERBS[entry.action]} ${NOUNS[entry.entityType]}${named}`}</Txt>
            {entry.action === 'updated' || entry.entityType === 'settlement'
              ? entry.changes.map((change) => (
                  <Txt key={change.field} variant="small" tone="muted">
                    {`${FIELD_LABELS[change.field] ?? change.field}: ${describeValue(change.field, change.old, nameOf, currency)} → ${describeValue(change.field, change.new, nameOf, currency)}`}
                  </Txt>
                ))
              : null}
            <Txt variant="small" tone="muted">
              {entry.at.slice(0, 16).replace('T', ' ')}
            </Txt>
          </Card>
        );
      })}
    </>
  );
}
