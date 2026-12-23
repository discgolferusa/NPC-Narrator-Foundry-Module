import { afterEach, describe, expect, it } from "vitest";
import { hasLocalFoundry } from "./gate.js";
import { startHarness, waitForChat } from "./harness.js";

const hasFoundry = hasLocalFoundry();

describe.skipIf(!hasFoundry)("layer 1 hub", () => {
  let harness;

  afterEach(async () => {
    await harness?.close();
    harness = undefined;
  });

  it("posts campaign captions and exports a journal", async () => {
    harness = await startHarness();
    await harness.bind();
    await expect.poll(() => harness.editor.joinedFoundry, { timeout: 15_000 }).toBe(true);

    harness.editor.emit("campaignText", {
      campaign_id: "foundry_dev",
      role: "narrator",
      narration_text: "The torches gutter in a sudden draft.",
      source: "dm",
    });
    await waitForChat(harness.gm.page, "torches gutter");

    harness.editor.emit("campaignJournalExport", {
      recapId: "recap-harness-1",
      audience: "player",
      title: "Session 1",
      journalName: "Foundry Dev — Session 1 (Players)",
      html: "<p>The party questioned the Pain Acolyte.</p>",
    });
    await harness.gm.page.waitForFunction(() => {
      return game.journal.contents.some((entry) => entry.getFlag("npc-narrator", "recapId") === "recap-harness-1");
    }, null, { timeout: 20_000 });
  }, 120_000);

  it("plays campaign audio in Foundry when an audio id arrives", async () => {
    harness = await startHarness();
    await harness.bind();
    await harness.gm.page.evaluate(() => {
      window.__npcAudioPlayed = false;
      const helper = foundry.audio?.AudioHelper || globalThis.AudioHelper;
      const original = helper.play.bind(helper);
      helper.play = async (...args) => {
        window.__npcAudioPlayed = true;
        return original(...args);
      };
    });
    harness.editor.putAudio("clip-1");
    harness.editor.emit("playCampaignAudio", {
      campaign_id: "foundry_dev",
      audio_id: "clip-1",
    });
    await harness.gm.page.waitForFunction(() => window.__npcAudioPlayed === true, null, { timeout: 20_000 });
  }, 120_000);

  it("unbinds the world when the editor forces a disconnect", async () => {
    harness = await startHarness();
    await harness.bind();
    await expect.poll(() => harness.editor.joinedFoundry, { timeout: 15_000 }).toBe(true);
    harness.editor.emit("forceDisconnect", {});
    await harness.gm.page.waitForFunction(() => !game.settings.get("npc-narrator", "session")?.sessionToken, null, { timeout: 20_000 });
  }, 120_000);
});
