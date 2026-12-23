import { afterEach, describe, expect, it } from "vitest";
import { hasLocalFoundry } from "./gate.js";
import { chatCommand, startHarness } from "./harness.js";

const hasFoundry = hasLocalFoundry();

describe.skipIf(!hasFoundry)("layer 1 bind", () => {
  let harness;

  afterEach(async () => {
    await harness?.close();
    harness = undefined;
  });

  it("lets the GM bind through /narrator bind and rejects a bad code", async () => {
    harness = await startHarness();

    const badBind = harness.gm.page.evaluate(() => game.npcNarrator.bind());
    await harness.gm.page.locator("#npc-narrator-pairing").waitFor({ timeout: 15_000 });
    await harness.gm.page.locator("#npc-narrator-pairing").fill("BADCODE");
    await harness.gm.page.locator("button[data-action='bind']").click();
    await badBind;
    const afterBad = await harness.gm.page.evaluate(() => game.settings.get("npc-narrator", "session"));
    expect(afterBad?.sessionToken).toBeFalsy();

    await chatCommand(harness.gm.page, "/narrator bind");
    await harness.gm.page.locator("#npc-narrator-pairing").waitFor({ timeout: 15_000 });
    await harness.gm.page.locator("#npc-narrator-pairing").fill("PAIRCODE1");
    await harness.gm.page.locator("button[data-action='bind']").click();
    await harness.gm.page.waitForFunction(() => Boolean(game.settings.get("npc-narrator", "session")?.sessionToken), null, { timeout: 20_000 });

    const bound = await harness.gm.page.evaluate(() => game.settings.get("npc-narrator", "session"));
    expect(bound.campaignId).toBe("foundry_dev");
    await expect.poll(() => harness.editor.joinedFoundry, { timeout: 15_000 }).toBe(true);
  }, 120_000);

  it("refuses bind for a player", async () => {
    harness = await startHarness();
    await chatCommand(harness.player.page, "/narrator bind");
    await harness.player.page.waitForTimeout(500);
    const playerSession = await harness.player.page.evaluate(() => game.settings.get("npc-narrator", "session"));
    expect(playerSession?.sessionToken).toBeFalsy();
    const gmSession = await harness.gm.page.evaluate(() => game.settings.get("npc-narrator", "session"));
    expect(gmSession?.sessionToken).toBeFalsy();
  }, 120_000);

  it("unbinds and drops the Foundry hub", async () => {
    harness = await startHarness();
    await harness.bind();
    await expect.poll(() => harness.editor.joinedFoundry, { timeout: 15_000 }).toBe(true);

    await harness.unbind();
    const session = await harness.gm.page.evaluate(() => game.settings.get("npc-narrator", "session"));
    expect(session?.sessionToken).toBeFalsy();
    await expect.poll(() => harness.editor.joinedFoundry, { timeout: 15_000 }).toBe(false);
  }, 120_000);
});
