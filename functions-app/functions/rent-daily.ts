import { generateMonth } from '@lib/billing';
import { col, orgToday } from '@lib/core';
import { rollLeases } from '@lib/ops';

/**
 * Daily job: closes ended leases and issues this month's invoices once each lease's billing day is reached.
 * Safe to run more than once a day.
 */
export default async function (_input: unknown, ctx: FnContext) {
  if (ctx.trigger.type !== 'schedule') ctx.throwError(403, 'FORBIDDEN', 'This function only runs on its schedule.');
  const totals = { organizations: 0, created: 0, failed: 0 };
  for (let skip = 0; ; skip += 200) {
    const orgs = await col(ctx.db, 'orgs').find({}, { sort: { _id: 1 }, limit: 200, skip });
    for (const org of orgs) {
      const today = orgToday(org);
      const call = { ctx, db: ctx.db, org, member: { role: 'admin', email: 'system', userId: 'system' }, data: {}, today };
      try {
        await rollLeases(call);
        const result = await generateMonth(call, today.slice(0, 7), true);
        totals.organizations += 1;
        totals.created += result.created;
        totals.failed += result.failed;
      } catch (error) {
        totals.failed += 1;
        ctx.log.error('daily job failed for an organization', { orgId: org._id, error: String(error) });
      }
    }
    if (orgs.length < 200) break;
  }
  ctx.log.info('daily job finished', totals);
  return totals;
}
