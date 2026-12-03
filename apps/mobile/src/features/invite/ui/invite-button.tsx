import { useState } from 'react';
import { Share } from 'react-native';
import { Button, Txt } from '@/shared/ui/kit';
import { createInviteLink } from '../model/invite';

export function InviteButton({ groupId }: { groupId: string }) {
  const [link, setLink] = useState('');
  const [failed, setFailed] = useState(false);

  const share = async (): Promise<void> => {
    const url = await createInviteLink(groupId);
    setFailed(!url);
    if (!url) return;
    setLink(url);
    await Share.share({ message: url });
  };

  return (
    <>
      <Button
        testID="invite"
        kind="secondary"
        label="Invite by link"
        onPress={() => void share()}
      />
      {link ? (
        <Txt testID="invite-link" variant="small">
          {link}
        </Txt>
      ) : null}
      {failed ? <Txt tone="danger">Inviting needs a connection.</Txt> : null}
    </>
  );
}
