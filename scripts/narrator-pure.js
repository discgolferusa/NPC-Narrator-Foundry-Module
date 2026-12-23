/** Pure helpers extracted from npc-narrator.js for unit testing (no Foundry `game` dependency). */

export function normalizeName(value) {
  return String(value || "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

export function nameMatchScore(a, b) {
  const left = normalizeName(a);
  const right = normalizeName(b);
  if (!left || !right) return 0;
  if (left === right) return 100;
  if (left.includes(right) || right.includes(left)) return 80;
  return 0;
}

export function bestNameMatch(name, items, nameKey = "name") {
  let best = null;
  let bestScore = 0;
  let ties = 0;
  for (const item of items || []) {
    const score = nameMatchScore(name, item[nameKey]);
    if (score > bestScore) {
      bestScore = score;
      best = item;
      ties = 1;
    } else if (score === bestScore && score >= 80) {
      ties += 1;
    }
  }
  // Ambiguous substring hits (Guard vs Guard Captain / Town Guard) must be mapped explicitly.
  if (bestScore < 80 || ties !== 1) return null;
  return best;
}

/** Strip simple HTML and collapse whitespace for wizard prefill. Non-strings are ignored. */
export function plainTextSeed(value, maxLen = 500) {
  if (typeof value !== "string") return "";
  const text = value
    .replace(/<[^>]+>/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (!text) return "";
  return text.length > maxLen ? `${text.slice(0, maxLen)}…` : text;
}

export function escapeHtml(text) {
  return String(text ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

/**
 * @param {string|null|undefined} foundryUserId
 * @param {Iterable<{id:string,isGM?:boolean}>} users
 */
export function whisperTargets(foundryUserId, users) {
  const ids = new Set();
  if (foundryUserId) ids.add(foundryUserId);
  for (const user of users || []) {
    if (user?.isGM) ids.add(user.id);
  }
  return [...ids];
}

/**
 * @param {string|null|undefined} requestId
 * @param {string|null|undefined} role
 * @param {{getFlag?: Function}[]} messages
 * @param {string} moduleId
 */
export function chatAlreadyPosted(requestId, role, messages, moduleId) {
  if (!requestId || !role || !messages) return false;
  return messages.some(
    (m) => m.getFlag?.(moduleId, "requestId") === requestId && m.getFlag?.(moduleId, "role") === role,
  );
}

/**
 * Defense-in-depth: ignore SignalR captions that are not for this world's bound campaign.
 * @param {{campaign_id?: string|null}|null|undefined} payload
 * @param {{campaignId?: string|null}|null|undefined} session
 */
export function shouldAcceptCampaignText(payload, session) {
  const bound = String(session?.campaignId || "").trim();
  if (!bound) return false;
  const incoming = String(payload?.campaign_id || "").trim();
  // Missing campaign_id on legacy payloads: allow only when we have a bound session
  // and treat empty as "same channel" (server always joins the session campaign).
  if (!incoming) return true;
  return incoming.toLowerCase() === bound.toLowerCase();
}

/**
 * Foundry `/npc-turn` already posts player + narrator + NPC lines from the HTTP JSON.
 * SignalR still fans those captions out (for Discord/browser), but Foundry must not
 * ChatMessage.create them again or the table sees replies twice (often GM first, then player).
 *
 * @param {{source?: string|null, foundry_user_id?: string|null}|null|undefined} payload
 */
export function shouldMirrorCampaignTextToFoundryChat(payload) {
  const source = String(payload?.source || "").trim().toLowerCase();
  if (source.startsWith("foundry_")) return false;
  // Foundry-originated turns always carry foundry_user_id from the editor.
  if (String(payload?.foundry_user_id || "").trim()) return false;
  return true;
}

/**
 * Fingerprint for near-term duplicate suppression (SignalR vs HTTP race).
 * Role+text only — pair with lookback + author checks, never whole-log or wall-clock windows.
 *
 * @param {string|null|undefined} role
 * @param {string|null|undefined} content
 */
export function chatLineFingerprint(role, content) {
  const r = String(role || "").trim().toLowerCase();
  const text = String(content || "")
    .replace(/<[^>]+>/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();
  if (!r || !text) return "";
  return `${r}::${text}`;
}

/** How many trailing chat messages to scan for a cross-client fingerprint race. */
export const CHAT_FINGERPRINT_LOOKBACK = 20;

/**
 * @param {{author?: {id?: string}|string, user?: {id?: string}|string}|null|undefined} message
 */
export function chatMessageAuthorId(message) {
  const raw = message?.author?.id ?? message?.user?.id ?? message?.author ?? message?.user ?? "";
  return String(raw || "").trim();
}

/**
 * True when another Foundry user recently posted the same fingerprint for the *same*
 * turn race (SignalR vs HTTP). Distinct known requestIds are never collapsed — a
 * Discord/browser line mirrored by the GM must not suppress a later Foundry HTTP turn
 * that happens to reuse the same narrator/NPC wording under a new requestId.
 *
 * @param {string|null|undefined} fingerprint
 * @param {{getFlag?: Function, author?: *, user?: *}[]} messages
 * @param {string} moduleId
 * @param {{ lookback?: number, authorId?: string|null, requestId?: string|null }} [options]
 */
export function chatFingerprintAlreadyPosted(fingerprint, messages, moduleId, options = {}) {
  if (!fingerprint || !messages) return false;
  const lookback = Number.isFinite(options.lookback) ? options.lookback : CHAT_FINGERPRINT_LOOKBACK;
  const authorId = String(options.authorId || "").trim();
  const requestId = String(options.requestId || "").trim();
  const list = Array.isArray(messages) ? messages : [...messages];
  const recent = lookback > 0 ? list.slice(-Math.max(0, lookback)) : list;
  return recent.some((m) => {
    if (m.getFlag?.(moduleId, "fingerprint") !== fingerprint) return false;
    const otherRequestId = String(m.getFlag?.(moduleId, "requestId") || "").trim();
    // Both sides have explicit ids and they differ → different turns; do not skip.
    if (requestId && otherRequestId && requestId !== otherRequestId) return false;
    if (!authorId) return true;
    const other = chatMessageAuthorId(m);
    // Unknown author on the prior line: still treat as a race duplicate when requestIds
    // are compatible (same, or at least one missing).
    if (!other) return true;
    return other !== authorId;
  });
}

/**
 * Exactly one Foundry client may JoinAsFoundry. Prefer Foundry's activeGM so co-GMs
 * do not flap the single foundry presence slot or double-post captions.
 *
 * @param {{id?: string, isGM?: boolean}|null|undefined} localUser
 * @param {{id?: string}|null|undefined} activeGm game.users.activeGM
 */
export function shouldOwnFoundryHub(localUser, activeGm) {
  if (!localUser?.isGM) return false;
  const localId = String(localUser.id || "").trim();
  if (!localId) return false;
  const activeId = String(activeGm?.id || "").trim();
  // No activeGM yet (rare race during ready): allow only if we are a GM and nothing else is designated.
  if (!activeId) return true;
  return localId === activeId;
}

/** Foundry core icon used for Narrator chat lines (not the speaking player's avatar). */
export const NARRATOR_CHAT_PORTRAIT = "icons/svg/book.svg";

/**
 * Resolve which Foundry actor should speak for an NPC catalog id / name.
 * Prefers explicit actor→npc overrides, then name match.
 *
 * @param {string|null|undefined} npcId
 * @param {string|null|undefined} npcName
 * @param {Record<string,string>|null|undefined} actorIdToNpcId
 * @param {Iterable<{id:string,name?:string,img?:string}>} actors
 */
export function findActorForNpc(npcId, npcName, actorIdToNpcId, actors) {
  const wanted = String(npcId || "").trim();
  const map = actorIdToNpcId || {};
  if (wanted) {
    for (const [actorId, mapped] of Object.entries(map)) {
      if (String(mapped || "").trim() === wanted) {
        const hit = [...(actors || [])].find((a) => a?.id === actorId);
        if (hit) return hit;
      }
    }
  }
  if (npcName) {
    return bestNameMatch(npcName, actors || [], "name");
  }
  return null;
}

/**
 * Portrait URL for a chat line. NPC → actor/token img; narrator → system default.
 *
 * @param {"narrator"|"npc"|string} role
 * @param {{img?: string, prototypeToken?: {texture?: {src?: string}}}|null|undefined} actor
 */
export function resolveChatPortraitSrc(role, actor) {
  if (role === "narrator") {
    return NARRATOR_CHAT_PORTRAIT;
  }
  if (role === "npc" && actor) {
    const tokenSrc = actor.prototypeToken?.texture?.src;
    const img = String(actor.img || tokenSrc || "").trim();
    if (img) return img;
  }
  return null;
}

/**
 * Apply a portrait URL onto a rendered Foundry chat message header.
 * @param {ParentNode|JQuery|null|undefined} root
 * @param {string|null|undefined} src
 */
export function applyChatPortraitSrc(root, src) {
  const url = String(src || "").trim();
  if (!root || !url) return false;
  const el = root?.jquery ? root[0] : root?.[0] || root;
  if (!el?.querySelector) return false;

  const img =
    el.querySelector("img.avatar")
    || el.querySelector("a.avatar img")
    || el.querySelector(".message-header img")
    || el.querySelector(".message-sender img")
    || el.querySelector("header.message-header img")
    || el.querySelector(".chat-message img");
  if (img) {
    img.setAttribute("src", url);
    img.removeAttribute("srcset");
    return true;
  }
  const avatar = el.querySelector("a.avatar, .avatar, .message-header .avatar");
  if (avatar) {
    avatar.style.backgroundImage = `url("${url}")`;
    return true;
  }
  return false;
}

/**
 * Safe filename stem for Foundry Data upload from a Narrator npc id.
 * @param {string|null|undefined} npcId
 */
export function portraitUploadFileStem(npcId) {
  const raw = String(npcId || "")
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  return raw || "npc";
}

/**
 * Build actor update payload for sheet portrait + prototype token art.
 * @param {string} path Foundry data path (e.g. npc-narrator/portraits/foo.png)
 */
export function actorPortraitTokenUpdate(path) {
  const src = String(path || "").trim();
  if (!src) return null;
  return {
    img: src,
    "prototypeToken.texture.src": src,
  };
}

/**
 * Extension for Content-Type / filename from a portrait HTTP response.
 * @param {string|null|undefined} contentType
 * @param {string|null|undefined} fallbackExt
 */
export function portraitFileExtension(contentType, fallbackExt = ".png") {
  const ct = String(contentType || "").toLowerCase();
  if (ct.includes("jpeg") || ct.includes("jpg")) return ".jpg";
  if (ct.includes("webp")) return ".webp";
  if (ct.includes("png")) return ".png";
  const fb = String(fallbackExt || ".png");
  return fb.startsWith(".") ? fb : `.${fb}`;
}

/**
 * Relative upload folder under Foundry Data for Narrator stills.
 */
export const NARRATOR_PORTRAIT_UPLOAD_DIR = "npc-narrator/portraits";

/**
 * Cumulative directory paths Foundry must create one level at a time
 * (createDirectory does not create intermediate folders).
 * @param {string|null|undefined} dir
 * @returns {string[]}
 */
export function portraitUploadDirSegments(dir) {
  const parts = String(dir || "")
    .replace(/\\/g, "/")
    .split("/")
    .map((p) => p.trim())
    .filter(Boolean);
  const out = [];
  let acc = "";
  for (const part of parts) {
    acc = acc ? `${acc}/${part}` : part;
    out.push(acc);
  }
  return out;
}

/**
 * True when FilePicker.createDirectory failed because the folder already exists.
 * Keep this narrow so real creation failures are not swallowed.
 * @param {unknown} err
 */
export function isFilePickerDirectoryExistsError(err) {
  const msg = String(err?.message || err || "").toLowerCase();
  if (!msg) return false;
  // Foundry / Node-ish messages seen in the wild.
  if (/\beexist\b/.test(msg)) return true;
  if (/already exists/.test(msg)) return true;
  if (/directory exists/.test(msg)) return true;
  return false;
}

// ---------------------------------------------------------------------------
// Table QOL helpers (status, identity, errors, journals, audio)
// ---------------------------------------------------------------------------

export const SESSION_EXPIRY_WARN_MS = 2 * 60 * 60 * 1000;

/**
 * @param {string|Date|null|undefined} expiresAt
 * @param {number} [nowMs]
 */
export function sessionExpiryState(expiresAt, nowMs = Date.now()) {
  if (!expiresAt) return { known: false, expired: false, warn: false, label: "" };
  const ms = expiresAt instanceof Date ? expiresAt.getTime() : Date.parse(String(expiresAt));
  if (!Number.isFinite(ms)) return { known: false, expired: false, warn: false, label: "" };
  const remaining = ms - nowMs;
  if (remaining <= 0) {
    return { known: true, expired: true, warn: true, remainingMs: remaining, label: "Session expired. Generate a new Foundry pairing code and re-bind." };
  }
  const hours = Math.max(1, Math.round(remaining / 3_600_000));
  const warn = remaining <= SESSION_EXPIRY_WARN_MS;
  return {
    known: true,
    expired: false,
    warn,
    remainingMs: remaining,
    label: warn
      ? `Session expires in about ${hours} hour${hours === 1 ? "" : "s"}. Re-bind soon from GM Console → Prepare → Foundry.`
      : `Session expires in about ${hours} hour${hours === 1 ? "" : "s"}.`,
  };
}

/**
 * Map editor/API failures to the next step a GM or player can take.
 * @param {number|null|undefined} status
 * @param {unknown} data
 * @param {string} [fallback]
 */
export function userFacingFoundryError(status, data, fallback = "NPC Narrator request failed.") {
  const payload = data && typeof data === "object" ? data : {};
  const error = String(payload.error || payload.detail || payload.message || "").trim();
  const detail = String(payload.detail || payload.message || "").trim();
  const combined = `${error} ${detail}`.toLowerCase();

  if (status === 401 || /valid foundry session required/i.test(combined) || /session required/i.test(combined)) {
    return "This Foundry session expired or was unbound. Ask the GM to generate a new pairing code in GM Console → Prepare → Foundry, then /narrator bind.";
  }
  if (/pairing/i.test(combined) && (status === 400 || status === 404 || status === 410)) {
    return "That pairing code is invalid or expired. Generate a new Foundry pairing code in GM Console → Prepare → Foundry.";
  }
  if (error === "npc_not_in_campaign" || /npc_id is not part of/i.test(combined)) {
    return "That token is mapped to an NPC that is not in this campaign. Ask the GM to remap the actor.";
  }
  if (error === "off_scene" || status === 403 && /off scene|waiting for your scene/i.test(combined)) {
    const group = String(payload.group_name || "").trim();
    const message = String(payload.message || "").trim();
    if (message) return message;
    return group
      ? `Waiting for your scene. Your character is off scene (${group}).`
      : "Waiting for your scene. Your character is off scene.";
  }
  if (status === 429 || /rate limit|too many/i.test(combined)) {
    return "NPC Narrator is busy. Wait a moment and try again.";
  }
  if (/voice is not included|voice not/i.test(combined)) {
    return "Voice is not on this plan. Captions still work; upgrade on Account to hear NPC speech.";
  }
  if (/vtt/i.test(combined) && /not included|subscription/i.test(combined)) {
    return "Foundry VTT is not on this plan. Check Account or contact support.";
  }
  if (error) return error;
  if (detail) return detail;
  if (status) return `${fallback} (HTTP ${status})`;
  return fallback;
}

/**
 * Prefer the assigned character. Do not fall through to a random owned actor.
 *
 * @param {{
 *   assignedActor?: {id?: string}|null,
 *   controlledActors?: Array<{id?: string}>,
 *   ownedActors?: Array<{id?: string}>,
 * }} input
 */
export function resolveSpeakingActor(input = {}) {
  if (input.assignedActor?.id) return input.assignedActor;
  const controlled = (input.controlledActors || []).filter((a) => a?.id);
  if (controlled.length === 1) return controlled[0];
  const owned = (input.ownedActors || []).filter((a) => a?.id);
  if (!input.assignedActor && owned.length === 1) return owned[0];
  return null;
}

/**
 * @param {string|null|undefined} playerId
 * @param {Array<{player_id?: string, id?: string, label?: string, name?: string}>} party
 */
export function partyLabelForPlayerId(playerId, party) {
  const wanted = String(playerId || "").trim();
  if (!wanted) return "";
  const hit = (party || []).find((c) => String(c.player_id || c.id || "").trim() === wanted);
  return String(hit?.label || hit?.name || wanted).trim();
}

/**
 * @param {string|null|undefined} npcId
 * @param {Array<{id?: string, name?: string}>} npcs
 * @param {string} [fallback]
 */
export function npcDisplayName(npcId, npcs, fallback = "NPC") {
  const wanted = String(npcId || "").trim();
  if (!wanted) return fallback;
  const hit = (npcs || []).find((n) => String(n.id || "").trim() === wanted);
  return String(hit?.name || fallback || wanted).trim() || fallback;
}

/**
 * Chat/Whisper is for Narrator NPCs, not party actors.
 * Unmapped tokens still qualify when a unique name match exists so the GM can confirm.
 *
 * @param {{
 *   actorId?: string|null,
 *   actorName?: string|null,
 *   npcOverrides?: Record<string,string>,
 *   partyMaps?: Record<string,string>,
 *   userPartyMaps?: Record<string,string>,
 *   npcs?: Array<{id?: string, name?: string}>,
 * }} input
 */
export function isNarratorNpcToken(input = {}) {
  const actorId = String(input.actorId || "").trim();
  if (!actorId) return false;
  const overrides = input.npcOverrides || {};
  if (String(overrides[actorId] || "").trim()) return true;
  const partyMaps = input.partyMaps || {};
  const userPartyMaps = input.userPartyMaps || {};
  if (String(partyMaps[actorId] || userPartyMaps[actorId] || "").trim()) return false;
  return Boolean(bestNameMatch(input.actorName, input.npcs || [], "name"));
}

/**
 * @param {{
 *   bound?: boolean,
 *   campaignId?: string|null,
 *   expiresAt?: string|Date|null,
 *   hubConnected?: boolean,
 *   playerLabel?: string|null,
 *   playerMapped?: boolean,
 *   tokenName?: string|null,
 *   tokenNpcName?: string|null,
 *   tokenIsNpc?: boolean,
 *   locationName?: string|null,
 *   isGM?: boolean,
 *   unmappedParty?: string[],
 *   unmappedNpcs?: string[],
 *   nowMs?: number,
 * }} input
 */
export function buildTableStatusHtml(input = {}) {
  const lines = [];
  if (!input.bound) {
    lines.push("NPC Narrator is not bound.");
    if (input.isGM) lines.push("Generate a pairing code in GM Console → Prepare → Foundry, then /narrator bind.");
    return lines.join("<br>");
  }
  lines.push(`Bound to campaign <code>${escapeHtml(input.campaignId || "")}</code>.`);
  const expiry = sessionExpiryState(input.expiresAt, input.nowMs);
  if (expiry.known) lines.push(escapeHtml(expiry.label));
  lines.push(input.hubConnected ? "Live channel: connected." : "Live channel: not connected on this client.");
  if (input.playerMapped && input.playerLabel) {
    lines.push(`You are playing <strong>${escapeHtml(input.playerLabel)}</strong>.`);
  } else {
    lines.push("Your character is not mapped. Open your sheet → NPC Narrator, or /narrator character.");
  }
  if (input.tokenName) {
    if (input.tokenIsNpc && input.tokenNpcName) {
      lines.push(`Target token <strong>${escapeHtml(input.tokenName)}</strong> talks as <strong>${escapeHtml(input.tokenNpcName)}</strong>.`);
    } else if (input.tokenIsNpc) {
      lines.push(`Target token <strong>${escapeHtml(input.tokenName)}</strong> looks like a Narrator NPC.`);
    } else {
      lines.push(`Target token <strong>${escapeHtml(input.tokenName)}</strong> is not a Narrator NPC.`);
    }
  }
  if (input.locationName) {
    lines.push(`Scene location: <strong>${escapeHtml(input.locationName)}</strong>.`);
  }
  if (input.isGM) {
    const party = input.unmappedParty || [];
    const npcs = input.unmappedNpcs || [];
    if (party.length) lines.push(`Unmapped party actors on this scene: ${party.map(escapeHtml).join(", ")}.`);
    if (npcs.length) lines.push(`Unmapped NPC tokens on this scene: ${npcs.map(escapeHtml).join(", ")}.`);
    if (!party.length && !npcs.length) lines.push("Current scene maps look complete.");
  }
  return lines.join("<br>");
}

export function helpHtml(isGM) {
  const lines = [
    "<strong>NPC Narrator</strong>",
    "/narrator status — bind, character, and token state",
    "/narrator whoami — who you are playing",
    "/narrator character — map your character",
    "/narrator unmap — clear your character map",
    "/narrator chat / whisper — talk to the targeted or hovered NPC",
    "Alt+C / Alt+W — same as chat / whisper",
  ];
  if (isGM) {
    lines.push("/narrator bind — pair this world");
    lines.push("/narrator maps — current scene mapping checklist");
  }
  return lines.join("<br>");
}

/**
 * @param {{recapId?: string, audience?: string, title?: string, journalName?: string}|null|undefined} payload
 */
export function journalNoticeCopy(payload) {
  const recapId = String(payload?.recapId || "").trim();
  const title = String(payload?.title || payload?.journalName || "NPC Narrator journal").trim();
  const handout = recapId.toLowerCase().startsWith("handout:");
  const audience = String(payload?.audience || "").trim().toLowerCase();
  return {
    handout,
    audience,
    title,
    gmNotice: handout
      ? `NPC Narrator handout ready: ${title}`
      : `NPC Narrator recap ready: ${title}`,
    playerNotice: handout
      ? `A handout is ready: ${title}`
      : `A session recap is ready: ${title}`,
    pageName: handout ? "Handout" : "Recap",
  };
}

/**
 * @param {{audio_id?: string}|null|undefined} payload
 * @param {string} editorBaseUrl
 */
export function campaignAudioUrl(payload, editorBaseUrl) {
  const audioId = String(payload?.audio_id || "").trim();
  const base = String(editorBaseUrl || "").replace(/\/+$/, "");
  if (!audioId || !base) return "";
  return `${base}/api/campaign-audio/${encodeURIComponent(audioId)}`;
}

export function shouldPlayFoundryAudio(payload, session, muted) {
  if (muted) return false;
  if (!shouldAcceptCampaignText(payload, session)) return false;
  return Boolean(String(payload?.audio_id || "").trim());
}

// ---------------------------------------------------------------------------
// Session recap / handout → Foundry JournalEntry export (`campaignJournalExport`)
// ---------------------------------------------------------------------------

export const JOURNAL_FLAG_SCOPE = "npc-narrator";
/** Foundry CONST.DOCUMENT_OWNERSHIP_LEVELS.NONE / OBSERVER */
export const JOURNAL_OWNERSHIP_NONE = 0;
export const JOURNAL_OWNERSHIP_OBSERVER = 2;
/** Foundry CONST.JOURNAL_ENTRY_PAGE_FORMATS.HTML */
export const JOURNAL_PAGE_FORMAT_HTML = 1;
export const JOURNAL_AUDIENCES = Object.freeze(["player", "gm"]);
export const JOURNAL_PAGE_NAME = "Recap";
const JOURNAL_MAX_HTML_LENGTH = 500_000;

/**
 * Validate and normalize a `campaignJournalExport` payload. Returns null for bad payloads.
 * Plain text (no tags) is converted to escaped `<p>` paragraphs.
 *
 * @param {unknown} payload
 * @returns {{recapId:string, audience:"player"|"gm", title:string, journalName:string, html:string}|null}
 */
export function normalizeJournalExportPayload(payload) {
  if (!payload || typeof payload !== "object") return null;
  const recapId = typeof payload.recapId === "string" ? payload.recapId.trim() : "";
  if (!recapId) return null;
  const audience = typeof payload.audience === "string" ? payload.audience.trim().toLowerCase() : "";
  if (!JOURNAL_AUDIENCES.includes(audience)) return null;
  if (typeof payload.html !== "string") return null;
  const rawHtml = payload.html.trim();
  if (!rawHtml || rawHtml.length > JOURNAL_MAX_HTML_LENGTH) return null;
  const title = typeof payload.title === "string" ? payload.title.trim() : "";
  const journalNameRaw = typeof payload.journalName === "string" ? payload.journalName.trim() : "";
  const journalName = journalNameRaw || title;
  if (!journalName) return null;

  const looksLikeHtml = /<[a-z][\s\S]*>/i.test(rawHtml);
  const html = looksLikeHtml
    ? rawHtml
    : rawHtml
      .split(/\n{2,}/)
      .map((para) => para.trim())
      .filter(Boolean)
      .map((para) => `<p>${escapeHtml(para).replace(/\n/g, "<br>")}</p>`)
      .join("\n");
  return { recapId, audience, title: title || journalName, journalName, html };
}

function journalFlag(journal, key) {
  if (typeof journal?.getFlag === "function") {
    return journal.getFlag(JOURNAL_FLAG_SCOPE, key);
  }
  return journal?.flags?.[JOURNAL_FLAG_SCOPE]?.[key];
}

/**
 * @param {Iterable<object>|null|undefined} journals JournalEntry documents (or plain objects with flags)
 * @param {string} recapId
 * @param {string} audience
 */
export function findExistingJournal(journals, recapId, audience) {
  const wantedId = String(recapId || "").trim();
  const wantedAudience = String(audience || "").trim().toLowerCase();
  if (!wantedId || !wantedAudience || !journals) return null;
  for (const journal of journals) {
    if (String(journalFlag(journal, "recapId") || "").trim() !== wantedId) continue;
    if (String(journalFlag(journal, "audience") || "").trim().toLowerCase() !== wantedAudience) continue;
    return journal;
  }
  return null;
}

/** @param {"player"|"gm"} audience */
export function journalOwnershipDefault(audience) {
  return audience === "player" ? JOURNAL_OWNERSHIP_OBSERVER : JOURNAL_OWNERSHIP_NONE;
}

function journalPageData(payload) {
  return {
    name: journalNoticeCopy(payload).pageName,
    type: "text",
    text: { format: JOURNAL_PAGE_FORMAT_HTML, content: payload.html },
  };
}

function journalFlags(payload) {
  return {
    [JOURNAL_FLAG_SCOPE]: {
      recapId: payload.recapId,
      audience: payload.audience,
      title: payload.title,
    },
  };
}

/** Data for JournalEntry.create (payload must already be normalized). */
export function buildJournalCreateData(payload) {
  return {
    name: payload.journalName,
    ownership: { default: journalOwnershipDefault(payload.audience) },
    flags: journalFlags(payload),
    pages: [journalPageData(payload)],
  };
}

/**
 * Data for updating an existing export: `entry` goes to JournalEntry.update;
 * `page` goes to the existing text page's update (or createEmbeddedDocuments when none).
 */
export function buildJournalUpdateData(payload) {
  return {
    entry: {
      name: payload.journalName,
      ownership: { default: journalOwnershipDefault(payload.audience) },
      flags: journalFlags(payload),
    },
    page: journalPageData(payload),
  };
}

/** First text page of a journal (the export page), or null. */
export function findJournalExportPage(journal) {
  const pages = journal?.pages?.contents ?? journal?.pages;
  if (!pages) return null;
  for (const page of pages) {
    if (page?.type === "text") return page;
  }
  return null;
}

/**
 * Upsert a recap JournalEntry. Foundry globals are injected so this is testable.
 *
 * @param {unknown} payload raw hub payload
 * @param {{ journals: Iterable<object>, JournalEntryClass: { create: Function }, isActiveGm: boolean }} deps
 * @returns {Promise<{action:"created"|"updated"|"ignored", journal?: object, reason?: string}>}
 */
export async function applyJournalExport(payload, deps) {
  if (!deps?.isActiveGm) return { action: "ignored", reason: "not-active-gm" };
  const normalized = normalizeJournalExportPayload(payload);
  if (!normalized) return { action: "ignored", reason: "invalid-payload" };

  const existing = findExistingJournal(deps.journals, normalized.recapId, normalized.audience);
  if (!existing) {
    const journal = await deps.JournalEntryClass.create(buildJournalCreateData(normalized));
    return { action: "created", journal };
  }

  const update = buildJournalUpdateData(normalized);
  await existing.update(update.entry);
  const page = findJournalExportPage(existing);
  if (page) {
    await page.update(update.page);
  } else {
    await existing.createEmbeddedDocuments("JournalEntryPage", [update.page]);
  }
  return { action: "updated", journal: existing };
}

