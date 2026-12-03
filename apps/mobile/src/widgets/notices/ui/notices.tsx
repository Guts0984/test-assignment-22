import { dismissNotice, listNotices, noticeText } from '@/entities/expense';
import { useLocalQuery, useServices } from '@/shared/model/services';
import { Button, Card, Txt } from '@/shared/ui/kit';

/** Things the server refused, which the person has to know about. */
export function Notices({ groupId }: { groupId: string }) {
  const { db } = useServices();
  const { data = [] } = useLocalQuery(['notices', groupId], (d) => listNotices(d, groupId));
  return (
    <>
      {data.map((notice) => (
        <Card key={notice.id} testID="notice">
          <Txt tone="danger">{noticeText(notice)}</Txt>
          <Button
            kind="secondary"
            label="Dismiss"
            onPress={() => void dismissNotice(db, notice.id)}
          />
        </Card>
      ))}
    </>
  );
}
