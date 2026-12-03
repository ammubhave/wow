/**
 * Makes each RTCRtpSender's `setParameters` calls run one at a time, in order.
 *
 * partytracks calls `getParameters()` then `setParameters()` on a pushed track's sender each time
 * its send encodings change, without waiting for the previous change. The mic's change whenever
 * voice activity opens or closes it, or you mute, often within milliseconds of the last. Chrome
 * refuses a `setParameters` while another is still in progress ("getParameters() has never been
 * called"), and the refused one is the newest: someone who started talking again could stay paused,
 * unheard, until they next paused.
 *
 * Queued, each change runs once the one before it has settled, on a fresh `getParameters()` (as
 * the browser requires), so the last one asked for is the one that sticks.
 */
export function serializeSenderParameters(
  prototype:
    | Pick<RTCRtpSender, "getParameters" | "setParameters">
    | undefined = typeof RTCRtpSender === "undefined" ? undefined : RTCRtpSender.prototype
) {
  if (!prototype || installed.has(prototype)) return;
  installed.add(prototype);
  const original = prototype.setParameters;
  const queues = new WeakMap<object, Promise<unknown>>();
  prototype.setParameters = function (
    this: RTCRtpSender,
    parameters: RTCRtpSendParameters,
    ...rest: unknown[]
  ) {
    const previous = queues.get(this) ?? Promise.resolve();
    const next = previous
      .catch(() => undefined)
      .then(() => {
        // The caller's copy was read before the changes ahead of it: only what a caller may change
        // is taken from it, the rest (read-only, and possibly changed since) from a fresh read.
        const {encodings, degradationPreference} = parameters as RTCRtpSendParameters & {
          degradationPreference?: unknown;
        };
        const fresh = this.getParameters();
        return Reflect.apply(original, this, [
          {
            ...fresh,
            encodings,
            ...(degradationPreference === undefined ? {} : {degradationPreference}),
          },
          ...rest,
        ]);
      });
    queues.set(this, next);
    return next;
  };
}

const installed = new WeakSet<object>();
