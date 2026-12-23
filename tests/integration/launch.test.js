import { describe, expect, it } from "vitest";
import { hasLocalFoundry, isHarnessRequired, missingFoundryMessage } from "./gate.js";
import { getSharedFoundry, startHarness } from "./harness.js";

const hasFoundry = hasLocalFoundry();

if (!hasFoundry && isHarnessRequired()) {
  describe("foundry launch", () => {
    it("requires a licensed local Foundry install", () => {
      throw new Error(missingFoundryMessage());
    });
  });
}

describe.skipIf(!hasFoundry)("foundry launch", () => {
  it("starts an isolated copy of the dev world and loads the module", async () => {
    const { foundry } = await getSharedFoundry();
    const status = await fetch(`${foundry.url}/api/status`).then((response) => response.json());
    expect(status.active).toBe(true);

    const harness = await startHarness();
    try {
      const ready = await harness.gm.page.evaluate(() => ({
        module: Boolean(game.npcNarrator),
        world: game.world.id,
        user: game.user.name,
        gm: game.user.isGM,
      }));
      expect(ready).toEqual({
        module: true,
        world: "dev",
        user: "Gamemaster",
        gm: true,
      });
    } finally {
      await harness.close();
    }
  });
});
