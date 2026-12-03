import { useState } from 'react';
import { call } from '@/shared/api/call';
import { groupsRemoveMember } from '@/shared/api/generated/client';
import { useServices } from '@/shared/model/services';
import { Button, Txt } from '@/shared/ui/kit';

/** Access is the server's decision, so this one needs a connection. */
export function RemoveMemberButton(props: { groupId: string; userId: string; name: string }) {
  const { sync } = useServices();
  const [confirming, setConfirming] = useState(false);
  const [failed, setFailed] = useState(false);

  const remove = async (): Promise<void> => {
    const reply = await call(() => groupsRemoveMember(props.groupId, props.userId));
    setFailed(!reply.ok);
    setConfirming(false);
    if (reply.ok) await sync.request();
  };

  return (
    <>
      <Button
        kind="danger"
        label={confirming ? `Confirm removing ${props.name}` : `Remove ${props.name}`}
        onPress={() => (confirming ? void remove() : setConfirming(true))}
      />
      {failed ? <Txt tone="danger">Removing needs a connection.</Txt> : null}
    </>
  );
}
