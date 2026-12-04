import { useState } from 'react';
import { useRouter } from 'expo-router';
import type { ExpenseData } from '@kitty/shared/schemas/expense';
import { getExpense } from '@/entities/expense';
import { getGroup, listMembers, memberName } from '@/entities/group';
import { queueReceipt, ReceiptPicker, processUploads } from '@/features/attach-receipt';
import { emptyForm, ExpenseFormView, formFromData, saveExpense } from '@/features/save-expense';
import { useDropLocalQuery, useLocalQuery, useServices, useUser } from '@/shared/model/services';
import { Button, Screen, Txt } from '@/shared/ui/kit';

const today = (now: Date): string =>
  [now.getFullYear(), now.getMonth() + 1, now.getDate()]
    .map((part) => String(part).padStart(2, '0'))
    .join('-');

export function ExpenseEditPage({ groupId, expenseId }: { groupId: string; expenseId?: string }) {
  const router = useRouter();
  const services = useServices();
  const userId = useUser()?.userId ?? '';
  const dropQuery = useDropLocalQuery();
  const [photo, setPhoto] = useState<string>();
  const [deleted, setDeleted] = useState(false);
  // The form keeps what the person saw when it opened, so only their changes are sent.
  const formKey = ['form', groupId, expenseId ?? 'new'];
  const initial = useLocalQuery(formKey, async (db) => {
    const group = await getGroup(db, userId, groupId);
    const members = await listMembers(db, groupId);
    const expense = expenseId ? await getExpense(db, expenseId) : null;
    if (!group || (expenseId && !expense)) return null;
    const active = members.filter((m) => m.active).map((m) => m.userId);
    return {
      members,
      deleted: expense?.deleted ?? false,
      receiptId: expense?.data.receiptId ?? null,
      form: expense
        ? formFromData(expense.data, active)
        : emptyForm({
            members: active,
            me: userId,
            currency: group.baseCurrency,
            today: today(services.now()),
          }),
    };
  });
  const [snapshot, setSnapshot] = useState<typeof initial.data>(undefined);
  if (snapshot === undefined && initial.data !== undefined) setSnapshot(initial.data);

  if (snapshot === undefined) return <Screen>{null}</Screen>;
  if (snapshot === null || deleted || initial.data?.deleted) {
    return (
      <Screen>
        <Txt variant="title" testID="deleted">
          {snapshot === null ? 'No access' : 'This expense was deleted'}
        </Txt>
        {snapshot !== null ? <Txt tone="muted">Your changes were not saved.</Txt> : null}
        <Button label="Back to the group" onPress={() => router.replace(`/group/${groupId}`)} />
      </Screen>
    );
  }

  const submit = async (data: ExpenseData): Promise<void> => {
    const saved = await saveExpense(services, { groupId, expenseId, data });
    if (saved.outcome === 'deleted') return setDeleted(true);
    if (photo) {
      await queueReceipt(services, {
        receiptId: services.newId(),
        groupId,
        expenseId: saved.expenseId,
        uri: photo,
      });
      void processUploads(services);
    }
    // The form is closing: the refresh after this save has no reason to read it again.
    dropQuery(formKey);
    router.back();
  };

  return (
    <Screen>
      <Txt variant="title">{expenseId ? 'Edit expense' : 'New expense'}</Txt>
      <ExpenseFormView
        initial={snapshot.form}
        receiptId={snapshot.receiptId}
        nameOf={(id) => memberName(snapshot.members, id)}
        onSubmit={submit}
      >
        <ReceiptPicker uri={photo} onChange={setPhoto} />
      </ExpenseFormView>
    </Screen>
  );
}
