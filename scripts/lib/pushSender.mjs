/**
 * Helper compartido para enviar notificaciones Web Push desde los scripts locales/automáticos
 * hacia todos los dispositivos PWA registrados en Cosmos DB.
 */
import { createRequire } from 'node:module';
import { loadPushSubscriptions, savePushSubscriptions } from '../../src/services/pushStore.js';

const webpush = createRequire(import.meta.url)('web-push');

export async function sendWebPushToAll({ cosmos, title, body, url = '/', tag = 'finai-alert' }) {
  const publicKey = (process.env.VAPID_PUBLIC_KEY || '').trim();
  const privateKey = (process.env.VAPID_PRIVATE_KEY || '').trim();
  const subject = (process.env.VAPID_SUBJECT || 'mailto:camilolagos1234@gmail.com').trim();

  if (!publicKey || !privateKey) {
    return { sent: 0, total: 0, reason: 'vapid_not_configured' };
  }

  const subs = await loadPushSubscriptions(cosmos.endpoint, cosmos.key, cosmos.userId);
  if (subs.length === 0) {
    return { sent: 0, total: 0, reason: 'no_subscriptions' };
  }

  webpush.setVapidDetails(subject, publicKey, privateKey);
  const payload = JSON.stringify({ title, body, url, tag });

  let sent = 0;
  const expired = new Set();

  for (const sub of subs) {
    try {
      await webpush.sendNotification(sub, payload);
      sent += 1;
    } catch (err) {
      if (err?.statusCode === 404 || err?.statusCode === 410) {
        expired.add(sub.endpoint);
      }
    }
  }

  if (expired.size > 0) {
    const remaining = subs.filter(s => !expired.has(s.endpoint));
    await savePushSubscriptions(cosmos.endpoint, cosmos.key, cosmos.userId, remaining);
  }

  return { sent, total: subs.length, expiredRemoved: expired.size };
}
