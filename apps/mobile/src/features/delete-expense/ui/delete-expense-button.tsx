import { useState } from 'react';
import { deleteExpense } from '@kitty/shared/sync/local/commands';
import { useServices } from '@/shared/model/services';
import { Button } from '@/shared/ui/kit';

export function DeleteExpenseButton(props: { expenseId: string; onDeleted: () => void }) {
  const { db, now, newId, sync } = useServices();
  const [confirming, setConfirming] = useState(false);

  const remove = async (): Promise<void> => {
    await deleteExpense({ db, now, newId }, props.expenseId);
    void sync.request();
    props.onDeleted();
  };

  return (
    <Button
      testID="delete-expense"
      kind="danger"
      label={confirming ? 'Confirm delete' : 'Delete expense'}
      onPress={() => (confirming ? void remove() : setConfirming(true))}
    />
  );
}
