import { chromium } from "playwright";
import { startFoundry } from "./foundryLaunch.js";
import { StubEditor } from "./stubEditor.js";

const MODULE_ID = "npc-narrator";

let sharedFoundry = null;
let sharedBrowser = null;

export async function getSharedFoundry() {
  if (!sharedFoundry) {
    sharedFoundry = await startFoundry();
  }
  if (!sharedBrowser) {
    sharedBrowser = await chromium.launch({ headless: true });
  }
  return { foundry: sharedFoundry, browser: sharedBrowser };
}

export async function stopSharedFoundry() {
  await sharedBrowser?.close();
  sharedBrowser = null;
  await sharedFoundry?.stop();
  sharedFoundry = null;
}

export async function startHarness(options = {}) {
  const { foundry, browser } = await getSharedFoundry();
  const editor = options.editor ?? new StubEditor();
  const editorUrl = options.editorUrl ?? await editor.start();
  const gm = await login(browser, foundry.url, "Gamemaster");
  await prepareWorld(gm.page, editorUrl);
  const player = await ensurePlayer(browser, foundry.url, gm.page);

  return {
    foundry,
    editor,
    editorUrl,
    gm,
    player,
    bind: async (pairingCode = "PAIRCODE1") => {
      await bindWorld(gm.page, pairingCode);
    },
    unbind: async () => {
      await gm.page.evaluate(async () => {
        await game.npcNarrator.unbind();
      });
    },
    close: async () => {
      try {
        await gm.page.evaluate(async () => {
          if (game.npcNarrator?.unbind) {
            await game.npcNarrator.unbind();
          }
        });
      } catch {
        // page may already be closed
      }
      await player.context.close();
      await gm.context.close();
      if (!options.editorUrl) {
        await editor.stop();
      }
    },
  };
}

async function login(browser, foundryUrl, userName) {
  const context = await browser.newContext();
  const page = await context.newPage();
  page.setDefaultTimeout(30_000);
  await page.goto(`${foundryUrl}/join`, { waitUntil: "domcontentloaded" });
  await page.waitForSelector("select[name='userId'], #join-username");
  const userSelect = page.locator("select[name='userId'], #join-username").first();
  if (await userSelect.count()) {
    const value = await userSelect.locator("option", { hasText: userName }).getAttribute("value");
    if (!value) {
      throw new Error(`Foundry user ${userName} was not on the join screen.`);
    }
    await userSelect.selectOption(value);
  }
  const password = page.locator("input[name='password']");
  if (await password.count()) {
    await password.fill("");
  }
  await Promise.all([
    page.waitForURL(/\/game/, { timeout: 60_000 }),
    page.locator("button[name='join'], button[type='submit']").first().click(),
  ]);
  await page.waitForFunction(() => globalThis.game?.ready === true, null, { timeout: 90_000 });
  await dismissPrompts(page);
  await page.waitForFunction(() => Boolean(globalThis.game?.npcNarrator), null, { timeout: 30_000 });
  return { context, page };
}

async function dismissPrompts(page) {
  await page.evaluate(async () => {
    for (const app of Object.values(ui.windows || {})) {
      try {
        await app.close();
      } catch {
        // ignore tour/setup windows
      }
    }
  });
}

async function prepareWorld(page, editorUrl) {
  await page.evaluate(async ({ moduleId, editorUrl: url }) => {
    await game.settings.set(moduleId, "session", {});
    await game.settings.set(moduleId, "editorBaseUrl", url);
    const scene = game.scenes.getName("Main scene") || game.scenes.contents[0];
    if (scene && !scene.active) {
      await scene.activate();
    }
    const barbarian = game.actors.getName("The Barbarian");
    const acolyte = game.actors.getName("The Pain Acolyte");
    if (barbarian && game.user.character?.id !== barbarian.id) {
      await game.user.update({ character: barbarian.id });
    }
    if (barbarian) {
      const maps = { ...(game.settings.get(moduleId, "partyMaps") || {}) };
      maps[barbarian.id] = "player_alden";
      await game.settings.set(moduleId, "partyMaps", maps);
    }
    if (acolyte) {
      const overrides = { ...(game.settings.get(moduleId, "npcOverrides") || {}) };
      overrides[acolyte.id] = "the_pain_acolyte";
      await game.settings.set(moduleId, "npcOverrides", overrides);
    }
    if (scene) {
      const locationMaps = { ...(game.settings.get(moduleId, "locationMaps") || {}) };
      locationMaps[scene.id] = "main_scene";
      await game.settings.set(moduleId, "locationMaps", locationMaps);
      const hasAcolyte = scene.tokens.contents.some((token) => token.actor?.name === "The Pain Acolyte" || token.name === "The Pain Acolyte");
      if (acolyte && !hasAcolyte) {
        await scene.createEmbeddedDocuments("Token", [{
          name: "The Pain Acolyte",
          actorId: acolyte.id,
          x: 1000,
          y: 1000,
        }]);
      }
      const hasBarbarian = scene.tokens.contents.some((token) => token.actor?.name === "The Barbarian" || token.name === "The Barbarian");
      if (barbarian && !hasBarbarian) {
        await scene.createEmbeddedDocuments("Token", [{
          name: "The Barbarian",
          actorId: barbarian.id,
          x: 1200,
          y: 1000,
        }]);
      }
    }
  }, { moduleId: MODULE_ID, editorUrl });
  await page.waitForFunction(() => Boolean(canvas?.ready), null, { timeout: 45_000 });
}

