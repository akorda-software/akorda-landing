import { test } from 'node:test';
import assert from 'node:assert/strict';
import './resolve.mjs';

process.env.NODE_ENV = 'production';
delete process.env.SITE_URL;
delete process.env.AWS_ACCESS_KEY_ID;
delete process.env.AWS_SECRET_ACCESS_KEY;

test('production uses the public origin and never simulates SES acceptance', async () => {
  const { absoluteUrl } = await import('../src/lib/server/config.ts');
  const { sendRate, sendEmail } = await import('../src/lib/server/email/ses.ts');
  assert.equal(absoluteUrl('/newsletter'), 'https://akorda.es/newsletter');
  await assert.rejects(sendRate(), /credenciales/);
  await assert.rejects(sendEmail({}), /credenciales/);
});
