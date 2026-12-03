// The APNs/FCM stand-in. messageId makes a resend of the same batch a single notification.
export type PushMessage = {
  readonly messageId: string;
  readonly token: string;
  readonly platform: 'ios' | 'android';
  readonly title: string;
  readonly body: string;
  readonly url: string;
};

export type SendPush = (message: PushMessage) => Promise<void>;

export const httpPush =
  (deps: { url: string; apiKey: string }): SendPush =>
  async (message) => {
    const response = await fetch(new URL('/send', deps.url), {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${deps.apiKey}` },
      body: JSON.stringify(message),
      signal: AbortSignal.timeout(3_000),
    });
    if (!response.ok) throw new Error(`push provider: HTTP ${response.status}`);
  };
