import { randomUUID } from 'node:crypto';
import { resolveProviderRoute } from '@customer-ops/channels/provider-routing';
import type { ChannelsDatabaseSchema } from '@customer-ops/channels';
import type { InboxConfig } from '@customer-ops/config';
import type { DatabaseRuntime } from '@customer-ops/database';
import { BadRequestException, NotFoundException } from '@nestjs/common';
import { replyWindowOpen, sendTestNumberText } from './whatsapp-adapter';

interface Thread {
  id: string;
  workspace_id: string;
  channel_id: string;
  peer: string;
}
interface Message {
  id: string;
  workspace_id: string;
  thread_id: string;
  provider_id: string | null;
  body: string;
  direction: 'in' | 'out';
  status: 'received' | 'sending' | 'accepted' | 'failed' | 'unknown';
  happened_at: Date;
}
interface Schema extends ChannelsDatabaseSchema {
  inbox_threads: Thread;
  inbox_messages: Message;
  inbox_failed_deliveries: { workspace_id: string; channel_id: string; provider_id: string };
}

export class InboxService {
  private readonly db: DatabaseRuntime<Schema>;
  constructor(
    database: DatabaseRuntime,
    readonly config: InboxConfig,
  ) {
    this.db = database as unknown as DatabaseRuntime<Schema>;
  }
  private get provider() {
    return this.config.mode === 'simulated' ? 'mock.provider' : 'meta.whatsapp';
  }
  async connected(workspace: string) {
    const row = await this.db.executor
      .selectFrom('channels')
      .select('id')
      .where('workspace_id', '=', workspace)
      .where('external_ref', '=', this.config.phoneNumberId)
      .where('provider_key', '=', this.provider)
      .where('status', '=', 'active')
      .executeTakeFirst();
    return { connected: Boolean(row), mode: this.config.mode };
  }
  async receive(phone: string, peer: string, id: string, body: string, time: Date) {
    if (phone !== this.config.phoneNumberId || peer !== this.config.recipient) return;
    if (
      !id ||
      id.length > 512 ||
      !body ||
      [...body].length > 4096 ||
      !Number.isFinite(time.getTime()) ||
      time.getTime() > Date.now()
    )
      throw new BadRequestException();
    const route = await resolveProviderRoute(this.db, this.provider, phone);
    if (route?.status !== 'active') return;
    await this.db.executor.transaction().execute(async (tx) => {
      const channel = await tx
        .selectFrom('channels')
        .select('id')
        .where('id', '=', route.channelId)
        .where('workspace_id', '=', route.workspaceId)
        .where('status', '=', 'active')
        .forShare()
        .executeTakeFirst();
      if (!channel) return;
      const thread = await tx
        .insertInto('inbox_threads')
        .values({
          id: randomUUID(),
          workspace_id: route.workspaceId,
          channel_id: route.channelId,
          peer,
        })
        .onConflict((c) => c.columns(['channel_id', 'peer']).doUpdateSet({ peer }))
        .returning('id')
        .executeTakeFirstOrThrow();
      await tx
        .insertInto('inbox_messages')
        .values({
          id: randomUUID(),
          workspace_id: route.workspaceId,
          thread_id: thread.id,
          provider_id: id,
          body,
          direction: 'in',
          status: 'received',
          happened_at: time,
        })
        .onConflict((c) => c.columns(['workspace_id', 'provider_id']).doNothing())
        .execute();
    });
  }
  async recordFailure(phone: string, peer: string, id: string) {
    if (
      phone !== this.config.phoneNumberId ||
      peer !== this.config.recipient ||
      !id ||
      id.length > 512
    )
      return;
    const route = await resolveProviderRoute(this.db, this.provider, phone);
    if (!route) return;
    await this.db.executor
      .insertInto('inbox_failed_deliveries')
      .values({ workspace_id: route.workspaceId, channel_id: route.channelId, provider_id: id })
      .onConflict((c) => c.columns(['workspace_id', 'channel_id', 'provider_id']).doNothing())
      .execute();
  }
  list(workspace: string) {
    return this.db.executor
      .selectFrom('inbox_threads')
      .select(['id', 'peer'])
      .where('workspace_id', '=', workspace)
      .orderBy('id')
      .execute();
  }
  async detail(workspace: string, id: string) {
    const thread = await this.db.executor
      .selectFrom('inbox_threads')
      .select(['id', 'peer', 'channel_id'])
      .where('workspace_id', '=', workspace)
      .where('id', '=', id)
      .executeTakeFirst();
    if (!thread) throw new NotFoundException();
    const rows = await this.db.executor
      .selectFrom('inbox_messages as m')
      .leftJoin('inbox_failed_deliveries as f', (join) =>
        join
          .onRef('f.workspace_id', '=', 'm.workspace_id')
          .onRef('f.provider_id', '=', 'm.provider_id')
          .on('f.channel_id', '=', thread.channel_id),
      )
      .select([
        'm.id',
        'm.body',
        'm.direction',
        'm.status',
        'm.happened_at',
        'f.provider_id as failed',
      ])
      .where('m.workspace_id', '=', workspace)
      .where('m.thread_id', '=', id)
      .orderBy('m.happened_at')
      .orderBy('m.id')
      .execute();
    const messages = rows.map(({ failed, ...m }) => ({
      ...m,
      status:
        failed && m.direction === 'out'
          ? 'failed'
          : m.status === 'sending' && Date.now() - m.happened_at.getTime() > 60000
            ? 'unknown'
            : m.status,
    }));
    const latest = messages.filter((m) => m.direction === 'in').at(-1);
    return {
      thread,
      messages,
      canReply: Boolean(latest && replyWindowOpen(latest.happened_at, new Date())),
    };
  }
  async reply(workspace: string, id: string, key: string, body: string) {
    if (!body.trim() || [...body].length > 4096) throw new BadRequestException();
    const { thread, canReply } = await this.detail(workspace, id);
    if (!canReply) return { status: 'window_closed' };
    const channel = await this.db.executor
      .selectFrom('channels')
      .select('id')
      .where('id', '=', thread.channel_id)
      .where('workspace_id', '=', workspace)
      .where('provider_key', '=', this.provider)
      .where('external_ref', '=', this.config.phoneNumberId)
      .where('status', '=', 'active')
      .executeTakeFirst();
    if (!channel) return { status: 'disconnected' };
    const sent = await this.db.executor
      .insertInto('inbox_messages')
      .values({
        id: key,
        workspace_id: workspace,
        thread_id: id,
        provider_id: null,
        body,
        direction: 'out',
        status: 'sending',
        happened_at: new Date(),
      })
      .onConflict((c) => c.column('id').doNothing())
      .returning('id')
      .executeTakeFirst();
    if (!sent) {
      const old = await this.db.executor
        .selectFrom('inbox_messages')
        .select(['status', 'body'])
        .where('workspace_id', '=', workspace)
        .where('thread_id', '=', id)
        .where('id', '=', key)
        .where('direction', '=', 'out')
        .executeTakeFirst();
      if (!old || old.body !== body) throw new BadRequestException();
      return { status: old.status };
    }
    let providerId: string | null = null;
    let status: Message['status'] = 'accepted';
    try {
      if (this.config.mode === 'meta-test')
        providerId = await sendTestNumberText(this.config, thread.peer, body);
      else if (body === '[fail]') status = 'failed';
      else providerId = 'sim-' + key;
    } catch (error) {
      status =
        error instanceof Error && error.message === 'provider_send_failed' ? 'failed' : 'unknown';
    }
    await this.db.executor
      .updateTable('inbox_messages')
      .set({ status, provider_id: providerId })
      .where('workspace_id', '=', workspace)
      .where('thread_id', '=', id)
      .where('id', '=', key)
      .execute();
    return { status };
  }
}
