import { useEffect, useState } from 'react';
import { Image } from 'react-native';
import { z } from 'zod';
import { call } from '@/shared/api/call';
import { receiptsUrl } from '@/shared/api/generated/client';
import { Txt } from '@/shared/ui/kit';

const urlSchema = z.object({ url: z.string() });

/** Asks for a short-lived link each time; the bucket itself is private. */
export function ReceiptView({ groupId, receiptId }: { groupId: string; receiptId: string }) {
  const [url, setUrl] = useState('');
  const [note, setNote] = useState('Loading the receipt…');

  useEffect(() => {
    let current = true;
    void call(() => receiptsUrl(groupId, receiptId)).then((reply) => {
      if (!current) return;
      if (reply.ok) setUrl(urlSchema.parse(reply.value).url);
      else {
        setNote(
          reply.error.code === 'NETWORK'
            ? 'The receipt needs a connection.'
            : 'The receipt is not available yet.',
        );
      }
    });
    return () => {
      current = false;
    };
  }, [groupId, receiptId]);

  if (!url) return <Txt tone="muted">{note}</Txt>;
  return (
    <Image
      testID="receipt-image"
      accessibilityLabel="Receipt"
      source={{ uri: url }}
      style={{ width: '100%', aspectRatio: 3 / 4 }}
      resizeMode="contain"
    />
  );
}
