import { useEffect } from 'react';
import { useRouter } from 'expo-router';
import { Pressable } from 'react-native';
import { formatMoney } from '@kitty/shared/money/format';
import { myBalanceText } from '@/entities/balance';
import { listGroups } from '@/entities/group';
import { CreateGroupForm } from '@/features/create-group';
import { SignOutButton } from '@/features/session';
import { Notices } from '@/widgets/notices';
import { useLocalQuery, useSyncStatus, useUser } from '@/shared/model/services';
import { perf } from '@/shared/perf';
import { Card, Screen, Txt } from '@/shared/ui/kit';

export function GroupsPage() {
  const router = useRouter();
  const user = useUser();
  const status = useSyncStatus();
  const userId = user?.userId ?? '';
  const { data = [] } = useLocalQuery(['groups', userId], (db) => listGroups(db, userId));
  const open = (id: string) => {
    perf.start('group-open');
    router.push(`/group/${id}`);
  };
  const shown = data.length > 0;
  useEffect(() => {
    if (shown) requestAnimationFrame(() => perf.once('groups-ready'));
  }, [shown]);

  return (
    <Screen>
      <Txt variant="title">Your groups</Txt>
      {status === 'offline' ? (
        <Txt tone="warning" testID="offline">
          Offline. Changes are kept and sent later.
        </Txt>
      ) : null}
      <Notices groupId="" />
      {data.map((group) => (
        <Pressable key={group.id} accessibilityRole="button" onPress={() => open(group.id)}>
          <Card>
            <Txt variant="heading">{group.name}</Txt>
            <Txt tone={group.myNetMinor < 0 ? 'danger' : 'positive'}>
              {myBalanceText(group.myNetMinor, (m) => formatMoney(m, group.baseCurrency))}
            </Txt>
          </Card>
        </Pressable>
      ))}
      <CreateGroupForm onCreated={open} />
      <SignOutButton />
    </Screen>
  );
}
