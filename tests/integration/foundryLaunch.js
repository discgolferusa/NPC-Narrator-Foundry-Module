import { spawn, spawnSync } from "node:child_process";
import { cpSync, existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, rmSync, symlinkSync, unlinkSync, writeFileSync } from "node:fs";
import { mkdtemp } from "node:fs/promises";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { foundryDataRoot, foundryMainPath } from "./gate.js";

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const WORLD_ID = "dev";
const STATE_PATH = path.join(os.tmpdir(), "npc-foundry-harness-state.json");

export async function startFoundry() {
  const dataRoot = await mkdtemp(path.join(os.tmpdir(), "npc-foundry-"));
  await prepareDataPath(dataRoot);
  const port = await freePort();
  const url = `http://127.0.0.1:${port}`;
  const child = spawn(
    process.execPath,
    [
      foundryMainPath(),
      `--dataPath=${dataRoot}`,
      `--port=${port}`,
      "--noupnp",
      "--noupdate",
    ],
    {
      cwd: path.dirname(foundryMainPath()),
      stdio: ["ignore", "pipe", "pipe"],
      windowsHide: true,
    },
  );

  try {
    writeHarnessState({ pid: child.pid, dataRoot });
    await waitForServer(url, child);
    await launchWorld(url);
    await waitForWorld(url, child);
  } catch (error) {
    await stopFoundryProcess(child);
    removeTempDataPath(dataRoot);
    clearHarnessState();
    throw error;
  }

  return {
    url,
    port,
    dataRoot,
    worldId: WORLD_ID,
    stop: async () => {
      await stopFoundryProcess(child);
      removeTempDataPath(dataRoot);
      clearHarnessState();
    },
  };
}

async function prepareDataPath(dataRoot) {
  const source = foundryDataRoot();
  mkdirSync(path.join(dataRoot, "Config"), { recursive: true });
  mkdirSync(path.join(dataRoot, "Data", "worlds"), { recursive: true });
  mkdirSync(path.join(dataRoot, "Data", "systems"), { recursive: true });
  mkdirSync(path.join(dataRoot, "Data", "modules"), { recursive: true });
  mkdirSync(path.join(dataRoot, "Logs"), { recursive: true });

  cpSync(path.join(source, "Config", "license.json"), path.join(dataRoot, "Config", "license.json"));
  if (existsSync(path.join(source, "Config", "package-index.json"))) {
    cpSync(path.join(source, "Config", "package-index.json"), path.join(dataRoot, "Config", "package-index.json"));
  }
  writeFileSync(
    path.join(dataRoot, "Config", "options.json"),
    JSON.stringify({
      dataPath: dataRoot.replaceAll("\\", "/"),
      port: 30001,
      upnp: false,
      world: null,
    }, null, 2),
  );

  junction(path.join(source, "Data", "systems", "torgeternity"), path.join(dataRoot, "Data", "systems", "torgeternity"));

  const modulesRoot = path.join(source, "Data", "modules");
  for (const name of readdirSync(modulesRoot)) {
    if (name === "npc-narrator" || name === "README.txt") {
      continue;
    }
    const from = path.join(modulesRoot, name);
    junction(from, path.join(dataRoot, "Data", "modules", name));
  }

  cpSync(
    path.join(source, "Data", "worlds", WORLD_ID),
    path.join(dataRoot, "Data", "worlds", WORLD_ID),
    {
      recursive: true,
      filter: (src) => !src.endsWith("LOCK") && !src.endsWith(".lock"),
    },
  );
  overlayModule(path.join(dataRoot, "Data", "modules", "npc-narrator"));
  const worldManifest = path.join(dataRoot, "Data", "worlds", WORLD_ID, "world.json");
  const world = JSON.parse(readFileSync(worldManifest, "utf8"));
  world.coreVersion = "14.370";
  world.compatibility = { ...(world.compatibility || {}), minimum: "14", verified: "14.370" };
  writeFileSync(worldManifest, JSON.stringify(world, null, 2));
}

function overlayModule(dest) {
  mkdirSync(dest, { recursive: true });
  for (const name of ["module.json", "scripts", "styles", "templates", "lib", "LICENSE", "README.md", "CHANGELOG.md"]) {
    const from = path.join(REPO_ROOT, name);
    if (!existsSync(from)) {
      continue;
    }
    cpSync(from, path.join(dest, name), { recursive: true });
  }
}

