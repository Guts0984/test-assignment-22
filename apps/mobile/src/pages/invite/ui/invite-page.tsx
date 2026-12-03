import { useRouter } from 'expo-router';
import { AcceptInvite } from '@/features/invite';
import { Screen } from '@/shared/ui/kit';

export function InvitePage({ code }: { code: string }) {
  const router = useRouter();
  return (
    <Screen>
      <AcceptInvite code={code} onJoined={(id) => router.replace(`/group/${id}`)} />
    </Screen>
  );
}
