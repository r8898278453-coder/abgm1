import assert from 'node:assert/strict';
import { resolveTenantTelegramCredentials, dispatchTenantTelegramAlert } from '../server/telegramDispatch';

async function testTenantTelegramDispatch() {
  const integration = { company_id: 'a', provider: 'telegram_bot', credentials: { botToken: '123:abc_DEF', chatId: '-100123' } };
  let calls = 0;
  const request = async (url, options) => {
    calls++;
    assert.equal(url, 'https://api.telegram.org/bot123:abc_DEF/sendMessage');
    assert.equal(options.redirect, 'error');
    assert.deepEqual(JSON.parse(options.body), { chat_id: '-100123', text: 'hello' });
    return { ok: true, json: async () => ({ ok: true, result: { message_id: 42, chat: { id: -100123 } } }) };
  };
  assert.equal(resolveTenantTelegramCredentials(integration, 'b'), null);
  assert.equal(resolveTenantTelegramCredentials({ ...integration, credentials: { ...integration.credentials, chatId: '@unknown' } }, 'a'), null);
  assert.equal((await dispatchTenantTelegramAlert(integration, 'b', 'hello', request as any)).code, 'NOT_CONFIGURED');
  assert.equal((await dispatchTenantTelegramAlert(integration, 'a', ' ', request as any)).code, 'INVALID_MESSAGE');
  assert.equal((await dispatchTenantTelegramAlert(integration, 'a', 'x'.repeat(4097), request as any)).code, 'INVALID_MESSAGE');
  assert.equal(calls, 0);
  assert.deepEqual(await dispatchTenantTelegramAlert(integration, 'a', ' hello ', request as any), { success: true, companyId: 'a', code: 'ACCEPTED', messageId: 42 });
  assert.equal(calls, 1);
  for (const payload of [{ ok: false }, { ok: true, result: { message_id: 42, chat: { id: -9 } } }, { ok: true, result: { chat: { id: -100123 } } }]) {
    assert.equal((await dispatchTenantTelegramAlert(integration, 'a', 'hello', (async () => ({ ok: true, json: async () => payload })) as any)).code, 'UNCONFIRMED');
  }
  assert.equal((await dispatchTenantTelegramAlert(integration, 'a', 'hello', async () => { throw Error('secret URL'); })).code, 'UNCONFIRMED');
}
 
await testTenantTelegramDispatch();
console.log('Tenant Telegram dispatch tests passed');
