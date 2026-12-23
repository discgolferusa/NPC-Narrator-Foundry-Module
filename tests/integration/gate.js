import { existsSync } from "node:fs";
import path from "node:path";
import { yamlEditorProjectPath } from "./localEditor.js";

export function foundryInstallRoot() {
  return process.env.NPC_FOUNDRY_INSTALL?.trim()
    || "D:\\Foundry Virtual Tabletop";
}

export function foundryDataRoot() {
  return process.env.NPC_FOUNDRY_DATA?.trim()
    || "d:\\FoundryVTT";
}

export function foundryMainPath() {
  return path.join(foundryInstallRoot(), "resources", "app", "main.js");
}

export function isHarnessRequired() {
  const raw = process.env.NPC_REQUIRE_FOUNDRY_HARNESS?.trim().toLowerCase();
  return raw === "1" || raw === "true";
}

export function isLayer2Required() {
  const raw = process.env.NPC_REQUIRE_FOUNDRY_LAYER2?.trim().toLowerCase();
  return raw === "1" || raw === "true" || isHarnessRequired();
}

export function hasLocalFoundry() {
  return existsSync(foundryMainPath())
    && existsSync(path.join(foundryDataRoot(), "Config", "license.json"))
    && existsSync(path.join(foundryDataRoot(), "Data", "worlds", "dev", "world.json"));
}

export function hasLocalYamlEditor() {
  return existsSync(yamlEditorProjectPath());
}

export function missingFoundryMessage() {
  return (
    `Licensed Foundry install not found. Expected ${foundryMainPath()} and a `
    + `dev world under ${foundryDataRoot()}. Set NPC_FOUNDRY_INSTALL / NPC_FOUNDRY_DATA.`
  );
}

export function missingEditorMessage() {
  return (
    `Yaml Editor project not found at ${yamlEditorProjectPath()}. `
    + "Set NPC_YAML_EDITOR_ROOT to the editor checkout, or clone NPC-Yaml-Editor-CSharp next to this repo."
  );
}
