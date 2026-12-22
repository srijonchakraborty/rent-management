import { dispatch, RentError } from '@lib/ops';

/** The single entry point of the app: { op, orgId, data }. */
export default async function (input: unknown, ctx: FnContext) {
  try {
    return { result: await dispatch(input, ctx) };
  } catch (error) {
    if (error instanceof RentError) ctx.throwError(error.status, error.code, error.message);
    if ((error as { code?: string }).code === 'FN_DB_DUPLICATE_KEY') {
      ctx.throwError(409, 'DUPLICATE', 'A record with this code, number or date already exists.');
    }
    throw error;
  }
}
