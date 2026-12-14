import { sql, type Migration } from 'kysely';

export const inbox: Migration = {
  async up(db) {
    await sql`create table inbox_threads (
      id uuid primary key, workspace_id uuid not null, channel_id uuid not null,
      peer text not null, unique(channel_id, peer), unique(id, workspace_id),
      foreign key(channel_id,workspace_id) references channels(id,workspace_id)
    )`.execute(db);
    await sql`create table inbox_messages (
      id uuid primary key, workspace_id uuid not null, thread_id uuid not null,
      provider_id text, body text not null, direction text not null check(direction in ('in','out')),
      status text not null check(status in ('received','sending','accepted','failed','unknown')),
      happened_at timestamptz not null,
      unique(workspace_id,provider_id), foreign key(thread_id,workspace_id) references inbox_threads(id,workspace_id)
    )`.execute(db);
    await sql`create index inbox_messages_thread_time on inbox_messages(workspace_id,thread_id,happened_at)`.execute(
      db,
    );
    await sql`create table inbox_failed_deliveries (
      workspace_id uuid not null, channel_id uuid not null, provider_id text not null,
      primary key(workspace_id, channel_id, provider_id),
      foreign key(channel_id, workspace_id) references channels(id, workspace_id)
    )`.execute(db);
  },
  async down(db) {
    await db.schema.dropTable('inbox_failed_deliveries').execute();
    await db.schema.dropTable('inbox_messages').execute();
    await db.schema.dropTable('inbox_threads').execute();
  },
};
