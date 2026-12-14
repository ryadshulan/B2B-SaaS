import type { InboxConfig } from '@customer-ops/config';
import type { DatabaseRuntime } from '@customer-ops/database';
import type { StructuredLogger } from '@customer-ops/logger';
import { Module, type DynamicModule } from '@nestjs/common';
import { AccessModule } from '../access/access.module';
import type { AuthHttpConfig } from '../auth/auth-config';
import { DATABASE_RUNTIME } from '../database/database.module';
import { InboxService } from './inbox-service';
import { InboxController, WebhookController } from './inbox.controller';

@Module({})
export class InboxModule {
  static register(
    config: InboxConfig,
    auth: AuthHttpConfig,
    logger: StructuredLogger,
  ): DynamicModule {
    return {
      module: InboxModule,
      imports: [AccessModule.register(auth, logger)],
      controllers: [InboxController, WebhookController],
      providers: [
        {
          provide: InboxService,
          inject: [DATABASE_RUNTIME],
          useFactory: (db: DatabaseRuntime) => new InboxService(db, config),
        },
      ],
    };
  }
}
