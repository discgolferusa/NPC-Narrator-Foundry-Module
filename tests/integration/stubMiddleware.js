import http from "node:http";
import { makeSilentWav } from "./wav.js";

export class StubMiddleware {
  url = "";
  lastNpcTurn = null;
  #server = null;

  async start() {
    this.#server = http.createServer((req, res) => {
      void this.#handle(req, res);
    });
    await new Promise((resolve) => this.#server.listen(0, "127.0.0.1", resolve));
    const address = this.#server.address();
    this.url = `http://127.0.0.1:${address.port}`;
    return this.url;
  }

  async stop() {
    await new Promise((resolve) => this.#server?.close(() => resolve()) ?? resolve());
    this.#server = null;
  }

  async #handle(req, res) {
    const url = new URL(req.url || "/", "http://127.0.0.1");
    const method = (req.method || "GET").toUpperCase();
    const chunks = [];
    for await (const chunk of req) {
      chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
    }
    const raw = Buffer.concat(chunks).toString("utf8");
    let body = {};
    if (raw.trim()) {
      try {
        body = JSON.parse(raw);
      } catch {
        body = {};
      }
    }

    if (method === "GET" && url.pathname === "/health") {
      this.#json(res, 200, { ok: true });
      return;
    }
    if (method === "GET" && url.pathname === "/clip.wav") {
      const wav = makeSilentWav(400);
      res.writeHead(200, { "Content-Type": "audio/wav", "Content-Length": wav.length });
      res.end(wav);
      return;
    }
    if (method === "GET" && url.pathname === "/party/characters") {
      this.#json(res, 200, {
        characters: [
          { player_id: "player_alden", name: "Alden" },
          { player_id: "player_sera", name: "Sera" },
        ],
      });
      return;
    }
    if (method === "GET" && url.pathname === "/scene/access") {
      this.#json(res, 200, { allowed: true });
      return;
    }
    if (method === "POST" && url.pathname === "/npc-turn") {
      this.lastNpcTurn = body;
      this.#json(res, 200, {
        narration_text: "The acolyte looks up.",
        dialogue_text: "The pain remembers you.",
        npc_name: "The Pain Acolyte",
        npc_id: body.npc_id ?? "the_pain_acolyte",
        player_id: body.player_id,
        player_text: body.text,
        audio_url: "/clip.wav",
      });
      return;
    }
    if (method === "POST" && url.pathname === "/dm/message") {
      this.#json(res, 200, {
        narration_text: "A cold wind crosses the Main scene.",
        dialogue_text: "The pain remembers you.",
        npc_name: "The Pain Acolyte",
        npc_id: body.npc_id ?? "the_pain_acolyte",
        audio_url: "/clip.wav",
      });
      return;
    }
    if (method === "POST" && url.pathname === "/session-recap/generate") {
      this.#json(res, 200, {
        content: {
          opening: "The party questioned the Pain Acolyte.",
          keyEvents: ["The acolyte answered."],
          people: ["The Pain Acolyte"],
          locations: ["Main scene"],
          discoveries: [],
          objectives: "Learn what the pain remembers.",
          closing: "The scene held.",
        },
        model: "stub",
      });
      return;
    }
    this.#json(res, 200, { ok: true });
  }

  #json(res, status, payload) {
    res.writeHead(status, { "Content-Type": "application/json" });
    res.end(JSON.stringify(payload));
  }
}
