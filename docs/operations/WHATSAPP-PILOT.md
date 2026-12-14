# WhatsApp Center local pilot

Use Node 22+, pnpm 10.28.1 and PostgreSQL 17. Run from the repository root on the pilot branch. The API and web server listen on loopback. Use a local PostgreSQL database with a login that can create the separate `whatsapp_pilot` schema.

1. Start the development database with `docker compose up -d postgres` and wait until healthy.
2. Run `pnpm install --frozen-lockfile` followed by `pnpm exec turbo build --filter=@customer-ops/api --filter=@customer-ops/web`.
3. Set `DATABASE_URL` to the local development URL in .env.example, or use the repository's local .env. Set `PILOT_PASSWORD` to a private local password of at least 12 characters. Reuse it on subsequent runs.
4. Run `node infra/scripts/whatsapp-pilot.mjs`. Open http://localhost:3000 and sign in as `agent@example.test`. Stop with Ctrl+C. The schema retains the pilot history.

Default mode **simulated** signs a synthetic inbound text and submits it through the actual webhook. A fixed daily message ID prevents duplicate greetings on restart. Replies are persisted without contacting a provider. Send `[fail]` to see simulated failure. Outside the 24-hour service window, the conversation remains readable and free-form replies are blocked.

**Meta test-number mode** requires INBOX_MODE=meta-test, INBOX_GRAPH_VERSION (the version supported by the test app), INBOX_PHONE_ID (official Meta test phone ID), INBOX_TEST_RECIPIENT (digits of the verified test recipient), INBOX_ACCESS_TOKEN, INBOX_APP_SECRET and INBOX_VERIFY_TOKEN. Supply them privately to the API. The send adapter restricts the destination to this one test recipient. Webhooks use GET verification and POST with HMAC-SHA256 on the original bytes at /api/v1/provider/whatsapp. To receive actual Meta callbacks a separately authorized HTTPS callback is required. This pilot does not publish one.

The safe send result records acceptance by the provider. A signed failure receipt is reflected on refresh. An uncertain network outcome remains unknown and is not automatically resent. Reuse the same key when retrying an interrupted request. A successful provider response is not confirmation of delivery to the handset.

Provider reference: [Meta WhatsApp Cloud API collection](https://www.postman.com/meta/whatsapp-business-platform/collection/wlk6lh4/whatsapp-cloud-api).
