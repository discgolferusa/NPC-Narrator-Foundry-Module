import { randomUUID } from "node:crypto";
import http from "node:http";
import { WebSocketServer } from "ws";
import { makeSilentWav } from "./wav.js";

const RECORD_SEPARATOR = "\x1e";

export class StubEditor {
  pairingCodes = new Set(["PAIRCODE1"]);
  party = [
    { player_id: "player_alden", name: "Alden" },
    { player_id: "player_sera", name: "Sera" },
  ];
  npcs = [
    { id: "the_pain_acolyte", name: "The Pain Acolyte", role: "Acolyte" },
    { id: "innkeep", name: "Innkeeper", role: "Innkeeper" },
  ];
  locations = [
    { id: "main_scene", name: "Main scene" },
  ];
  lastNpcTurn = null;
  sessionStatus = 200;
  sceneAccess = { allowed: true };
  joinedFoundry = false;
  url = "";

  #server = null;
  #wss = null;
  #sessions = new Map();
  #audio = new Map();
  #hubs = new Set();

  async start() {
    this.#server = http.createServer((req, res) => {
      void this.#handleHttp(req, res);
    });
    this.#wss = new WebSocketServer({ noServer: true });
    this.#server.on("upgrade", (req, socket, head) => {
      const url = new URL(req.url || "/", "http://127.0.0.1");
      if (url.pathname !== "/hubs/campaign-audio") {
        socket.destroy();
        return;
      }
      this.#wss.handleUpgrade(req, socket, head, (ws) => {
        this.#acceptHub(ws);
      });
    });
    await new Promise((resolve) => {
      this.#server.listen(0, "127.0.0.1", resolve);
    });
    const address = this.#server.address();
    this.url = `http://127.0.0.1:${address.port}`;
    return this.url;
  }

  async stop() {
    for (const hub of this.#hubs) {
      hub.socket.close();
    }
    this.#hubs.clear();
    await new Promise((resolve) => this.#wss?.close(() => resolve()) ?? resolve());
    await new Promise((resolve) => this.#server?.close(() => resolve()) ?? resolve());
    this.#server = null;
    this.#wss = null;
    this.joinedFoundry = false;
  }

  emit(event, payload) {
    const frame = JSON.stringify({ type: 1, target: event, arguments: [payload] }) + RECORD_SEPARATOR;
    for (const hub of this.#hubs) {
      if (hub.socket.readyState === hub.socket.OPEN) {
        hub.socket.send(frame);
      }
    }
  }

  putAudio(audioId, wav = makeSilentWav()) {
    this.#audio.set(audioId, wav);
  }

  #acceptHub(socket) {
    const client = { socket, sessionToken: null };
    this.#hubs.add(client);
    let handshakeDone = false;
    let buffer = "";
    socket.on("message", (raw) => {
      buffer += raw.toString();
      let index = buffer.indexOf(RECORD_SEPARATOR);
      while (index >= 0) {
        const frame = buffer.slice(0, index);
        buffer = buffer.slice(index + 1);
        if (!handshakeDone) {
          handshakeDone = true;
          socket.send("{}" + RECORD_SEPARATOR);
        } else if (frame) {
          this.#handleHubFrame(client, frame);
        }
        index = buffer.indexOf(RECORD_SEPARATOR);
      }
    });
    socket.on("close", () => {
      this.#hubs.delete(client);
      if (![...this.#hubs].some((hub) => hub.sessionToken)) {
        this.joinedFoundry = false;
      }
    });
  }

  #handleHubFrame(client, frame) {
    let message;
    try {
      message = JSON.parse(frame);
    } catch {
      return;
    }
    if (message.type === 6) {
      return;
    }
    if (message.type !== 1 || !message.target) {
      return;
    }
    if (message.target === "JoinAsFoundry") {
      const token = String(message.arguments?.[0] ?? "");
      if (!this.#sessions.has(token)) {
        client.socket.send(
          JSON.stringify({
            type: 3,
            invocationId: message.invocationId,
            error: "Invalid or expired Foundry session.",
          }) + RECORD_SEPARATOR,
        );
        return;
      }
      client.sessionToken = token;
      this.joinedFoundry = true;
      this.#complete(client, message.invocationId);
      return;
    }
    this.#complete(client, message.invocationId);
  }

  #complete(client, invocationId) {
    if (!invocationId) {
      return;
    }
    client.socket.send(JSON.stringify({ type: 3, invocationId }) + RECORD_SEPARATOR);
  }

  async #handleHttp(req, res) {
    this.#cors(res);
    if ((req.method || "GET").toUpperCase() === "OPTIONS") {
      res.writeHead(204);
      res.end();
      return;
    }

    const url = new URL(req.url || "/", "http://127.0.0.1");
    const method = (req.method || "GET").toUpperCase();

    if (method === "POST" && url.pathname === "/hubs/campaign-audio/negotiate") {
      const id = randomUUID();
      this.#json(res, 200, {
        negotiateVersion: 1,
        connectionId: id,
        connectionToken: id,
        availableTransports: [
          { transport: "WebSockets", transferFormats: ["Text", "Binary"] },
          { transport: "LongPolling", transferFormats: ["Text", "Binary"] },
        ],
      });
      return;
    }

    const body = await readBody(req);
    const bearer = bearerToken(req);

    try {
      if (method === "POST" && url.pathname === "/api/foundry/sessions") {
        if (this.sessionStatus !== 200) {
          this.#json(res, this.sessionStatus, { error: "Invalid or expired pairing token." });
          return;
        }
        const pairing = String(body.pairing_token || "");
        if (!this.pairingCodes.has(pairing)) {
          this.#json(res, 401, { error: "Invalid or expired pairing token." });
          return;
        }
        const token = `fsess_${randomUUID()}`;
        const session = {
          token,
          ownerUserId: "owner-1",
          campaignId: "foundry_dev",
          worldId: String(body.world_id || "dev"),
          channelKey: "owner-1:foundry_dev",
        };
        this.#sessions.set(token, session);
        this.#json(res, 200, {
          session_token: token,
          owner_user_id: session.ownerUserId,
          campaign_id: session.campaignId,
          world_id: session.worldId,
          channel_key: session.channelKey,
          expires_at: "2099-01-01T00:00:00Z",
        });
        return;
      }

      if (method === "DELETE" && url.pathname === "/api/foundry/sessions") {
        if (bearer) {
          this.#sessions.delete(bearer);
        }
        this.#json(res, 200, { ok: true });
        return;
      }

      const session = bearer ? this.#sessions.get(bearer) : undefined;
      if (url.pathname.startsWith("/api/foundry/") && url.pathname !== "/api/foundry/sessions") {
        if (!session) {
          this.#json(res, 401, { error: "Valid Foundry session required." });
          return;
        }
      }

      if (method === "GET" && url.pathname === "/api/foundry/campaign") {
        this.#json(res, 200, {
          owner_user_id: session.ownerUserId,
          campaign_id: session.campaignId,
          world_id: session.worldId,
          channel_key: session.channelKey,
          expires_at: "2099-01-01T00:00:00Z",
        });
        return;
      }

      if (method === "GET" && url.pathname === "/api/foundry/party/characters") {
        this.#json(res, 200, { characters: this.party });
        return;
      }

      if (method === "GET" && url.pathname === "/api/foundry/npcs") {
        this.#json(res, 200, { npcs: this.npcs });
        return;
      }

      if (method === "GET" && url.pathname === "/api/foundry/locations") {
        this.#json(res, 200, { locations: this.locations });
        return;
      }

      if (method === "GET" && url.pathname === "/api/foundry/scene/access") {
        this.#json(res, 200, this.sceneAccess);
        return;
      }

      if (method === "POST" && url.pathname === "/api/foundry/npc-turn") {
        this.lastNpcTurn = body;
        const npc = this.npcs.find((item) => item.id === body.npc_id) || this.npcs[0];
        this.#json(res, 200, {
          narration_text: "The acolyte looks up.",
          dialogue_text: "The pain remembers you.",
          npc_name: npc?.name || "NPC",
          npc_id: npc?.id,
          player_id: body.player_id,
          player_text: body.text,
          request_id: body.request_id,
        });
        return;
      }

      const audioMatch = url.pathname.match(/^\/api\/campaign-audio\/([^/]+)$/);
      if (method === "GET" && audioMatch) {
        const wav = this.#audio.get(decodeURIComponent(audioMatch[1])) ?? makeSilentWav();
        res.writeHead(200, {
          "Content-Type": "audio/wav",
          "Content-Length": wav.length,
          "Access-Control-Allow-Origin": "*",
        });
        res.end(wav);
        return;
      }

      this.#json(res, 404, { error: `stub missing ${method} ${url.pathname}` });
    } catch (error) {
      this.#json(res, 500, { error: error instanceof Error ? error.message : String(error) });
    }
  }

  #cors(res) {
    res.setHeader("Access-Control-Allow-Origin", "*");
    res.setHeader("Access-Control-Allow-Headers", "Authorization, Content-Type, Accept, X-Requested-With, X-SignalR-User-Agent");
    res.setHeader("Access-Control-Allow-Methods", "GET,POST,PUT,DELETE,OPTIONS");
  }

  #json(res, status, payload) {
    const body = JSON.stringify(payload);
    res.writeHead(status, { "Content-Type": "application/json" });
    res.end(body);
  }
}

function bearerToken(req) {
  const header = req.headers.authorization || "";
  return header.toLowerCase().startsWith("bearer ") ? header.slice(7).trim() : null;
}

async function readBody(req) {
  const chunks = [];
  for await (const chunk of req) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
  }
  if (chunks.length === 0) {
    return {};
  }
  const raw = Buffer.concat(chunks).toString("utf8");
  if (!raw.trim()) {
    return {};
  }
  try {
    return JSON.parse(raw);
  } catch {
    return {};
  }
}
