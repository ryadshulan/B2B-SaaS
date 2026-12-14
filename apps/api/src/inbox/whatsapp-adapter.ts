import { createHmac, timingSafeEqual } from 'node:crypto';

export function authenticWebhook(
  raw: Buffer,
  signature: string | undefined,
  secret: string,
): boolean {
  if (!secret || !signature || !/^sha256=[a-f0-9]{64}$/.test(signature)) return false;
  const expected = createHmac('sha256', secret).update(raw).digest();
  return timingSafeEqual(expected, Buffer.from(signature.slice(7), 'hex'));
}

export function replyWindowOpen(lastInbound: Date, now: Date): boolean {
  const elapsed = now.getTime() - lastInbound.getTime();
  return elapsed >= 0 && elapsed < 24 * 60 * 60 * 1000;
}

export interface TestNumberConfig {
  graphVersion: string;
  phoneNumberId: string;
  recipient: string;
  accessToken: string;
}

/** Single explicitly configured Meta test number and test recipient. */
export async function sendTestNumberText(
  config: TestNumberConfig,
  recipient: string,
  body: string,
  request: typeof fetch = fetch,
): Promise<string> {
  if (
    !/^v\d+\.\d+$/.test(config.graphVersion) ||
    !/^\d+$/.test(config.phoneNumberId) ||
    !/^\d{6,15}$/.test(recipient) ||
    recipient !== config.recipient ||
    !config.accessToken ||
    !body.trim() ||
    [...body].length > 4096
  )
    throw new Error('invalid_test_send');
  const response = await request(
    `https://graph.facebook.com/${config.graphVersion}/${config.phoneNumberId}/messages`,
    {
      method: 'POST',
      redirect: 'error',
      signal: AbortSignal.timeout(10000),
      headers: {
        authorization: `Bearer ${config.accessToken}`,
        'content-type': 'application/json',
      },
      body: JSON.stringify({
        messaging_product: 'whatsapp',
        to: recipient,
        type: 'text',
        text: { body },
      }),
    },
  );
  if (!response.ok) throw new Error('provider_send_failed');
  const result = (await response.json()) as { messages?: { id?: unknown }[] };
  const id = result.messages?.[0]?.id;
  if (typeof id !== 'string' || !id) throw new Error('provider_response_invalid');
  return id;
}
