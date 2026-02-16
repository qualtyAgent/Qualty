import { Injectable, OnApplicationShutdown } from '@nestjs/common';

import { closeBrowser } from './browser.runtime';

@Injectable()
export class BrowserLifecycleService implements OnApplicationShutdown {
  async onApplicationShutdown(): Promise<void> {
    console.log('[Server] Shutting down...');
    await closeBrowser();
  }
}