async function ensurePlayer(browser, foundryUrl, gmPage) {
  await gmPage.evaluate(async () => {
    let player = game.users.find((user) => user.name === "Player");
    if (!player) {
      player = await User.create({ name: "Player", role: 1 });
    }
    const barbarian = game.actors.getName("The Barbarian");
    if (player && barbarian) {
      await player.update({ character: barbarian.id });
      await barbarian.update({
        ownership: {
          ...(barbarian.ownership || {}),
          [player.id]: 3,
        },
      });
    }
  });
  return await login(browser, foundryUrl, "Player");
}

export async function chatCommand(page, command) {
  await page.evaluate((message) => ui.chat.processMessage(message), command);
}

export async function mapActor(page, actorName, { partyId, npcId } = {}) {
  const mapping = page.evaluate(async (name) => {
    const actor = game.actors.getName(name);
    if (!actor) {
      throw new Error(`Actor ${name} was not in the world.`);
    }
    await game.npcNarrator.mapActor(actor);
  }, actorName);
  if (partyId) {
    await page.locator("#npc-narrator-party-map").waitFor({ timeout: 15_000 });
    await page.locator("#npc-narrator-party-map").selectOption(partyId);
  }
  if (npcId) {
    await page.locator("#npc-narrator-npc-map").waitFor({ timeout: 15_000 });
    await page.locator("#npc-narrator-npc-map").selectOption(npcId);
  }
  await page.getByRole("button", { name: /Save/i }).click();
  await mapping;
}

export async function bindWorld(page, pairingCode) {
  const bindPromise = page.evaluate(() => game.npcNarrator.bind());
  const dialog = page.locator(".npc-narrator-dialog, .dialog, dialog, .application").filter({ hasText: "Pairing code" }).first();
  await dialog.waitFor({ timeout: 15_000 });
  await page.locator("#npc-narrator-pairing").fill(pairingCode);
  await page.locator("button[data-action='bind']").click();
  await bindPromise;
  await page.waitForFunction(() => {
    const session = game.settings.get("npc-narrator", "session");
    return Boolean(session?.sessionToken);
  }, null, { timeout: 20_000 });
}

export async function targetNpc(page, name = "The Pain Acolyte") {
  await page.evaluate((tokenName) => {
    const token = canvas.tokens.placeables.find((item) => item.name === tokenName || item.actor?.name === tokenName);
    if (!token) {
      throw new Error(`Token ${tokenName} was not on the canvas.`);
    }
    token.setTarget(true, { releaseOthers: true });
  }, name);
}

export async function sendChat(page, text, visibility = "chat") {
  const prompt = page.evaluate((mode) => {
    if (mode === "whisper") {
      return game.npcNarrator.whisper();
    }
    return game.npcNarrator.chat();
  }, visibility);
  await page.locator("#npc-narrator-text").waitFor({ timeout: 15_000 });
  await page.locator("#npc-narrator-text").fill(text);
  await page.getByRole("button", { name: /Send/i }).click();
  await prompt;
}

export async function chatContents(page) {
  return await page.evaluate(() => game.messages.contents.map((message) => ({
    content: message.content,
    whisper: message.whisper,
    speaker: message.speaker?.alias || "",
  })));
}

export async function waitForChat(page, pattern) {
  await page.waitForFunction((source) => {
    const regex = new RegExp(source, "i");
    return game.messages.contents.some((message) => regex.test(message.content || ""));
  }, pattern, { timeout: 20_000 });
}