export async function stopHarnessFoundryFromState() {
  const state = readHarnessState();
  if (state?.pid) {
    await stopFoundryProcess({ pid: state.pid, exitCode: null });
  }
  if (state?.dataRoot) {
    removeTempDataPath(state.dataRoot);
  }
  clearHarnessState();
}

export function sweepHarnessTempDirs() {
  const tmp = os.tmpdir();
  for (const name of readdirSync(tmp)) {
    if (!name.startsWith("npc-foundry-") || name === "npc-foundry-harness-state.json") {
      continue;
    }
    removeTempDataPath(path.join(tmp, name));
  }
}

function writeHarnessState(state) {
  writeFileSync(STATE_PATH, JSON.stringify(state));
}

function readHarnessState() {
  if (!existsSync(STATE_PATH)) {
    return null;
  }
  try {
    return JSON.parse(readFileSync(STATE_PATH, "utf8"));
  } catch {
    return null;
  }
}

function clearHarnessState() {
  rmSync(STATE_PATH, { force: true });
}

function removeTempDataPath(dataRoot) {
  if (!dataRoot || !existsSync(dataRoot)) {
    return;
  }
  unlinkJunctions(dataRoot);
  for (let attempt = 0; attempt < 10; attempt += 1) {
    try {
      rmSync(dataRoot, { recursive: true, force: true });
      return;
    } catch (error) {
      if (attempt === 9) {
        throw error;
      }
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 300);
    }
  }
}

function unlinkJunctions(dir) {
  for (const name of readdirSync(dir)) {
    const full = path.join(dir, name);
    const stat = lstatSync(full);
    if (stat.isSymbolicLink()) {
      unlinkSync(full);
      continue;
    }
    if (stat.isDirectory()) {
      unlinkJunctions(full);
    }
  }
}

function junction(from, to) {
  if (!existsSync(from) || existsSync(to)) {
    return;
  }
  symlinkSync(from, to, process.platform === "win32" ? "junction" : "dir");
}

async function waitForServer(url, child) {
  const started = Date.now();
  let output = "";
  child.stdout?.on("data", (chunk) => {
    output += String(chunk);
  });
  child.stderr?.on("data", (chunk) => {
    output += String(chunk);
  });
  while (Date.now() - started < 60_000) {
    if (child.exitCode !== null) {
      throw new Error(`Foundry exited before the server became ready.\n${output.slice(-4000)}`);
    }
    try {
      const response = await fetch(`${url}/api/status`);
      if (response.ok) {
        return;
      }
    } catch {
      // still starting
    }
    await new Promise((resolve) => setTimeout(resolve, 400));
  }
  throw new Error(`Foundry server did not start at ${url}.\n${output.slice(-4000)}`);
}

async function launchWorld(url) {
  const response = await fetch(`${url}/setup`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Origin: url,
    },
    body: JSON.stringify({ action: "launchWorld", world: WORLD_ID }),
    redirect: "manual",
  });
  if (response.status !== 302 && !response.ok) {
    throw new Error(`Foundry world launch failed (${response.status}): ${await response.text()}`);
  }
}

async function waitForWorld(url, child) {
  const started = Date.now();
  let output = "";
  child.stdout?.on("data", (chunk) => {
    output += String(chunk);
  });
  child.stderr?.on("data", (chunk) => {
    output += String(chunk);
  });
  while (Date.now() - started < 120_000) {
    if (child.exitCode !== null) {
      throw new Error(`Foundry exited before the world became ready.\n${output.slice(-4000)}`);
    }
    try {
      const response = await fetch(`${url}/api/status`);
      if (response.ok) {
        const status = await response.json();
        if (status?.active) {
          return;
        }
      }
    } catch {
      // still starting
    }
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
  throw new Error(`Foundry world did not become active at ${url}.\n${output.slice(-4000)}`);
}

async function stopFoundryProcess(child) {
  if (!child?.pid) {
    return;
  }
  if (child.exitCode !== null && child.exitCode !== undefined) {
    return;
  }
  if (process.platform === "win32") {
    spawnSync("taskkill", ["/pid", String(child.pid), "/t", "/f"], { stdio: "ignore" });
  } else {
    child.kill("SIGTERM");
  }
  const started = Date.now();
  while (child.exitCode === null && Date.now() - started < 10_000) {
    await new Promise((resolve) => setTimeout(resolve, 200));
  }
}

async function freePort() {
  return await new Promise((resolve, reject) => {
    const server = net.createServer();
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      if (!address || typeof address === "string") {
        reject(new Error("Could not allocate a Foundry port."));
        return;
      }
      const port = address.port;
      server.close(() => resolve(port));
    });
  });
}
