import { describe, expect, it } from "vitest";
import { createEngineVersion } from "../../src/engine";

describe("engine", () => {
  it("exposes a version string", () => {
    expect(createEngineVersion()).toBe("0.0.0");
  });
});
