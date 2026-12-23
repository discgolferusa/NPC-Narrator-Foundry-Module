import { describe, expect, it, vi } from "vitest";
import {
  applyJournalExport,
  buildJournalCreateData,
  findExistingJournal,
  normalizeJournalExportPayload,
  JOURNAL_OWNERSHIP_OBSERVER,
} from "../scripts/narrator-pure.js";

const RECAP_ID = "3f1c5a52-0000-4000-8000-000000000001";

function payload(overrides = {}) {
  return {
    recapId: RECAP_ID,
    audience: "player",
    title: "Secrets Beneath the Harbor",
    journalName: "The Ashen Kingdom — Session 12 (Players)",
    html: "<p>The party descended.</p>",
    ...overrides,
  };
}

describe("journal export", () => {
  it("accepts a valid payload and titles handout pages", () => {
    const n = normalizeJournalExportPayload(payload());
    expect(n).toMatchObject({ recapId: RECAP_ID, audience: "player" });
    const created = buildJournalCreateData(
      normalizeJournalExportPayload(payload({ recapId: "handout:letter", title: "Dock Letter" })),
    );
    expect(created.pages[0].name).toBe("Handout");
    expect(created.ownership.default).toBe(JOURNAL_OWNERSHIP_OBSERVER);
  });

  it("upserts a journal for the active GM", async () => {
    const created = [];
    const JournalEntryClass = {
      create: vi.fn(async (data) => {
        const journal = { ...data, id: "j1" };
        created.push(journal);
        return journal;
      }),
    };
    const result = await applyJournalExport(payload(), {
      journals: [],
      JournalEntryClass,
      isActiveGm: true,
    });
    expect(result.action).toBe("created");
    expect(findExistingJournal(created, RECAP_ID, "player")).toBeTruthy();
  });

  it("ignores export on non-active GM clients", async () => {
    const result = await applyJournalExport(payload(), {
      journals: [],
      JournalEntryClass: { create: vi.fn() },
      isActiveGm: false,
    });
    expect(result).toEqual({ action: "ignored", reason: "not-active-gm" });
  });
});
