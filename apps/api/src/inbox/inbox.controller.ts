import {
  BadRequestException,
  Body,
  Controller,
  ForbiddenException,
  Get,
  Headers,
  HttpCode,
  Inject,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
  Req,
  UseGuards,
  type RawBodyRequest,
} from '@nestjs/common';
import type { Request } from 'express';
import { WorkspaceAccessGuard } from '../access/workspace-access.guard';
import {
  getWorkspaceAccessContext,
  type WorkspaceAccessRequest,
} from '../access/workspace-access-request';
import { RequirePermission, WorkspacePermissionGuard } from '../access/workspace-permission.guard';
import { SessionAuthGuard } from '../auth/session-auth.guard';
import { SameOriginGuard } from '../auth/same-origin.guard';
import { InboxService } from './inbox-service';
import { authenticWebhook } from './whatsapp-adapter';

interface Payload {
  object?: string;
  entry?: {
    changes?: {
      field?: string;
      value?: {
        metadata?: { phone_number_id?: string };
        statuses?: { id?: string; status?: string; recipient_id?: string }[];
        messages?: {
          type?: string;
          from?: string;
          id?: string;
          timestamp?: string;
          text?: { body?: string };
        }[];
      };
    }[];
  }[];
}

@Controller('provider/whatsapp')
export class WebhookController {
  constructor(@Inject(InboxService) private readonly inbox: InboxService) {}
  @Get()
  challenge(
    @Query('hub.mode') mode: string,
    @Query('hub.verify_token') token: string,
    @Query('hub.challenge') challenge: string,
  ) {
    if (
      mode !== 'subscribe' ||
      token !== this.inbox.config.verifyToken ||
      typeof challenge !== 'string'
    )
      throw new ForbiddenException();
    return challenge;
  }
  @Post()
  @HttpCode(200)
  async receive(
    @Req() req: RawBodyRequest<Request>,
    @Headers('x-hub-signature-256') signature: string,
    @Body() payload: Payload,
  ) {
    if (!req.rawBody || !authenticWebhook(req.rawBody, signature, this.inbox.config.appSecret))
      throw new ForbiddenException();
    if (payload?.object !== 'whatsapp_business_account' || !Array.isArray(payload.entry))
      throw new BadRequestException();
    for (const entry of payload.entry) {
      for (const change of entry.changes ?? []) {
        if (change.field !== 'messages') continue;
        const value = change.value;
        for (const status of value?.statuses ?? []) {
          if (
            status.status === 'failed' &&
            typeof status.id === 'string' &&
            typeof status.recipient_id === 'string'
          )
            await this.inbox.recordFailure(
              value?.metadata?.phone_number_id ?? '',
              status.recipient_id,
              status.id,
            );
        }
        for (const m of value?.messages ?? []) {
          if (m.type !== 'text') continue;
          if (
            typeof m.from !== 'string' ||
            typeof m.id !== 'string' ||
            typeof m.text?.body !== 'string' ||
            !/^\d{1,10}$/.test(m.timestamp ?? '')
          )
            throw new BadRequestException();
          await this.inbox.receive(
            value?.metadata?.phone_number_id ?? '',
            m.from,
            m.id,
            m.text.body,
            new Date(Number(m.timestamp) * 1000),
          );
        }
      }
    }
    return { received: true };
  }
}

@Controller('workspaces/current/inbox')
@UseGuards(SessionAuthGuard, WorkspaceAccessGuard, WorkspacePermissionGuard)
@RequirePermission('channel.read')
export class InboxController {
  constructor(@Inject(InboxService) private readonly inbox: InboxService) {}
  @Get('connection') connection(@Req() req: WorkspaceAccessRequest) {
    return this.inbox.connected(getWorkspaceAccessContext(req).workspaceId);
  }
  @Get() list(@Req() req: WorkspaceAccessRequest) {
    return this.inbox.list(getWorkspaceAccessContext(req).workspaceId);
  }
  @Get(':id') detail(@Req() req: WorkspaceAccessRequest, @Param('id', ParseUUIDPipe) id: string) {
    return this.inbox.detail(getWorkspaceAccessContext(req).workspaceId, id);
  }
  @Post(':id/replies')
  @UseGuards(SameOriginGuard)
  reply(
    @Req() req: WorkspaceAccessRequest,
    @Param('id', ParseUUIDPipe) id: string,
    @Body('key', ParseUUIDPipe) key: string,
    @Body('body') body: unknown,
  ) {
    const context = getWorkspaceAccessContext(req);
    if (!['owner', 'admin', 'supervisor', 'agent'].includes(context.role))
      throw new ForbiddenException();
    if (typeof body !== 'string') throw new BadRequestException();
    return this.inbox.reply(context.workspaceId, id, key, body);
  }
}
