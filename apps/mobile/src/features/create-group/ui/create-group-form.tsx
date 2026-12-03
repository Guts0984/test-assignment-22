import { useState } from 'react';
import { CURRENCY_CODES, type Currency } from '@kitty/shared/money/currency';
import { textSchema } from '@kitty/shared/schemas/common';
import { createGroup } from '@kitty/shared/sync/local/commands';
import { useServices, useUser } from '@/shared/model/services';
import { Button, Input, Row, Txt } from '@/shared/ui/kit';

/** Works offline: the group is created locally and sent later. */
export function CreateGroupForm({ onCreated }: { onCreated: (groupId: string) => void }) {
  const services = useServices();
  const user = useUser();
  const [name, setName] = useState('');
  const [currency, setCurrency] = useState<Currency>('UAH');
  const [error, setError] = useState('');

  const submit = async (): Promise<void> => {
    const parsed = textSchema(80).safeParse(name);
    if (!parsed.success || !user) return setError('Enter a group name.');
    setError('');
    const groupId = await createGroup(
      { db: services.db, now: services.now, newId: services.newId },
      { name: parsed.data, baseCurrency: currency, ...user },
    );
    setName('');
    void services.sync.request();
    onCreated(groupId);
  };

  return (
    <>
      <Input
        testID="group-name"
        label="New group name"
        value={name}
        onChangeText={setName}
        error={error}
      />
      <Txt variant="small" tone="muted">
        Base currency
      </Txt>
      <Row>
        {CURRENCY_CODES.map((code) => (
          <Button
            key={code}
            kind="secondary"
            label={code}
            selected={code === currency}
            onPress={() => setCurrency(code)}
          />
        ))}
      </Row>
      <Button testID="create-group" label="Create group" onPress={() => void submit()} />
    </>
  );
}
