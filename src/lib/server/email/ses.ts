import { GetAccountCommand, SESv2Client, SendEmailCommand, type MessageHeader } from '@aws-sdk/client-sesv2';
import { config } from '../config';

let client: SESv2Client | undefined;
function ses() {
  client ??= new SESv2Client({ region: config.ses.region, maxAttempts: 1 });
  return client;
}

export type OutgoingEmail = {
  to: string;
  subject: string;
  html: string;
  text: string;
  /** Absolute https URL for RFC 8058 one-click unsubscribe. */
  unsubscribeUrl?: string;
  tags?: Record<string, string>;
};

export function sesConfigured() {
  return Boolean(process.env.AWS_ACCESS_KEY_ID && process.env.AWS_SECRET_ACCESS_KEY);
}

/** RFC 2047 encoded words are limited to 75 ASCII characters, including delimiters. */
export function formatFromAddress(value: string): string {
  if (/[\x00-\x1f\x7f]/.test(value)) throw new Error('Remitente SES no válido.');
  if (!/[^\x20-\x7e]/.test(value)) return value;
  const mailbox = /^([^<>]+)\s*<([^\s<>@]+@[^\s<>@]+)>$/.exec(value);
  if (!mailbox || /[^\x21-\x7e]/.test(mailbox[2])) throw new Error('La dirección del remitente SES debe ser ASCII.');
  const name = mailbox[1].trim().replace(/^"(.*)"$/, '$1').replace(/\\(["\\])/g, '$1');
  const chunks: string[] = [];
  let chunk = '';
  for (const char of name) {
    if (Buffer.byteLength(chunk + char) > 45) {
      chunks.push(chunk);
      chunk = '';
    }
    chunk += char;
  }
  chunks.push(chunk);
  const encoded = chunks.map(part => `=?UTF-8?B?${Buffer.from(part).toString('base64')}?=`).join(' ');
  return `${encoded} <${mailbox[2]}>`;
}

function useDevelopmentMailer() {
  if (sesConfigured()) return false;
  if (config.isProd) throw new Error('Faltan credenciales de SES.');
  return true;
}

export async function sendEmail(msg: OutgoingEmail): Promise<string> {
  if (useDevelopmentMailer()) {
    // Local development without credentials: log and pretend it went out.
    console.info(`[email:dev] ${msg.tags?.kind ?? 'email'}`);
    return `dev-${Date.now()}`;
  }

  const headers: MessageHeader[] = [];
  if (msg.unsubscribeUrl) {
    headers.push({ Name: 'List-Unsubscribe', Value: `<${msg.unsubscribeUrl}>` });
    headers.push({ Name: 'List-Unsubscribe-Post', Value: 'List-Unsubscribe=One-Click' });
  }

  const res = await ses().send(
    new SendEmailCommand({
      FromEmailAddress: formatFromAddress(config.ses.from),
      Destination: { ToAddresses: [msg.to] },
      ReplyToAddresses: config.ses.replyTo ? [config.ses.replyTo] : undefined,
      ConfigurationSetName: config.ses.configurationSet || undefined,
      EmailTags: Object.entries(msg.tags ?? {}).map(([Name, Value]) => ({ Name, Value: Value.replace(/[^\w-]/g, '_') })),
      Content: {
        Simple: {
          Subject: { Data: msg.subject, Charset: 'UTF-8' },
          Body: {
            Html: { Data: msg.html, Charset: 'UTF-8' },
            Text: { Data: msg.text, Charset: 'UTF-8' },
          },
          Headers: headers.length ? headers : undefined,
        },
      },
    }),
  );
  return res.MessageId ?? '';
}

/** Max sends/second allowed by the account, capped by NEWSLETTER_MAX_RATE. */
export async function sendRate(): Promise<number> {
  if (useDevelopmentMailer()) return config.ses.maxRate;
  const acc = await ses().send(new GetAccountCommand({}));
  const max = acc.SendQuota?.MaxSendRate;
  if (max == null || !Number.isFinite(max) || max <= 0) throw new Error('Cuota de SES no disponible.');
  return Math.min(config.ses.maxRate, max);
}

function rejectionName(err: unknown): string {
  const response = err as { name?: string; $metadata?: { httpStatusCode?: number } };
  const status = response?.$metadata?.httpStatusCode;
  return status && status >= 400 && status < 500 ? response.name ?? '' : '';
}

export function isThrottle(err: unknown): boolean {
  return ['TooManyRequestsException', 'Throttling', 'ThrottlingException', 'LimitExceededException'].includes(rejectionName(err));
}

export function isPermanent(err: unknown): boolean {
  return ['MessageRejected', 'BadRequestException', 'NotFoundException', 'MailFromDomainNotVerifiedException',
    'AccountSuspendedException', 'SendingPausedException'].includes(rejectionName(err));
}
