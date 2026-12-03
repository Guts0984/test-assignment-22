import { useLocalSearchParams } from 'expo-router';
import { GroupPage } from '@/pages/group';

export default function GroupRoute() {
  const { groupId } = useLocalSearchParams<{ groupId: string }>();
  return <GroupPage groupId={String(groupId)} />;
}
