import { ensureIndexes } from '@lib/ops';

export default {
  async onStart(ctx) {
    await ensureIndexes(ctx.db);
    ctx.log.info('rent: indexes ready');
  }
} satisfies InitHooks;
