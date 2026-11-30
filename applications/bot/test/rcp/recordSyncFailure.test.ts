import { Effect } from 'effect';
import { describe, expect, it } from 'vitest';
import { catchSyncFailure, recordSyncFailure } from '~/rcp/recordSyncFailure.js';

describe('recordSyncFailure', () => {
  it('returns the mark-failed RPC result unchanged', () => {
    const result = Effect.runSync(
      recordSyncFailure(Effect.succeed('marked'), {
        syncType: 'test',
        message: 'Failed to process test event 1',
        error: new Error('boom'),
      }),
    );
    expect(result).toBe('marked');
  });

  it('propagates a failure from the mark-failed RPC call (log/metric taps only run on success)', () => {
    const exit = Effect.runSyncExit(
      recordSyncFailure(Effect.fail('mark-rpc-down'), {
        syncType: 'test',
        message: 'Failed to process test event 1',
        error: new Error('boom'),
      }),
    );
    expect(exit._tag).toBe('Failure');
  });
});

describe('catchSyncFailure', () => {
  it('hands a typed failure to the handler unchanged', () => {
    const result = Effect.runSync(
      Effect.fail('discord-down').pipe(catchSyncFailure((error) => Effect.succeed(error))),
    );
    expect(result).toBe('discord-down');
  });

  it('hands a defect to the handler instead of killing the tick', () => {
    const boom = new Error('boom');
    const result = Effect.runSync(
      Effect.die(boom).pipe(catchSyncFailure((error) => Effect.succeed(error))),
    );
    expect(result).toBe(boom);
  });
});
