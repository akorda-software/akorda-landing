// Isolated helper: exit at the point where a provider may already have accepted the send.
import './resolve.mjs';
import { SESv2Client } from '@aws-sdk/client-sesv2';
import { appendFileSync } from 'node:fs';
import { join } from 'node:path';
const { kickWorker } = await import('../src/lib/server/campaigns.ts');

SESv2Client.prototype.send = async command => {
  if (command.constructor.name === 'GetAccountCommand') return { SendQuota: { MaxSendRate: 100 } };
  appendFileSync(join(process.env.DATA_DIR, 'accepted'), 'accepted\n');
  process.exit(0);
};
kickWorker();
setTimeout(() => process.exit(1), 5000);
