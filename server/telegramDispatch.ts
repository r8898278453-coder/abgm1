// Direct tenant alerts must never use the platform-wide notification channel.
export function resolveTenantTelegramCredentials(integration: any, companyId: string) {
  if (!companyId || integration?.company_id !== companyId || integration.provider !== 'telegram_bot') return null;
  const token = integration.credentials?.botToken;
  const chatId = integration.credentials?.chatId;
  if (typeof token !== 'string' || !/^\d+:[A-Za-z0-9_-]+$/.test(token.trim()) ||
      typeof chatId !== 'string' || !/^-?\d+$/.test(chatId.trim()) || /^-?0+$/.test(chatId.trim())) return null;
  return { token: token.trim(), chatId: chatId.trim() };
}

export async function dispatchTenantTelegramAlert(integration: any, companyId: string, message: string, request = fetch) {
  const credentials = resolveTenantTelegramCredentials(integration, companyId);
  if (!credentials) return { success: false, companyId, code: 'NOT_CONFIGURED' };
  if (typeof message !== 'string' || !message.trim() || message.trim().length > 4096)
    return { success: false, companyId, code: 'INVALID_MESSAGE' };
  try {
    const response = await request('https://api.telegram.org/bot' + credentials.token + '/sendMessage', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ chat_id: credentials.chatId, text: message.trim() }),
      redirect: 'error', signal: AbortSignal.timeout(5000),
    });
    const data = await response.json();
    const id = data?.result?.message_id;
    if (response.ok && data?.ok === true && Number.isSafeInteger(id) && id > 0 &&
        String(data.result?.chat?.id) === credentials.chatId) {
      return { success: true, companyId, code: 'ACCEPTED', messageId: id };
    }
    return { success: false, companyId, code: 'UNCONFIRMED' };
  } catch {
    // Do not leak token-containing URLs or automatically replay uncertain dispatches.
    return { success: false, companyId, code: 'UNCONFIRMED' };
  }
}
