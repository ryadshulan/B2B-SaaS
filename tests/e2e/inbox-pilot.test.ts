import { createHmac, randomUUID } from 'node:crypto';
import type { WorkspaceId } from '@customer-ops/tenancy';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import {
  startChannelsApiTestHarness,
  type ChannelsApiTestHarness,
} from '../helpers/channels-api-test-harness';

describe('signed local inbox pilot', () => {
  let api: ChannelsApiTestHarness;
  const phone = '100000001',
    peer = '15550100000',
    secret = 'unit-test-signing-only';
  async function account() {
    const email = randomUUID() + '@example.test';
    const headers: Record<string, string> = {
      origin: api.webOrigin,
      'content-type': 'application/json',
    };
    const auth = await fetch(api.baseUrl + '/api/v1/auth/register', {
      method: 'POST',
      headers,
      body: JSON.stringify({ email, password: 'local-pilot-test-only' }),
    });
    headers.cookie = auth.headers.get('set-cookie')?.split(';')[0] ?? '';
    const result = await fetch(api.baseUrl + '/api/v1/organizations', {
      method: 'POST',
      headers,
      body: JSON.stringify({ organizationName: 'Example', workspaceName: 'Pilot' }),
    });
    const json = (await result.json()) as { data: { workspace: { id: WorkspaceId } } };
    headers['x-workspace-id'] = json.data.workspace.id;
    return { headers, workspace: json.data.workspace.id };
  }
  beforeAll(async () => {
    vi.stubEnv('NODE_ENV', 'test');
    vi.stubEnv('INBOX_MODE', 'simulated');
    vi.stubEnv('INBOX_PHONE_ID', phone);
    vi.stubEnv('INBOX_TEST_RECIPIENT', peer);
    vi.stubEnv('INBOX_APP_SECRET', secret);
    vi.stubEnv('INBOX_VERIFY_TOKEN', 'fixture-verify');
    api = await startChannelsApiTestHarness();
  });
  afterAll(async () => {
    try {
      await api?.close();
    } finally {
      vi.unstubAllEnvs();
    }
  });
  it('deduplicates signed input, isolates workspaces and persists idempotent replies and failed receipts', async () => {
    const a = await account(),
      b = await account();
    const channel = await api.channelService.createPendingChannel(a.workspace, {
      providerKey: 'mock.provider',
      displayName: 'Test',
    });
    await api.channelService.bindExternalIdentity(a.workspace, channel.id, { externalRef: phone });
    async function deliver(value: Record<string, unknown>, signed = true) {
      const body = JSON.stringify({
        object: 'whatsapp_business_account',
        entry: [
          {
            changes: [
              { field: 'messages', value: { metadata: { phone_number_id: phone }, ...value } },
            ],
          },
        ],
      });
      return fetch(api.baseUrl + '/api/v1/provider/whatsapp', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'x-hub-signature-256': signed
            ? 'sha256=' + createHmac('sha256', secret).update(body).digest('hex')
            : '',
        },
        body,
      });
    }
    const inbound = {
      messages: [
        {
          id: 'in-1',
          from: peer,
          type: 'text',
          text: { body: 'hello' },
          timestamp: String(Math.floor(Date.now() / 1000)),
        },
      ],
    };
    expect((await deliver(inbound, false)).status).toBe(403);
    expect((await Promise.all([deliver(inbound), deliver(inbound)])).map((r) => r.status)).toEqual([
      200, 200,
    ]);
    const base = api.baseUrl + '/api/v1/workspaces/current/inbox';
    const list = (await fetch(base, { headers: a.headers }).then((r) => r.json())) as {
      id: string;
    }[];
    expect(list).toHaveLength(1);
    const url = base + '/' + list[0]!.id;
    expect(await fetch(base, { headers: b.headers }).then((r) => r.json())).toEqual([]);
    expect((await fetch(url, { headers: b.headers })).status).toBe(404);
    expect(
      (await fetch(url, { headers: { ...b.headers, 'x-workspace-id': a.workspace } })).status,
    ).toBe(403);
    const key = randomUUID();
    const reply = () =>
      fetch(url + '/replies', {
        method: 'POST',
        headers: a.headers,
        body: JSON.stringify({ key, body: 'reply' }),
      });
    expect((await reply()).status).toBe(201);
    expect((await reply()).status).toBe(201);
    expect(
      (await deliver({ statuses: [{ id: 'sim-' + key, recipient_id: peer, status: 'failed' }] }))
        .status,
    ).toBe(200);
    const detail = (await fetch(url, { headers: a.headers }).then((r) => r.json())) as {
      messages: { status: string }[];
    };
    expect(detail.messages.map((m) => m.status)).toEqual(['received', 'failed']);
  });
});
