import { afterEach, describe, expect, it } from "vitest";
import { hasLocalFoundry } from "./gate.js";
import { chatContents, mapActor, sendChat, startHarness, targetNpc, waitForChat } from "./harness.js";

const hasFoundry = hasLocalFoundry();

describe.skipIf(!hasFoundry)("layer 1 talk", () => {
  let harness;

  afterEach(async () => {
    await harness?.close();
    harness = undefined;
  });

  it("maps a character, then posts player, narrator, and NPC chat", async () => {
    harness = await startHarness();
    await harness.bind();

    await harness.gm.page.evaluate(async () => {
      const barbarian = game.actors.getName("The Barbarian");
      const maps = { ...(game.settings.get("npc-narrator", "partyMaps") || {}) };
      delete maps[barbarian.id];
      await game.settings.set("npc-narrator", "partyMaps", maps);
    });
    await mapActor(harness.gm.page, "The Barbarian", { partyId: "player_alden" });
    const mapped = await harness.gm.page.evaluate(() => {
      const barbarian = game.actors.getName("The Barbarian");
      return game.settings.get("npc-narrator", "partyMaps")[barbarian.id];
    });
    expect(mapped).toBe("player_alden");

    await targetNpc(harness.gm.page);
    await sendChat(harness.gm.page, "Who keeps the pain?");
    await waitForChat(harness.gm.page, "Who keeps the pain\\?");
    await waitForChat(harness.gm.page, "The acolyte looks up");
    await waitForChat(harness.gm.page, "The pain remembers you");

    expect(harness.editor.lastNpcTurn?.text).toBe("Who keeps the pain?");
    expect(harness.editor.lastNpcTurn?.player_id).toBe("player_alden");
    expect(harness.editor.lastNpcTurn?.npc_id).toBe("the_pain_acolyte");
    expect(harness.editor.lastNpcTurn?.location_id).toBe("main_scene");
  }, 120_000);

  it("keeps a whisper private to the sender and GM", async () => {
    harness = await startHarness();
    await harness.bind();
    await targetNpc(harness.player.page);
    await sendChat(harness.player.page, "Keep this between us.", "whisper");
    await waitForChat(harness.player.page, "Keep this between us");
    await waitForChat(harness.gm.page, "Keep this between us");

    const playerMessages = await chatContents(harness.player.page);
    const whisper = playerMessages.find((message) => /Keep this between us/.test(message.content));
    expect(whisper?.whisper?.length).toBeGreaterThan(0);

    const ids = await harness.gm.page.evaluate(() => ({
      gm: game.users.find((user) => user.isGM)?.id,
      player: game.users.getName("Player")?.id,
    }));
    expect(whisper.whisper).toEqual(expect.arrayContaining([ids.gm, ids.player]));
  }, 120_000);
});
