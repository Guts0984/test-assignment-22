import { useEffect, useState } from 'react';
import { useServices } from '@/shared/model/services';
import { Button, Txt } from '@/shared/ui/kit';
import { acceptInvite, inviteErrorText, previewInvite, type InvitePreview } from '../model/invite';

export function AcceptInvite({ code, onJoined }: { code: string; onJoined: (id: string) => void }) {
  const { sync } = useServices();
  const [preview, setPreview] = useState<InvitePreview>();
  const [failure, setFailure] = useState('');
  const [busy, setBusy] = useState(false);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let current = true;
    void previewInvite(code).then((reply) => {
      if (!current) return;
      if (reply.ok) setPreview(reply.value);
      else setFailure(inviteErrorText(reply.error.code));
    });
    return () => {
      current = false;
    };
  }, [code, attempt]);

  const join = async (): Promise<void> => {
    if (!preview) return;
    setBusy(true);
    const reply = preview.alreadyMember ? undefined : await acceptInvite(code);
    if (reply && !reply.ok) {
      setFailure(inviteErrorText(reply.error.code));
      setBusy(false);
      return;
    }
    await sync.request();
    onJoined(preview.groupId);
  };

  if (failure) {
    return (
      <>
        <Txt tone="danger">{failure}</Txt>
        <Button
          label="Try again"
          onPress={() => {
            setFailure('');
            setAttempt(attempt + 1);
          }}
        />
      </>
    );
  }
  if (!preview) return <Txt>Opening the invite…</Txt>;
  return (
    <>
      <Txt variant="title">{preview.groupName}</Txt>
      <Txt tone="muted">{`${preview.memberCount} members`}</Txt>
      <Button
        testID="accept-invite"
        label={preview.alreadyMember ? 'Open group' : 'Join group'}
        disabled={busy}
        onPress={() => void join()}
      />
    </>
  );
}
