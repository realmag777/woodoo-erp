// An operation id from the address (`?created=`, `?deleted=`): a uuid, or nothing.
import { describe, expect, it } from "vitest";

import { operationParam } from "./operation-param";

describe("operation parameter", () => {
  it("is a uuid or null", () => {
    const id = "1b4e28ba-2fa1-11d2-883f-0016d3cca427";
    expect(operationParam(id)).toBe(id);
    for (const value of [undefined, "", "nope", [id], `${id}x`]) {
      expect(operationParam(value)).toBeNull();
    }
  });
});
