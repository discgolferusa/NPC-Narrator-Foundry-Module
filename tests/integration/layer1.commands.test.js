import { afterEach, describe, expect, it } from "vitest";
import { hasLocalFoundry, isHarnessRequired, missingFoundryMessage } from "./gate.js";
import { chatCommand, startHarness, waitForChat } from "./harness.js";

const hasFoundry = hasLocalFoundry();

if (!hasFoundry && isHarnessRequired()) {
  describe("layer 1 commands", () => {
    it("requires a licensed local Foundry install", () => {
      throw new Error(missingFoundryMessage());
    });
  });
}

describe.skipIf(!hasFoundry)("layer 1 commands", () => {
  let harness;

  afterEach(async () => {
    await harness?.close();
    harness = undefined;
  });

  it("loads the module and answers help, status, and whoami", async () => {
    harness = await startHarness();
    const loaded = await harness.gm.page.evaluate(() => Boolean(game.modules.get("npc-narrator")?.active && game.npcNarrator));
    expect(loaded).toBe(true);

    await chatCommand(harness.gm.page, "/narrator help");
    await waitForChat(harness.gm.page, "/narrator bind");

    await chatCommand(harness.gm.page, "/narrator status");
    await waitForChat(harness.gm.page, "NPC Narrator|not bound|Bound");

    await chatCommand(harness.gm.page, "/narrator whoami");
    await waitForChat(harness.gm.page, "NPC Narrator|Alden|Barbarian|character");
  }, 120_000);
});
