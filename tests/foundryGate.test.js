import { describe, expect, it } from "vitest";
import { foundryMainPath, hasLocalFoundry, missingEditorMessage, missingFoundryMessage } from "./integration/gate.js";

describe("foundry harness gate", () => {
  it("points at the local Foundry main.js path", () => {
    expect(foundryMainPath()).toMatch(/main\.js$/);
  });

  it("explains how to point the harness at Foundry when it is missing", () => {
    expect(missingFoundryMessage()).toMatch(/NPC_FOUNDRY_INSTALL/);
    expect(typeof hasLocalFoundry()).toBe("boolean");
  });

  it("explains how to point Layer 2 at the Yaml Editor when it is missing", () => {
    expect(missingEditorMessage()).toMatch(/NPC_YAML_EDITOR_ROOT/);
  });
});
