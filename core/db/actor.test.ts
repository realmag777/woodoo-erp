import { describe, expect, it } from "vitest";

import { actorSchema, actorSettings } from "./actor";

const userId = "00000000-0000-4000-8000-000000000001";
const keyId = "00000000-0000-4000-8000-000000000002";

describe("actor settings", () => {
  it("gives a person claims, actor type human and no key", () => {
    expect(actorSettings({ kind: "human", userId })).toEqual({
      "request.jwt.claims": JSON.stringify({
        sub: userId,
        role: "authenticated",
        aud: "authenticated",
      }),
      "app.actor_type": "human",
      "app.key_id": "",
      "app.key_name": "",
      "app.operation_id": "",
    });
  });

  it.each(["agent", "integration"] as const)("gives an %s its key id and name", (kind) => {
    expect(actorSettings({ kind, userId, keyId, keyName: "Claude" })).toMatchObject({
      "app.actor_type": kind,
      "app.key_id": keyId,
      "app.key_name": "Claude",
    });
  });
});

describe("actor schema", () => {
  it.each([
    [{ kind: "human", userId: "x" }],
    [{ kind: "system", userId }],
    [{ kind: "agent", userId }],
    [{ kind: "integration", userId, keyId, keyName: "" }],
    [{ kind: "human", userId, keyId }],
  ])("rejects %j", (actor) => {
    expect(actorSchema.safeParse(actor).success).toBe(false);
  });
});
