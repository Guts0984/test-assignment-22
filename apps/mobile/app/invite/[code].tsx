import { useLocalSearchParams } from 'expo-router';
import { InvitePage } from '@/pages/invite';

export default function InviteRoute() {
  const { code } = useLocalSearchParams<{ code: string }>();
  return <InvitePage code={String(code)} />;
}
