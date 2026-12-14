import { createHmac } from 'node:crypto';
import { describe, it, expect, vi } from 'vitest';
import { authenticWebhook, replyWindowOpen, sendTestNumberText } from './whatsapp-adapter';

describe('test-number adapter', () => {
  it('authenticates the exact raw body', () => {
    const raw = Buffer.from('{"entry":[]}');
    const secret = 'unit-test-only';
    const signature = 'sha256=' + createHmac('sha256', secret).update(raw).digest('hex');
    expect(authenticWebhook(raw, signature, secret)).toBe(true);
    expect(authenticWebhook(Buffer.concat([raw, Buffer.from(' ')]), signature, secret)).toBe(false);
  });

  it('closes the text reply window exactly at 24 hours', () => {
    expect(replyWindowOpen(new Date(0), new Date(86399999))).toBe(true);
    expect(replyWindowOpen(new Date(0), new Date(86400000))).toBe(false);
  });

  it('sends only to the configured test recipient and reports provider rejection', async () => {
    const config = {
      graphVersion: 'v23.0',
      phoneNumberId: '1234',
      recipient: '15550100000',
      accessToken: 'fixture',
    };
    const request = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(Response.json({ messages: [{ id: 'wamid.test' }] }))
      .mockResolvedValueOnce(new Response(null, { status: 403 }));
    await expect(sendTestNumberText(config, '15550100001', 'test', request)).rejects.toThrow(
      'invalid_test_send',
    );
    expect(request).not.toHaveBeenCalled();
    await expect(sendTestNumberText(config, config.recipient, 'test', request)).resolves.toBe(
      'wamid.test',
    );
    await expect(sendTestNumberText(config, config.recipient, 'test', request)).rejects.toThrow(
      'provider_send_failed',
    );
  });
});
