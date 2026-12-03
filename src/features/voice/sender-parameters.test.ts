import {describe, expect, it} from "vite-plus/test";

import {serializeSenderParameters} from "./sender-parameters";

/** A sender that, like Chrome, refuses a setParameters while another is in progress. */
function fakeSenderPrototype() {
  let transaction = 0;
  let busy = false;
  const applied: unknown[] = [];
  const prototype = {
    getParameters() {
      transaction += 1;
      return {transactionId: String(transaction), encodings: []} as unknown as RTCRtpSendParameters;
    },
    async setParameters(parameters: RTCRtpSendParameters) {
      if (busy) throw new Error("getParameters() has never been called");
      if (parameters.transactionId !== String(transaction)) throw new Error("stale transaction");
      busy = true;
      await new Promise(resolve => setTimeout(resolve, 5));
      busy = false;
      applied.push(parameters.encodings);
    },
  };
  return {prototype, applied};
}

describe("serializeSenderParameters", () => {
  it("runs overlapping changes in order, so the last one asked for sticks", async () => {
    const {prototype, applied} = fakeSenderPrototype();
    serializeSenderParameters(prototype);
    const sender = Object.create(prototype) as RTCRtpSender;
    const set = (active: boolean) =>
      sender.setParameters({...sender.getParameters(), encodings: [{active}]});
    await Promise.all([set(false), set(true), set(false), set(true)]);
    expect(applied).toEqual([
      [{active: false}],
      [{active: true}],
      [{active: false}],
      [{active: true}],
    ]);
  });

  it("keeps going after a change fails", async () => {
    const {prototype, applied} = fakeSenderPrototype();
    const original = prototype.setParameters;
    let fail = true;
    prototype.setParameters = async function (this: unknown, parameters: RTCRtpSendParameters) {
      if (fail) {
        fail = false;
        throw new Error("closed");
      }
      return original.call(this, parameters);
    };
    serializeSenderParameters(prototype);
    const sender = Object.create(prototype) as RTCRtpSender;
    const set = (active: boolean) =>
      sender.setParameters({...sender.getParameters(), encodings: [{active}]});
    const results = await Promise.allSettled([set(false), set(true)]);
    expect(results.map(r => r.status)).toEqual(["rejected", "fulfilled"]);
    expect(applied).toEqual([[{active: true}]]);
  });

  it("installs once", () => {
    const {prototype} = fakeSenderPrototype();
    serializeSenderParameters(prototype);
    const wrapped = prototype.setParameters;
    serializeSenderParameters(prototype);
    expect(prototype.setParameters).toBe(wrapped);
  });
});
