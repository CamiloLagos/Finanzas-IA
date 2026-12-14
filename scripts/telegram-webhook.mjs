/**
 * Configura el webhook del bot de Telegram para que los mensajes lleguen a la API (24/7),
 * en lugar del polling desde el navegador.
 *
 * Uso:
 *   npm run telegram:webhook -- --set https://<tu-app>.azurestaticapps.net
 *   npm run telegram:webhook -- --info
 *   npm run telegram:webhook -- --delete      (vuelve a permitir el polling desde la app web)
 *
 * Lee TELEGRAM_BOT_TOKEN de .env.local / entorno. TELEGRAM_WEBHOOK_SECRET se toma del entorno o,
 * si no está, de `terraform output telegram_webhook_secret`.
 */
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const ENV_LOCAL_PATH = path.join(ROOT, '.env.local');
const USAGE = 'Uso: node scripts/telegram-webhook.mjs [--set <url-base> | --info | --delete]';

if (fs.existsSync(ENV_LOCAL_PATH)) process.loadEnvFile(ENV_LOCAL_PATH);

function getWebhookSecret() {
  if (process.env.TELEGRAM_WEBHOOK_SECRET) return process.env.TELEGRAM_WEBHOOK_SECRET.trim();
  try {
    return execFileSync('terraform', ['output', '-raw', 'telegram_webhook_secret'], {
      cwd: path.join(ROOT, 'terraform'),
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore']
    }).trim();
  } catch {
    return '';
  }
}

async function callTelegram(token, method, body) {
  const res = await fetch(`https://api.telegram.org/bot${token}/${method}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body || {})
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data.ok) {
    throw new Error(`${method} falló (${res.status}): ${data.description || 'sin detalle'}`);
  }
  return data.result;
}

async function main() {
  const [mode, baseUrl] = process.argv.slice(2);
  const token = (process.env.TELEGRAM_BOT_TOKEN || '').trim();
  if (!token) throw new Error('Falta TELEGRAM_BOT_TOKEN en .env.local o en el entorno.');

  if (mode === '--info') {
    const info = await callTelegram(token, 'getWebhookInfo');
    console.log(JSON.stringify({
      url: info.url || '(sin webhook: modo polling)',
      pendingUpdates: info.pending_update_count,
      lastError: info.last_error_message || null,
      lastErrorDate: info.last_error_date ? new Date(info.last_error_date * 1000).toISOString() : null
    }, null, 2));
    return;
  }

  if (mode === '--delete') {
    await callTelegram(token, 'deleteWebhook', { drop_pending_updates: false });
    console.log('✅ Webhook eliminado. El bot vuelve a modo polling (solo funciona con la app web abierta).');
    return;
  }

  if (mode === '--set') {
    if (!baseUrl || !/^https:\/\//.test(baseUrl)) throw new Error('Indica la URL base https de la app, p. ej. https://<app>.azurestaticapps.net');
    const secret = getWebhookSecret();
    if (!secret) throw new Error('Falta TELEGRAM_WEBHOOK_SECRET (entorno) o el output de Terraform telegram_webhook_secret.');

    const url = `${baseUrl.replace(/\/+$/, '')}/api/telegram/webhook`;
    await callTelegram(token, 'setWebhook', {
      url,
      secret_token: secret,
      allowed_updates: ['message'],
      drop_pending_updates: false
    });
    await callTelegram(token, 'setMyCommands', {
      commands: [
        { command: 'saldo', description: 'Saldo, tarjetas, cuota inicial y pagos anuales' },
        { command: 'pronostico', description: 'Qué pagar con la nómina y cuánto gastar con tarjetas' },
        { command: 'ayuda', description: 'Cómo registrar movimientos' }
      ]
    });
    console.log(`✅ Webhook configurado: ${url}`);
    return;
  }

  console.error(USAGE);
  process.exitCode = 1;
}

main().catch(err => {
  console.error(`❌ ${err.message}`);
  process.exitCode = 1;
});
