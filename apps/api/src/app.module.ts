import { loadInboxConfig } from '@customer-ops/config';
import { InboxModule } from './inbox/inbox.module';
import type { DatabaseRuntime } from '@customer-ops/database';
import type { StructuredLogger } from '@customer-ops/logger';
import { Module, type DynamicModule } from '@nestjs/common';
import type { AuthHttpConfig } from './auth/auth-config';
import { ChannelsModule } from './channels/channels.module';
import { DatabaseModule } from './database/database.module';
import { HealthModule } from './health/health.module';
import { TeamsModule } from './teams/teams.module';

@Module({})
export class AppModule {
  static register(
    database: DatabaseRuntime,
    authConfig: AuthHttpConfig,
    logger: StructuredLogger,
  ): DynamicModule {
    const inbox = loadInboxConfig();
    return {
      module: AppModule,
      imports: [
        DatabaseModule.register(database),
        HealthModule,
        TeamsModule.register(authConfig, logger),
        ChannelsModule.register(authConfig, logger),
        ...(inbox ? [InboxModule.register(inbox, authConfig, logger)] : []),
      ],
    };
  }
}
