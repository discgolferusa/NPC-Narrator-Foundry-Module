import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { hasLocalFoundry, hasLocalYamlEditor, isLayer2Required, missingEditorMessage } from "./gate.js";
import { sendChat, startHarness, targetNpc, waitForChat } from "./harness.js";
import { startLocalEditor } from "./localEditor.js";

const hasFoundry = hasLocalFoundry();
const hasEditor = hasLocalYamlEditor();

if ((!hasFoundry || !hasEditor) && isLayer2Required()) {
  describe("layer 2 yaml editor contract", () => {
    it("requires Foundry and a local Yaml Editor checkout", () => {
      throw new Error(!hasFoundry ? "Licensed Foundry is required for Layer 2." : missingEditorMessage());
    });
  });
}

describe.skipIf(!hasFoundry || !hasEditor)("layer 2 yaml editor contract", () => {
  let editor;
  let harness;

  beforeAll(async () => {
    editor = await startLocalEditor();
  }, 180_000);

  afterEach(async () => {
    await harness?.close();
    harness = undefined;
  });

  afterAll(async () => {
    await editor?.stop();
  });

  it("pairs, binds, maps catalogs, runs npc-turn, captions, and journal export", async () => {
    harness = await startHarness({ editorUrl: editor.url });
    const pairing = await editor.createPairing();
    await harness.bind(pairing);

    const session = await harness.gm.page.evaluate(() => game.settings.get("npc-narrator", "session"));
    expect(session.campaignId).toBe("foundry_dev");
    expect(session.sessionToken).toBeTruthy();

    await expect.poll(async () => {
      const devices = await editor.listDevices();
      return Boolean(devices.foundry_connected);
    }, { timeout: 20_000 }).toBe(true);

    await editor.putPolicy({ mode: "device", target_key: "foundry" });

    await targetNpc(harness.gm.page);
    await sendChat(harness.gm.page, "What does the pain remember?");
    await waitForChat(harness.gm.page, "What does the pain remember\\?");
    await waitForChat(harness.gm.page, "The acolyte looks up|The pain remembers you");
    expect(editor.middleware.lastNpcTurn?.text).toBe("What does the pain remember?");
    expect(editor.middleware.lastNpcTurn?.player_id).toBe("player_alden");
    expect(editor.middleware.lastNpcTurn?.npc_id).toBe("the_pain_acolyte");
    expect(editor.middleware.lastNpcTurn?.location_id).toBe("main_scene");

    await editor.sendDmMessage("Narrate the draft.");
    await waitForChat(harness.gm.page, "cold wind crosses the Main scene");

    const recapId = await editor.exportJournal();
    await harness.gm.page.waitForFunction((id) => {
      return game.journal.contents.some((entry) => entry.getFlag("npc-narrator", "recapId") === id);
    }, recapId, { timeout: 20_000 });
  }, 180_000);
});
