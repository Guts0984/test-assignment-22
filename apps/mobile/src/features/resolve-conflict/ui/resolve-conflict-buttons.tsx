import { resolveConflict } from '@kitty/shared/sync/local/commands';
import { useServices } from '@/shared/model/services';
import { Button, Row } from '@/shared/ui/kit';

export function ResolveConflictButtons({ expenseId }: { expenseId: string }) {
  const { db, now, newId, sync } = useServices();
  const choose = async (choice: 'mine' | 'theirs'): Promise<void> => {
    await resolveConflict({ db, now, newId }, expenseId, choice);
    void sync.request();
  };
  return (
    <Row>
      <Button testID="keep-mine" label="Keep mine" onPress={() => void choose('mine')} />
      <Button
        testID="keep-theirs"
        kind="secondary"
        label="Keep theirs"
        onPress={() => void choose('theirs')}
      />
    </Row>
  );
}
