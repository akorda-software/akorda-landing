import { absoluteUrl } from './config';
import { sendEmail } from './email/ses';
import { renderConfirmEmail, renderIssueEmail, renderWelcomeEmail } from './email/templates';
import { oneClickUrl, unsubscribeUrl } from './campaigns';
import { listPublished, type Post } from './posts';
import * as subs from './subscribers';
import { localize, t, type Lang } from '../../i18n';

export async function requestSubscription(rawEmail: string, rawName: string | null, source: string, lang: Lang = 'es') {
  const email = subs.normalizeEmail(rawEmail);
  if (!email) return { ok: false as const, error: t(lang).subscribe.badEmail };
  const name = rawName?.trim().slice(0, 80) || null;
  const { sub, sendConfirm } = subs.upsertPending(email, name, source.slice(0, 120));
  if (sendConfirm) {
    const mail = renderConfirmEmail(absoluteUrl(`${localize('/newsletter/confirmar', lang)}?t=${encodeURIComponent(sub.token)}`), lang);
    void sendEmail({ to: sub.email, ...mail, tags: { kind: 'confirm' } })
      .catch(() => console.error('[newsletter] confirmation send failed'));
  }
  return { ok: true as const };
}

/** `lang`: idioma de la página de confirmación; decide el del correo de bienvenida. */
export async function confirmSubscription(token: string, lang: Lang = 'es') {
  const sub = subs.getByToken(token);
  if (!sub) return { ok: false as const };
  if (sub.status === 'bounced' || sub.status === 'complained') return { ok: false as const };
  const active = subs.confirm(sub);
  if (!active || active.status !== 'active' || active.token !== token) return { ok: false as const };
  if (subs.claimWelcome(active.id)) {
    try {
      const latest = listPublished({ limit: 3 });
      const unsub = lang === 'es' ? unsubscribeUrl(active.token) : absoluteUrl(`${localize('/newsletter/baja', lang)}?t=${encodeURIComponent(active.token)}`);
      const mail = renderWelcomeEmail({ unsubscribeUrl: unsub, latest, lang });
      await sendEmail({ to: active.email, ...mail, unsubscribeUrl: oneClickUrl(active.token), tags: { kind: 'welcome' } });
    } catch (err) {
      console.error('[newsletter] welcome email failed', err);
    }
  }
  return { ok: true as const, sub: active };
}

/** Send one issue to a single address (admin preview), with a working-looking unsubscribe link. */
export async function sendTestIssue(post: Post, to: string, subject: string, preheader: string) {
  const mail = await renderIssueEmail(post, {
    subject: `[Prueba] ${subject}`,
    preheader,
    unsubscribeUrl: absoluteUrl('/newsletter/baja?t=prueba'),
  });
  return sendEmail({ to, ...mail, tags: { kind: 'test' } });
}
