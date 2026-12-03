import { Image } from 'react-native';
import { Button, Row, Txt } from '@/shared/ui/kit';
import { pickReceipt } from '../model/pick';

export function ReceiptPicker(props: {
  uri?: string;
  onChange: (uri: string | undefined) => void;
}) {
  const pick = async (source: 'camera' | 'library'): Promise<void> => {
    const uri = await pickReceipt(source);
    if (uri) props.onChange(uri);
  };
  return (
    <>
      <Txt variant="small" tone="muted">
        Receipt photo
      </Txt>
      {props.uri ? (
        <Image
          accessibilityLabel="Receipt preview"
          source={{ uri: props.uri }}
          style={{ width: '100%', aspectRatio: 3 / 4, borderRadius: 8 }}
          resizeMode="contain"
        />
      ) : null}
      <Row>
        <Button kind="secondary" label="Take photo" onPress={() => void pick('camera')} />
        <Button
          testID="pick-receipt"
          kind="secondary"
          label="Choose photo"
          onPress={() => void pick('library')}
        />
        {props.uri ? (
          <Button kind="danger" label="Remove photo" onPress={() => props.onChange(undefined)} />
        ) : null}
      </Row>
    </>
  );
}
