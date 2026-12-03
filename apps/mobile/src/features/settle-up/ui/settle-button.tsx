import { useRef, useState } from 'react';
import { settleSuggested } from '@kitty/shared/sync/local/commands';
import { formatDigits, parseAmount } from '@kitty/shared/money/format';
import type { Currency } from '@kitty/shared/money/currency';
import { amountSchema } from '@kitty/shared/schemas/common';
import { useServices, useUser } from '@/shared/model/services';
import { Button, Input } from '@/shared/ui/kit';

type Props = {
  groupId: string;
  currency: Currency;
  transfer: { from: string; to: string; amountMinor: number; priorCount: number };
};

/** "I paid Anya": the suggested amount can be changed for a partial payment. */
export function SettleButton({ groupId, currency, transfer }: Props) {
  const { db, now, newId, sync } = useServices();
  const user = useUser();
  const [open, setOpen] = useState(false);
  const [amount, setAmount] = useState('');
  const [error, setError] = useState('');
  const busy = useRef(false);

  const record = async (): Promise<void> => {
    const parsed = amountSchema.safeParse(parseAmount(amount, currency));
    if (!parsed.success) return setError('Enter an amount.');
    // A second tap before the screen updates records nothing: same id, and a lock.
    if (busy.current || !user) return;
    busy.current = true;
    await settleSuggested({ db, now, newId }, user.userId, {
      ...transfer,
      groupId,
      amountMinor: parsed.data,
    });
    busy.current = false;
    setOpen(false);
    void sync.request();
  };

  if (!open) {
    return (
      <Button
        testID="settle-up"
        kind="secondary"
        label="Settle up"
        onPress={() => {
          setAmount(formatDigits(transfer.amountMinor, currency).replace(/,/g, ''));
          setOpen(true);
        }}
      />
    );
  }
  return (
    <>
      <Input
        label={`Amount paid (${currency})`}
        value={amount}
        onChangeText={setAmount}
        keyboardType="decimal-pad"
        error={error}
      />
      <Button testID="confirm-settle" label="Record payment" onPress={() => void record()} />
    </>
  );
}
