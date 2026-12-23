import { describe, expect, it } from "vitest";
import {
  bestNameMatch,
  buildTableStatusHtml,
  campaignAudioUrl,
  helpHtml,
  isNarratorNpcToken,
  journalNoticeCopy,
  npcDisplayName,
  partyLabelForPlayerId,
  resolveSpeakingActor,
  sessionExpiryState,
  shouldPlayFoundryAudio,
  userFacingFoundryError,
} from "../scripts/narrator-pure.js";

describe("bestNameMatch uniqueness", () => {
  it("rejects ambiguous substring hits", () => {
    const items = [
      { id: "a", name: "Guard Captain" },
      { id: "b", name: "Town Guard" },
    ];
    expect(bestNameMatch("Guard", items)).toBeNull();
  });
});

describe("userFacingFoundryError", () => {
  it("turns session and off-scene codes into next steps", () => {
    expect(userFacingFoundryError(401, { error: "Valid Foundry session required." })).toMatch(/pairing code/i);
    expect(userFacingFoundryError(400, { error: "npc_not_in_campaign" })).toMatch(/remap/i);
    expect(
      userFacingFoundryError(403, {
        error: "off_scene",
        message: "Your character is off scene.",
        group_name: "Docks",
      }),
    ).toMatch(/off scene/i);
  });
});

describe("identity helpers", () => {
  it("prefers the assigned character and does not pick a random owned actor", () => {
    expect(
      resolveSpeakingActor({
        assignedActor: { id: "pc-1" },
        ownedActors: [{ id: "pc-1" }, { id: "pc-2" }],
      })?.id,
    ).toBe("pc-1");
    expect(
      resolveSpeakingActor({
        assignedActor: null,
        ownedActors: [{ id: "pc-1" }, { id: "pc-2" }],
      }),
    ).toBeNull();
  });

  it("labels party members and NPCs by display name", () => {
    expect(partyLabelForPlayerId("player_alden", [{ player_id: "player_alden", name: "Alden" }])).toBe("Alden");
    expect(npcDisplayName("innkeeper", [{ id: "innkeeper", name: "Innkeeper" }])).toBe("Innkeeper");
  });

  it("treats mapped party actors as non-NPC tokens", () => {
    expect(
      isNarratorNpcToken({
        actorId: "a1",
        actorName: "Alden",
        partyMaps: { a1: "player_alden" },
        npcs: [{ id: "innkeeper", name: "Innkeeper" }],
      }),
    ).toBe(false);
    expect(
      isNarratorNpcToken({
        actorId: "n1",
        actorName: "Innkeeper",
        npcs: [{ id: "innkeeper", name: "Innkeeper" }],
      }),
    ).toBe(true);
  });
});

describe("table status / help / journals / audio", () => {
  it("builds player-facing status and GM mapping gaps", () => {
    const html = buildTableStatusHtml({
      bound: true,
      campaignId: "greyhaven_intro",
      expiresAt: new Date(Date.now() + 3_600_000).toISOString(),
      hubConnected: true,
      playerMapped: true,
      playerLabel: "Alden",
      tokenName: "Innkeeper",
      tokenNpcName: "Innkeeper",
      tokenIsNpc: true,
      locationName: "The Docks",
      isGM: true,
      unmappedNpcs: ["Guard"],
    });
    expect(html).toContain("greyhaven_intro");
    expect(html).toContain("Alden");
    expect(html).toContain("The Docks");
    expect(html).toContain("Guard");
  });

  it("lists help commands for players and GMs", () => {
    expect(helpHtml(false)).toContain("/narrator whoami");
    expect(helpHtml(true)).toContain("/narrator bind");
  });

  it("notices recaps and handouts differently", () => {
    expect(journalNoticeCopy({ recapId: "abc", title: "Harbor", audience: "player" }).pageName).toBe("Recap");
    expect(journalNoticeCopy({ recapId: "handout:letter", title: "Letter", audience: "player" }).handout).toBe(true);
  });

  it("builds campaign audio URLs and honors mute", () => {
    expect(campaignAudioUrl({ audio_id: "clip1" }, "https://www.npcnarrator.com/")).toBe(
      "https://www.npcnarrator.com/api/campaign-audio/clip1",
    );
    expect(shouldPlayFoundryAudio({ audio_id: "clip1", campaign_id: "c1" }, { campaignId: "c1" }, true)).toBe(false);
    expect(sessionExpiryState(new Date(Date.now() - 1000).toISOString()).expired).toBe(true);
  });
});
