import { describe, expect, it, vi } from 'vitest';
import { withDeadlockRetry } from '../../src/lib/retry.js';

describe('withDeadlockRetry', () => {
  it('retries 40P01 and 40001 up to 3 attempts and succeeds if a retry recovers', async () => {
    const fn = vi
      .fn<() => Promise<string>>()
      .mockRejectedValueOnce({ code: 'P2010', meta: { code: '40P01', message: 'deadlock detected' } })
      .mockRejectedValueOnce({ code: 'P2010', meta: { code: '40001', message: 'could not serialize access' } })
      .mockResolvedValueOnce('ok');

    const result = await withDeadlockRetry(fn);
    expect(result).toBe('ok');
    expect(fn).toHaveBeenCalledTimes(3);
  });

  it('stops after 3 attempts and throws the last error when retries exhaust', async () => {
    const err = { code: 'P2010', meta: { code: '40P01', message: 'deadlock detected' } };
    const fn = vi.fn<() => Promise<string>>().mockRejectedValue(err);

    await expect(withDeadlockRetry(fn)).rejects.toEqual(err);
    expect(fn).toHaveBeenCalledTimes(3);
  });

  it('does not retry non-transient errors like P0002 or 23P01', async () => {
    const err = { code: 'P2010', meta: { code: 'P0002', message: 'INSUFFICIENT_ROOM_INVENTORY' } };
    const fn = vi.fn<() => Promise<string>>().mockRejectedValue(err);

    await expect(withDeadlockRetry(fn)).rejects.toEqual(err);
    expect(fn).toHaveBeenCalledTimes(1);
  });
});
