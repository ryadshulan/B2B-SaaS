import type { DatabaseRuntime } from '@customer-ops/database';
import type { WorkspaceId } from '@customer-ops/tenancy';
import type { ChannelId, ChannelsDatabaseSchema } from './types';
import { validateChannelExternalRef, validateChannelProviderKey } from './validation';

/** Internal provider ingress only. The result does not establish user authorization. */
export async function resolveProviderRoute<Schema>(
  database: DatabaseRuntime<Schema>,
  providerKey: unknown,
  externalRef: unknown,
) {
  const channels = database as unknown as DatabaseRuntime<ChannelsDatabaseSchema>;
  const row = await channels.executor
    .selectFrom('channels')
    .select(['id', 'workspace_id', 'status'])
    .where('provider_key', '=', validateChannelProviderKey(providerKey))
    .where('external_ref', '=', validateChannelExternalRef(externalRef))
    .executeTakeFirst();
  if (!row) return undefined;
  return {
    channelId: row.id as ChannelId,
    workspaceId: row.workspace_id as WorkspaceId,
    status: row.status,
  };
}
