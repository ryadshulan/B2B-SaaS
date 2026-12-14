import { randomBytes, createHmac } from 'node:crypto';
import { spawn } from 'node:child_process';
import { loadDatabaseConfigFromEnvironment, loadInboxConfig } from '@customer-ops/config';
import { createDatabase, migrateToLatest } from '@customer-ops/database';
import { createPostgresChannelService } from '@customer-ops/channels';
import { resolveProviderRoute } from '@customer-ops/channels/provider-routing';

const environment = process.env;
const password = environment.PILOT_PASSWORD;
if (environment.NODE_ENV === 'production' || !password || password.length < 12)
  throw new Error('Select local development and set PILOT_PASSWORD (12+ characters).');
const dbConfig = loadDatabaseConfigFromEnvironment();
const uri = new URL(dbConfig.url);
if (!['localhost', '127.0.0.1'].includes(uri.hostname))
  throw new Error('A local PostgreSQL instance is required.');
const schema = 'whatsapp_pilot';
const admin = createDatabase({ config: dbConfig });
try {
  await admin.executor.schema.createSchema(schema).ifNotExists().execute();
} finally {
  await admin.close();
}
uri.searchParams.set('options', '-csearch_path=' + schema);
Object.assign(environment, {
  DATABASE_URL: uri.toString(),
  NODE_ENV: 'development',
  APP_NAME: 'whatsapp-pilot',
  API_PORT: '3001',
  WEB_ORIGIN: 'http://localhost:3000',
});
environment.INBOX_MODE ??= 'simulated';
if (environment.INBOX_MODE === 'simulated') {
  environment.INBOX_APP_SECRET ??= randomBytes(32).toString('hex');
  environment.INBOX_VERIFY_TOKEN ??= randomBytes(24).toString('hex');
  environment.INBOX_PHONE_ID = '100000001';
  environment.INBOX_TEST_RECIPIENT = '15550100000';
}
const cfg = loadInboxConfig();
const db = createDatabase({ config: { ...dbConfig, url: uri.toString() } });
const children = [];
function stop() {
  for (const child of children) child.kill();
}
process.on('SIGINT', () => {
  stop();
});
process.on('SIGTERM', () => {
  stop();
});
process.on('exit', stop);
const base = 'http://127.0.0.1:3001/api/v1';
const email = 'agent@example.test';
async function post(path, body, cookie = '') {
  return fetch(base + path, {
    method: 'POST',
    headers: { origin: 'http://localhost:3000', 'content-type': 'application/json', cookie },
    body: JSON.stringify(body),
  });
}
try {
  await migrateToLatest(db, { migrationTableSchema: schema });
  const api = spawn(process.execPath, ['apps/api/dist/main.js'], {
    env: environment,
    stdio: 'inherit',
  });
  children.push(api);
  let ready = false;
  for (let n = 0; n < 80; n++) {
    if (api.exitCode !== null) throw new Error('Pilot API exited before startup.');
    if (
      await fetch('http://127.0.0.1:3001/ready')
        .then((r) => r.ok)
        .catch(() => false)
    ) {
      ready = true;
      break;
    }
    await new Promise((r) => setTimeout(r, 150));
  }
  if (!ready) throw new Error('Pilot API unavailable.');
  let auth = await post('/auth/login', { email, password });
  if (auth.status === 401) auth = await post('/auth/register', { email, password });
  if (!auth.ok) throw new Error('Pilot login failed. Reuse the original pilot password.');
  const cookie = auth.headers.get('set-cookie').split(';')[0];
  const list = await fetch(base + '/workspaces', { headers: { cookie } }).then((r) => r.json());
  let workspace = list.data.workspaces[0]?.id;
  if (!workspace) {
    const response = await post(
      '/organizations',
      { organizationName: 'شركة العرض', workspaceName: 'مساحة التجربة' },
      cookie,
    );
    if (!response.ok) throw new Error('Workspace setup failed.');
    workspace = (await response.json()).data.workspace.id;
  }
  const provider = cfg.mode === 'simulated' ? 'mock.provider' : 'meta.whatsapp';
  const mapped = await resolveProviderRoute(db, provider, cfg.phoneNumberId);
  if (mapped && (mapped.workspaceId !== workspace || mapped.status !== 'active'))
    throw new Error('Pilot channel unavailable.');
  if (!mapped) {
    const channels = createPostgresChannelService(db);
    const pending = await channels.createPendingChannel(workspace, {
      providerKey: provider,
      displayName: 'قناة التجربة',
    });
    await channels.bindExternalIdentity(workspace, pending.id, { externalRef: cfg.phoneNumberId });
  }
  if (cfg.mode === 'simulated') {
    const payload = JSON.stringify({
      object: 'whatsapp_business_account',
      entry: [
        {
          changes: [
            {
              field: 'messages',
              value: {
                metadata: { phone_number_id: cfg.phoneNumberId },
                messages: [
                  {
                    from: cfg.recipient,
                    id: 'pilot-' + new Date().toISOString().slice(0, 10),
                    timestamp: String(Math.floor(Date.now() / 1000)),
                    type: 'text',
                    text: { body: 'مرحبًا، أود متابعة طلبي التجريبي.' },
                  },
                ],
              },
            },
          ],
        },
      ],
    });
    const signature = 'sha256=' + createHmac('sha256', cfg.appSecret).update(payload).digest('hex');
    const receive = await fetch(base + '/provider/whatsapp', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-hub-signature-256': signature },
      body: payload,
    });
    if (!receive.ok) throw new Error('Signed fixture was rejected.');
  }
  const web = spawn(
    process.execPath,
    [
      'apps/web/node_modules/next/dist/bin/next',
      'start',
      'apps/web',
      '-H',
      '127.0.0.1',
      '-p',
      '3000',
    ],
    {
      env: { PATH: environment.PATH, SystemRoot: environment.SystemRoot, NODE_ENV: 'production' },
      stdio: 'inherit',
    },
  );
  children.push(web);
  console.log('Pilot: http://localhost:3000 | agent@example.test | ' + cfg.mode);
  for (const child of children) child.once('exit', stop);
} catch (error) {
  stop();
  throw error;
} finally {
  await db.close();
}
