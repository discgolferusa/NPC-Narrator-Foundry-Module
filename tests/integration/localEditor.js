import { spawn, spawnSync } from "node:child_process";
import { existsSync, rmSync } from "node:fs";
import { mkdir, mkdtemp, writeFile } from "node:fs/promises";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { StubMiddleware } from "./stubMiddleware.js";

const CAMPAIGN_ID = "foundry_dev";
const GM_EMAIL = "gm@npc.test";
const GM_PASSWORD = "integration-test-pass";
const DEVELOPMENT_USER_ID = "default";

export function yamlEditorRoot() {
  return process.env.NPC_YAML_EDITOR_ROOT?.trim()
    || path.resolve(process.cwd(), "..", "NPC-Yaml-Editor-CSharp");
}

export function yamlEditorProjectPath() {
  return path.join(yamlEditorRoot(), "src", "YamlEditor", "YamlEditor.csproj");
}

export async function startLocalEditor() {
  const project = yamlEditorProjectPath();
  if (!existsSync(project)) {
    throw new Error(`Yaml Editor project not found at ${project}. Set NPC_YAML_EDITOR_ROOT.`);
  }

  const middleware = new StubMiddleware();
  await middleware.start();
  const dataRoot = await mkdtemp(path.join(os.tmpdir(), "npc-foundry-editor-"));
  await seedTenant(dataRoot);
  await buildEditor(project);
  const port = await freePort();
  const url = `http://127.0.0.1:${port}`;

  const child = spawn(
    "dotnet",
    ["run", "--project", project, "--no-build", "--no-launch-profile", "--urls", url],
    {
      cwd: path.join(yamlEditorRoot(), "src", "YamlEditor"),
      env: {
        ...process.env,
        ASPNETCORE_ENVIRONMENT: "Development",
        ASPNETCORE_URLS: url,
        Editor__UseLegacyNpcServerLayout: "false",
        Editor__DataRoot: dataRoot,
        Editor__LegacyNpcServerPath: dataRoot,
        Auth__RequireAuthentication: "true",
        Auth__RequireMfa: "false",
        Auth__DevelopmentEmail: GM_EMAIL,
        Auth__DevelopmentPassword: GM_PASSWORD,
        Auth__DevelopmentUserId: DEVELOPMENT_USER_ID,
        Foundry__Enabled: "true",
        GameApi__BaseUrl: middleware.url,
        GameApi__ApiKey: "integration-test",
        Database__ConnectionString: "",
      },
      stdio: ["ignore", "pipe", "pipe"],
    },
  );

  try {
    await waitForEditor(url, child);
  } catch (error) {
    await stopProcess(child);
    await middleware.stop();
    throw error;
  }

  const cookie = await login(url);

  return {
    url,
    cookie,
    campaignId: CAMPAIGN_ID,
    dataRoot,
    middleware,
    createPairing: async (campaignId = CAMPAIGN_ID) => {
      const response = await fetch(`${url}/api/foundry/pairing`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Cookie: cookie },
        body: JSON.stringify({ campaign_id: campaignId }),
      });
      if (!response.ok) {
        throw new Error(`Foundry pairing failed (${response.status}): ${await response.text()}`);
      }
      const payload = await response.json();
      if (!payload.pairing_token) {
        throw new Error("Pairing response missing pairing_token.");
      }
      return payload.pairing_token;
    },
    listDevices: async (campaignId = CAMPAIGN_ID) => {
      const response = await fetch(`${url}/api/campaign-audio/devices?campaignId=${encodeURIComponent(campaignId)}`, {
        headers: { Cookie: cookie },
      });
      if (!response.ok) {
        throw new Error(`Device list failed (${response.status}): ${await response.text()}`);
      }
      return await response.json();
    },
    sendDmMessage: async (text, campaignId = CAMPAIGN_ID) => {
      const response = await fetch(`${url}/api/game/dm/message`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Cookie: cookie },
        body: JSON.stringify({
          campaign_id: campaignId,
          npc_id: "the_pain_acolyte",
          text,
        }),
      });
      if (!response.ok) {
        throw new Error(`DM message failed (${response.status}): ${await response.text()}`);
      }
      return await response.json();
    },
    exportJournal: async (campaignId = CAMPAIGN_ID) => {
      const instances = await fetch(`${url}/api/instances?campaign_id=${encodeURIComponent(campaignId)}`, {
        headers: { Cookie: cookie },
      });
      if (!instances.ok) {
        throw new Error(`Instance list failed (${instances.status}): ${await instances.text()}`);
      }
      const instancePayload = await instances.json();
      const instanceId = instancePayload.current_session_id || instancePayload.sessions?.[0]?.id;
      if (!instanceId) {
        throw new Error("No campaign instance available for recap export.");
      }
      const historical = await fetch(`${url}/api/campaigns/${encodeURIComponent(campaignId)}/gaming-sessions/historical`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Cookie: cookie },
        body: JSON.stringify({
          instance_id: instanceId,
          title: "Harness session",
          public_notes: "The party questioned the Pain Acolyte.",
          generate_recap: true,
        }),
      });
      if (!historical.ok) {
        throw new Error(`Historical session failed (${historical.status}): ${await historical.text()}`);
      }
      const created = await historical.json();
      const recapId = created.recap?.id || created.recap?.recap_id;
      if (!recapId) {
        throw new Error(`Historical session did not return a recap id: ${JSON.stringify(created)}`);
      }
      const started = Date.now();
      while (Date.now() - started < 30_000) {
        const recapResponse = await fetch(`${url}/api/campaigns/${encodeURIComponent(campaignId)}/recaps/${encodeURIComponent(recapId)}`, {
          headers: { Cookie: cookie },
        });
        if (recapResponse.ok) {
          const recap = await recapResponse.json();
          const status = recap.status || recap.recap?.status;
          if (status === "draft" || status === "published") {
            break;
          }
          if (status === "failed") {
            throw new Error(`Recap generation failed: ${JSON.stringify(recap)}`);
          }
        }
        await new Promise((resolve) => setTimeout(resolve, 500));
      }
      const exported = await fetch(`${url}/api/campaigns/${encodeURIComponent(campaignId)}/recaps/${encodeURIComponent(recapId)}/export-foundry`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Cookie: cookie },
        body: JSON.stringify({ audience: "player" }),
      });
      if (!exported.ok) {
        throw new Error(`Foundry journal export failed (${exported.status}): ${await exported.text()}`);
      }
      return recapId;
    },
    getPolicy: async (campaignId = CAMPAIGN_ID) => {
      const response = await fetch(`${url}/api/campaign-audio/policy?campaignId=${encodeURIComponent(campaignId)}`, {
        headers: { Cookie: cookie },
      });
      if (!response.ok) {
        throw new Error(`Policy read failed (${response.status}): ${await response.text()}`);
      }
      return await response.json();
    },
    putPolicy: async (body, campaignId = CAMPAIGN_ID) => {
      const response = await fetch(`${url}/api/campaign-audio/policy?campaignId=${encodeURIComponent(campaignId)}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json", Cookie: cookie },
        body: JSON.stringify(body),
      });
      if (!response.ok) {
        throw new Error(`Policy save failed (${response.status}): ${await response.text()}`);
      }
    },
    stop: async () => {
      await stopProcess(child);
      await middleware.stop();
      rmSync(dataRoot, { recursive: true, force: true });
    },
  };
}

async function seedTenant(dataRoot) {
  const tenant = path.join(dataRoot, "tenants", DEVELOPMENT_USER_ID);
  await mkdir(path.join(tenant, "campaigns"), { recursive: true });
  await mkdir(path.join(tenant, "parties"), { recursive: true });
  await mkdir(path.join(tenant, "npcs"), { recursive: true });
  await mkdir(path.join(tenant, "locations"), { recursive: true });
  await writeFile(
    path.join(tenant, "campaigns", "foundry-dev.yaml"),
    `campaign_id: ${CAMPAIGN_ID}\nname: Foundry Dev\n`,
    "utf8",
  );
  await writeFile(
    path.join(tenant, "parties", "heroes.yaml"),
    [
      "party_id: heroes",
      `campaign_id: ${CAMPAIGN_ID}`,
      "members:",
      "  - player_id: player_alden",
      "    name: Alden",
      "  - player_id: player_sera",
      "    name: Sera",
      "",
    ].join("\n"),
    "utf8",
  );
  await writeFile(
    path.join(tenant, "npcs", "pain-acolyte.yaml"),
    [
      "npc_id: the_pain_acolyte",
      "name: The Pain Acolyte",
      "role: acolyte",
      `campaign_id: ${CAMPAIGN_ID}`,
      "",
    ].join("\n"),
    "utf8",
  );
  await writeFile(
    path.join(tenant, "locations", "main-scene.yaml"),
    [
      "location_id: main_scene",
      "id: main_scene",
      "name: Main scene",
      `campaign_id: ${CAMPAIGN_ID}`,
      "",
    ].join("\n"),
    "utf8",
  );
}

async function login(url) {
  const response = await fetch(`${url}/api/auth/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email: GM_EMAIL, password: GM_PASSWORD }),
  });
  const body = await response.text();
  if (!response.ok) {
    throw new Error(`Login failed (${response.status}): ${body}`);
  }
  const cookies = typeof response.headers.getSetCookie === "function"
    ? response.headers.getSetCookie()
    : [];
  const raw = cookies.join("; ") || response.headers.get("set-cookie") || "";
  const match = raw.match(/YamlEditor\.Auth=[^;,\s]+/);
  if (!match) {
    throw new Error(`Login succeeded but no auth cookie was returned. Body: ${body}. Headers: ${raw || "(none)"}`);
  }
  return match[0];
}

