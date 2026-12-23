/**
 * The reason that `pending` rejects with. Use it, not `await expect(pending).rejects`, in a file whose tests run
 * beside each other with real child processes.
 *
 * The `.rejects` and `.resolves` matchers of bun:test (Bun 1.4.5) hold the JS thread and run a nested tick of the event
 * loop until the promise settles. On Linux that tick drops the one-shot pipe events that the outer tick already
 * collected. A sibling's child process then exits, but its `close` event never comes, and its Git deadline ends it as
 * `spawn git ETIMEDOUT`. An awaited promise keeps the one event loop.
 */
export async function rejection(pending: Promise<unknown>): Promise<Error> {
    const [result] = await Promise.allSettled([pending]);
    if (result.status === 'fulfilled') throw Error('expected a rejection, got ' + Bun.inspect(result.value));
    return result.reason;
}
