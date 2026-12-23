import { describe, expect, it, vi } from "vitest";
import {
  applyJournalExport,
  buildJournalCreateData,
  buildJournalUpdateData,
  findExistingJournal,
  findJournalExportPage,
  normalizeJournalExportPayload,
  JOURNAL_OWNERSHIP_NONE,
  JOURNAL_OWNERSHIP_OBSERVER,
  JOURNAL_PAGE_FORMAT_HTML,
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

function fakeJournal({ recapId, audience, pages = [] } = {}) {
  const page = (p) => ({ type: p.type ?? "text", update: vi.fn(async () => {}) });
  return {
    flags: { "npc-narrator": { recapId, audience } },
    pages: { contents: pages.map(page) },
    update: vi.fn(async () => {}),
    createEmbeddedDocuments: vi.fn(async () => {}),
  };
}

describe("normalizeJournalExportPayload", () => {
  it("accepts a valid payload", () => {
    const n = normalizeJournalExportPayload(payload());
    expect(n).toMatchObject({ recapId: RECAP_ID, audience: "player", html: "<p>The party descended.</p>" });
  });

  it("wraps plain text in escaped paragraphs", () => {
    const n = normalizeJournalExportPayload(payload({ html: "Line 1 > 0\nline two\n\nSecond & last" }));
    expect(n.html).toBe("<p>Line 1 &gt; 0<br>line two</p>\n<p>Second &amp; last</p>");
  });

  it("falls back to title when journalName is missing", () => {
    const n = normalizeJournalExportPayload(payload({ journalName: "" }));
    expect(n.journalName).toBe("Secrets Beneath the Harbor");
  });

  it.each([
    ["null", null],
    ["string", "nope"],
    ["missing recapId", payload({ recapId: "" })],
    ["non-string recapId", payload({ recapId: 5 })],
    ["bad audience", payload({ audience: "everyone" })],
    ["missing audience", payload({ audience: undefined })],
    ["missing html", payload({ html: undefined })],
    ["empty html", payload({ html: "   " })],
    ["no names", payload({ title: "", journalName: "" })],
  ])("rejects %s", (_label, bad) => {
    expect(normalizeJournalExportPayload(bad)).toBeNull();
  });
});

describe("findExistingJournal", () => {
  const player = fakeJournal({ recapId: RECAP_ID, audience: "player" });
  const gm = fakeJournal({ recapId: RECAP_ID, audience: "gm" });
  const other = fakeJournal({ recapId: "other", audience: "player" });

  it("matches by recapId and audience", () => {
    expect(findExistingJournal([other, gm, player], RECAP_ID, "player")).toBe(player);
    expect(findExistingJournal([other, gm, player], RECAP_ID, "gm")).toBe(gm);
  });

  it("returns null when no match or bad input", () => {
    expect(findExistingJournal([other], RECAP_ID, "player")).toBeNull();
    expect(findExistingJournal([player], RECAP_ID, "")).toBeNull();
    expect(findExistingJournal(null, RECAP_ID, "player")).toBeNull();
  });

  it("supports documents exposing getFlag", () => {
    const doc = { getFlag: (scope, key) => (scope === "npc-narrator" ? { recapId: RECAP_ID, audience: "gm" }[key] : undefined) };
    expect(findExistingJournal([doc], RECAP_ID, "gm")).toBe(doc);
  });
});

describe("buildJournalCreateData / buildJournalUpdateData", () => {
  it("player audience is OBSERVER with one HTML text page and flags", () => {
    const n = normalizeJournalExportPayload(payload());
    const data = buildJournalCreateData(n);
    expect(data.name).toBe(n.journalName);
    expect(data.ownership).toEqual({ default: JOURNAL_OWNERSHIP_OBSERVER });
    expect(data.flags["npc-narrator"]).toMatchObject({ recapId: RECAP_ID, audience: "player" });
    expect(data.pages).toHaveLength(1);
    expect(data.pages[0]).toMatchObject({
      type: "text",
      text: { format: JOURNAL_PAGE_FORMAT_HTML, content: n.html },
    });
    expect(data.pages[0].name).toBe("Recap");
  });

  it("titles handout pages as Handout", () => {
    const created = buildJournalCreateData(
      normalizeJournalExportPayload(payload({ recapId: "handout:letter", title: "Dock Letter" })),
    );
    expect(created.pages[0].name).toBe("Handout");
    expect(created.ownership.default).toBe(JOURNAL_OWNERSHIP_OBSERVER);
  });

  it("gm audience is NONE", () => {
    const data = buildJournalCreateData(normalizeJournalExportPayload(payload({ audience: "gm" })));
    expect(data.ownership.default).toBe(JOURNAL_OWNERSHIP_NONE);
  });

  it("update data carries name, ownership, flags and page content", () => {
    const n = normalizeJournalExportPayload(payload({ journalName: "Renamed", html: "<p>v2</p>" }));
    const update = buildJournalUpdateData(n);
    expect(update.entry.name).toBe("Renamed");
    expect(update.entry.ownership.default).toBe(JOURNAL_OWNERSHIP_OBSERVER);
    expect(update.entry.flags["npc-narrator"].recapId).toBe(RECAP_ID);
    expect(update.page.text).toEqual({ format: JOURNAL_PAGE_FORMAT_HTML, content: "<p>v2</p>" });
  });
});

describe("findJournalExportPage", () => {
  it("returns the first text page", () => {
    const j = fakeJournal({ pages: [{ type: "image" }, { type: "text" }] });
    expect(findJournalExportPage(j)).toBe(j.pages.contents[1]);
    expect(findJournalExportPage(fakeJournal())).toBeNull();
  });
});

describe("applyJournalExport (hub handler path)", () => {
  function deps(journals = [], isActiveGm = true) {
    return {
      journals,
      isActiveGm,
      JournalEntryClass: { create: vi.fn(async (data) => ({ created: data })) },
    };
  }

  it("creates a journal when none exists", async () => {
    const d = deps();
    const res = await applyJournalExport(payload(), d);
    expect(res.action).toBe("created");
    expect(d.JournalEntryClass.create).toHaveBeenCalledOnce();
    expect(d.JournalEntryClass.create.mock.calls[0][0].ownership.default).toBe(JOURNAL_OWNERSHIP_OBSERVER);
  });

  it("updates the existing journal and page instead of duplicating", async () => {
    const existing = fakeJournal({ recapId: RECAP_ID, audience: "player", pages: [{ type: "text" }] });
    const d = deps([existing]);
    const res = await applyJournalExport(payload({ journalName: "Updated", html: "<p>new</p>" }), d);
    expect(res.action).toBe("updated");
    expect(d.JournalEntryClass.create).not.toHaveBeenCalled();
    expect(existing.update).toHaveBeenCalledWith(expect.objectContaining({ name: "Updated" }));
    expect(existing.pages.contents[0].update).toHaveBeenCalledWith(
      expect.objectContaining({ text: { format: JOURNAL_PAGE_FORMAT_HTML, content: "<p>new</p>" } }),
    );
    expect(existing.createEmbeddedDocuments).not.toHaveBeenCalled();
  });

  it("adds a page when the existing journal has none", async () => {
    const existing = fakeJournal({ recapId: RECAP_ID, audience: "player" });
    const res = await applyJournalExport(payload(), deps([existing]));
    expect(res.action).toBe("updated");
    expect(existing.createEmbeddedDocuments).toHaveBeenCalledWith("JournalEntryPage", [expect.any(Object)]);
  });

  it("keeps player and gm journals for the same recap separate", async () => {
    const playerJ = fakeJournal({ recapId: RECAP_ID, audience: "player", pages: [{ type: "text" }] });
    const d = deps([playerJ]);
    const res = await applyJournalExport(payload({ audience: "gm" }), d);
    expect(res.action).toBe("created");
    expect(playerJ.update).not.toHaveBeenCalled();
    expect(d.JournalEntryClass.create.mock.calls[0][0].ownership.default).toBe(JOURNAL_OWNERSHIP_NONE);
  });

  it("ignores non-active GMs and bad payloads without throwing", async () => {
    const d = deps([], false);
    expect(await applyJournalExport(payload(), d)).toMatchObject({ action: "ignored", reason: "not-active-gm" });
    const d2 = deps();
    expect(await applyJournalExport({ nonsense: true }, d2)).toMatchObject({ action: "ignored", reason: "invalid-payload" });
    expect(await applyJournalExport(undefined, d2)).toMatchObject({ action: "ignored" });
    expect(d2.JournalEntryClass.create).not.toHaveBeenCalled();
  });
});
