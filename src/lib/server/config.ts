import path from 'node:path';

function env(name: string, fallback = ''): string {
  return (process.env[name] ?? fallback).trim();
}

const isProd = process.env.NODE_ENV === 'production';

export const config = {
  isProd,
  siteUrl: (env('SITE_URL') || (isProd ? 'https://akorda.es' : 'http://localhost:4321')).replace(/\/$/, ''),
  dataDir: path.resolve(env('DATA_DIR', './.data')),

  admin: {
    email: env('ADMIN_EMAIL'),
    passwordHash: env('ADMIN_PASSWORD_HASH'),
    sessionSecret: env('SESSION_SECRET'),
  },

  ses: {
    region: env('AWS_REGION', 'eu-west-1'),
    configurationSet: env('SES_CONFIGURATION_SET'),
    from: env('NEWSLETTER_FROM', 'akorda <newsletter@akorda.es>'),
    replyTo: env('NEWSLETTER_REPLY_TO'),
    eventsTopicArn: env('SES_EVENTS_TOPIC_ARN'),
    /** Upper bound for sends per second, regardless of the account quota. */
    maxRate: Number(env('NEWSLETTER_MAX_RATE', '10')) || 10,
  },

  newsletter: {
    name: env('NEWSLETTER_NAME', 'akorda'),
    postalAddress: env('NEWSLETTER_POSTAL_ADDRESS'),
  },
};

export const dbPath = () => path.join(config.dataDir, 'akorda.db');
export const mediaDir = () => path.join(config.dataDir, 'media');

export function absoluteUrl(pathname: string): string {
  if (/^https?:\/\//.test(pathname)) return pathname;
  return `${config.siteUrl}${pathname.startsWith('/') ? '' : '/'}${pathname}`;
}
