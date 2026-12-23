# Foundry integration testing

This module can run against this machine’s licensed Foundry VTT so release checks do not depend on the live `dev` world or desktop Foundry on port `30000`. The harness copies `dev` into a temp data path, overlays the current repo module, launches Foundry with Node, and logs in with Playwright.

## What the harness proves

```text
Vitest
  → local Foundry (copy of world `dev` + current module)
    → stub editor  or  local Yaml Editor (+ stub middleware)
```

| Layer | Backend | Confidence |
|---|---|---|
| 1 | Real Foundry + stub editor HTTP/SignalR | Module UX: commands, bind/unbind, mapping, chat/whisper, captions, journals, audio |
| 2 | Real Foundry + local Yaml Editor | Module/editor contract: pairing, sessions, catalogs, `npc-turn`, SignalR captions, journal export |

Existing helper unit tests stay in `tests/*.test.js`. The journey suite lives in `tests/integration/`.

## Run

```bash
npm install
npx playwright install chromium
npm test
```

Layer 1 and Layer 2 skip when Foundry is not installed, unless `NPC_REQUIRE_FOUNDRY_HARNESS=1`. Layer 2 looks for the sibling editor at `../NPC-Yaml-Editor-CSharp`. Override with `NPC_YAML_EDITOR_ROOT` if needed. If that project is missing, Layer 2 is skipped unless `NPC_REQUIRE_FOUNDRY_LAYER2=1`.

Optional path overrides: `NPC_FOUNDRY_INSTALL` (default `D:\Foundry Virtual Tabletop`) and `NPC_FOUNDRY_DATA` (default `d:\FoundryVTT`). These are not required for normal local play and do not belong in `.env`.

On this machine Foundry and the editor are present, so Foundry-related changes must run the harness:

```bash
# from the Foundry module repo
npm test

# from the editor repo, against the current editor checkout
.\scripts\Test-FoundryHarness.ps1
```

The harness never mutates the live `d:\FoundryVTT\Data\worlds\dev` world. It copies `Config/license.json` into a temp data path and deletes that path after the suite. Do not commit license files or world data.

The local editor starts with:

- `Auth__RequireAuthentication=true` and `Auth__RequireMfa=false`
- development GM login (`gm@npc.test`)
- tenant YAML under a temp `Editor__DataRoot`
- stub middleware for `/npc-turn`, `/dm/message`, `/session-recap/generate`, and `/clip.wav`

## Live-only checks

The harness cannot honestly claim these. Keep them as a short live Foundry / demo-site smoke after a release:

1. **Canvas and token right-click visuals.** The suite targets tokens through Foundry APIs. Player right-click menus, Token HUD icons, and hover chrome still need a real GM/player window.
2. **Hosted Forge / CORS.** Local Foundry talks to a loopback stub or editor. Forge origins, HTTPS mixed content, and reverse-proxy SignalR still need a hosted smoke.
3. **Demo or production bind/playback smoke** on SmarterASP (`https://demo.npcnarrator.com` or `https://npcnarrator.com`): hosted deploy, MySQL session store, and multi-worker bindings.
4. **Real TTS quality.** Layer 2 plays a stub WAV. Voice, pacing, and portrait-linked speech stay a live listen.
5. **Full Torg rules, dice, and scene rendering.** The harness uses the `dev` world as a login/mapping fixture, not as a rules test.
