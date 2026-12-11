// Envío de mensajes de Telegram (lo usan los scripts de sincronización).
// El bot que recibe mensajes corre en el servidor: api/src/functions/telegramWebhook.js

/**
 * Envía un mensaje a un chat de Telegram.
 * @param {string} token
 * @param {string|number} chatId
 * @param {string} text
 * @param {{ parseMode?: 'Markdown' | 'MarkdownV2' | 'HTML' | null }} [options]
 *   Usa 'HTML' (escapando &, <, >) cuando el texto incluya contenido externo como descripciones de correos.
 * @returns {Promise<boolean>} true si Telegram aceptó el mensaje
 */
export async function sendTelegramMessage(token, chatId, text, options = {}) {
  const { parseMode = 'Markdown' } = options;
  try {
    const url = `https://api.telegram.org/bot${token}/sendMessage`;
    const body = { chat_id: chatId, text };
    if (parseMode) body.parse_mode = parseMode;

    const response = await fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(body)
    });

    if (!response.ok) {
      const detail = await response.text().catch(() => '');
      console.error(`Error enviando mensaje a Telegram (${response.status}) ${detail}`.trim());
      return false;
    }
    return true;
  } catch (error) {
    console.error("Error al enviar mensaje a Telegram:", error);
    return false;
  }
}
