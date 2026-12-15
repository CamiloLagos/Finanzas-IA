/**
 * Configuración de la API leída de las variables de entorno (App Settings de la Static Web App).
 */
export function getConfig(env = process.env) {
  const allowedChatIds = new Set(
    String(env.TELEGRAM_ALLOWED_CHAT_IDS || '')
      .split(',')
      .map(id => id.trim())
      .filter(Boolean)
  );

  return {
    cosmosEndpoint: (env.COSMOS_ENDPOINT || '').trim(),
    cosmosKey: (env.COSMOS_KEY || '').trim(),
    householdId: (env.HOUSEHOLD_ID || 'hogar-lagos').trim(),
    allowedRole: (env.ALLOWED_ROLE || 'familia').trim(),
    timeZone: (env.APP_TIMEZONE || 'America/Bogota').trim(),
    telegramBotToken: (env.TELEGRAM_BOT_TOKEN || '').trim(),
    telegramWebhookSecret: (env.TELEGRAM_WEBHOOK_SECRET || '').trim(),
    allowedChatIds,
    geminiApiKey: (env.GEMINI_API_KEY || '').trim(),
    widgetToken: (env.WIDGET_TOKEN || '').trim(),
    vapidPublicKey: (env.VAPID_PUBLIC_KEY || '').trim(),
    vapidPrivateKey: (env.VAPID_PRIVATE_KEY || '').trim(),
    vapidSubject: (env.VAPID_SUBJECT || 'mailto:camilolagos1234@gmail.com').trim()
  };
}