async function buildEditor(project) {
  const result = spawnSync("dotnet", ["build", project, "-c", "Debug", "--nologo"], {
    encoding: "utf8",
    timeout: 180_000,
  });
  if (result.status !== 0) {
    throw new Error(`Yaml Editor build failed.\n${result.stdout}\n${result.stderr}`);
  }
}

async function waitForEditor(url, child) {
  const started = Date.now();
  let output = "";
  child.stderr?.on("data", (chunk) => {
    output += String(chunk);
  });
  child.stdout?.on("data", (chunk) => {
    output += String(chunk);
  });
  while (Date.now() - started < 90_000) {
    if (child.exitCode !== null) {
      throw new Error(`Yaml Editor exited before it became ready.\n${output.slice(-3000)}`);
    }
    try {
      const response = await fetch(`${url}/api/auth/status`);
      if (response.ok || response.status === 401) {
        return;
      }
    } catch {
      // still starting
    }
    await new Promise((resolve) => setTimeout(resolve, 400));
  }
  throw new Error(`Yaml Editor did not start at ${url}.\n${output.slice(-3000)}`);
}

async function stopProcess(child) {
  if (!child.pid || child.exitCode !== null) {
    return;
  }
  if (process.platform === "win32") {
    spawnSync("taskkill", ["/pid", String(child.pid), "/t", "/f"], { stdio: "ignore" });
    return;
  }
  child.kill("SIGTERM");
}

async function freePort() {
  return await new Promise((resolve, reject) => {
    const server = net.createServer();
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      if (!address || typeof address === "string") {
        reject(new Error("Could not allocate a port."));
        return;
      }
      const port = address.port;
      server.close(() => resolve(port));
    });
  });
}
