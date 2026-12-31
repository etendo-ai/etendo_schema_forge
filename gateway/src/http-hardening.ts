import type { NestExpressApplication } from '@nestjs/platform-express';

/**
 * ETP-6783 (pentest PR291026.1 M5): stop Express from announcing itself (`X-Powered-By: Express`) on every
 * answer of the gateway. Its own module so a test can boot an app with it: main.ts runs bootstrap() on import.
 */
export function hardenHttpAdapter(app: Pick<NestExpressApplication, 'disable'>): void {
  app.disable('x-powered-by');
}
