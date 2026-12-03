import { useEffect, useState } from 'react';
import { useRouter } from 'expo-router';
import { formatMoney } from '@kitty/shared/money/format';
import type { Currency } from '@kitty/shared/money/currency';
import { shares } from '@kitty/shared/money/effect';
import { describeValue, getExpense } from '@/entities/expense';
import { listMembers, memberName } from '@/entities/group';
import { ReceiptView } from '@/features/attach-receipt';
import { DeleteExpenseButton } from '@/features/delete-expense';
import { ResolveConflictButtons } from '@/features/resolve-conflict';
import { ConflictView } from '@/widgets/conflict-view';
import { useLocalQuery, useServices } from '@/shared/model/services';
import { Button, Card, Screen, Txt } from '@/shared/ui/kit';
import { checkMissing, MISSING_TEXT, type Missing } from '../model/access';

function MissingExpense({ groupId, expenseId }: { groupId: string; expenseId: string }) {
  const { sync } = useServices();
  const [state, setState] = useState<Missing>('checking');
  useEffect(() => {
    let current = true;
    void checkMissing(groupId, expenseId).then(async (next) => {
      if (current) setState(next);
      if (next === 'syncing') await sync.request();
    });
    return () => {
      current = false;
    };
  }, [groupId, expenseId, sync]);
  return (
    <Screen>
      <Txt variant="title" testID="missing-expense">
        {MISSING_TEXT[state]}
      </Txt>
    </Screen>
  );
}

export function ExpensePage({ groupId, expenseId }: { groupId: string; expenseId: string }) {
  const router = useRouter();
  const expense = useLocalQuery(['expense', expenseId], (db) => getExpense(db, expenseId));
  const members = useLocalQuery(['members', groupId], (db) => listMembers(db, groupId));
  const nameOf = (id: string) => memberName(members.data ?? [], id);

  if (expense.isPending) return <Screen>{null}</Screen>;
  const found = expense.data;
  if (!found || found.groupId !== groupId) {
    return <MissingExpense groupId={groupId} expenseId={expenseId} />;
  }
  if (found.deleted) {
    return (
      <Screen>
        <Txt variant="title" testID="deleted">
          This expense was deleted
        </Txt>
        <Button label="Back to the group" onPress={() => router.replace(`/group/${groupId}`)} />
      </Screen>
    );
  }
  const { data, fx } = found;
  const currency = data.money.currency as Currency;
  const owed = shares(data, data.money.amountMinor);

  return (
    <Screen>
      <Txt variant="title">{data.title}</Txt>
      <Txt variant="heading" testID="expense-amount">
        {formatMoney(data.money.amountMinor, currency)}
      </Txt>
      <Txt tone="muted">{`${data.date} · ${data.category}`}</Txt>
      {fx.status === 'pending' ? <Txt tone="warning">Rate pending</Txt> : null}
      {found.pending ? <Txt tone="muted">Not sent yet</Txt> : null}
      <ConflictView
        expenseId={expenseId}
        currency={currency}
        nameOf={nameOf}
        actions={<ResolveConflictButtons expenseId={expenseId} />}
      />
      <Txt>{`Paid by ${describeValue('payers', data.payers, nameOf, currency)}`}</Txt>
      <Card>
        {[...owed].map(([userId, minor]) => (
          <Txt key={userId} testID={`share-${nameOf(userId)}`}>
            {`${nameOf(userId)}'s share ${formatMoney(minor, currency)}`}
          </Txt>
        ))}
      </Card>
      {data.note ? <Txt>{data.note}</Txt> : null}
      {data.receiptId ? <ReceiptView groupId={groupId} receiptId={data.receiptId} /> : null}
      {found.uploading ? <Txt tone="muted">Receipt is uploading…</Txt> : null}
      <Button
        testID="edit-expense"
        label="Edit"
        onPress={() => router.push(`/group/${groupId}/edit/${expenseId}`)}
      />
      <DeleteExpenseButton
        expenseId={expenseId}
        onDeleted={() => router.replace(`/group/${groupId}`)}
      />
    </Screen>
  );
}
