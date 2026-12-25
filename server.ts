import express from "express";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { WebSocket, WebSocketServer } from "ws";

type SeatId = "red" | "yellow" | "blue" | "green";
type TokenId = "chinta" | "katte" | "rallu" | "gaju" | "coin";

interface LobbySlot {
  seatId: SeatId;
  name: string;
  token: TokenId;
  playerToken: string;
  isHost: boolean;
  connected: boolean;
  lastSeen: number;
}

interface HttpWaiter {
  res: express.Response;
  timer: ReturnType<typeof setTimeout>;
}

interface Room {
  code: string;
  hostToken: string;
  slots: Partial<Record<SeatId, LobbySlot>>;
  sockets: Map<SeatId, WebSocket>;
  httpQueues: Map<string, unknown[]>;
  httpWaiters: Map<string, HttpWaiter[]>;
  state: Record<string, unknown> | null;
  createdAt: number;
  updatedAt: number;
}

interface ClientContext {
  roomCode: string | null;
  seatId: SeatId | null;
  playerToken: string | null;
  isHost: boolean;
  ws?: WebSocket;
  reply: (msg: unknown) => void;
}

interface WsMeta {
  ctx: ClientContext;
  alive: boolean;
  msgTimestamps: number[];
}

const SEAT_ORDER: SeatId[] = ["red", "yellow", "blue", "green"];
const VALID_TOKENS = new Set<string>(["chinta", "katte", "rallu", "gaju", "coin"]);
const ROOM_CHARS = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
const ROOM_CODE_RE = /^[A-Z0-9]{4,6}$/;
const MAX_ROOMS = 500;
const ROOM_TTL_MS = 4 * 60 * 60 * 1000;
const MAX_QUEUE_LEN = 64;
const MAX_MSGS_PER_SEC = 40;
const HTTP_STALE_MS = 35 * 1000;
const CLOSED_TOMBSTONE_MS = 25 * 1000;

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const PORT = Number(process.env.PORT) || 3000;
const IS_PROD = process.env.NODE_ENV === "production";

const rooms = new Map<string, Room>();
const closedRooms = new Map<string, number>();
const wsMetas = new WeakMap<WebSocket, WsMeta>();
const httpRateMap = new Map<string, number[]>();

function sanitizeName(raw: unknown, fallback: string): string {
  const cleaned = String(raw ?? "")
    .replace(/[\u0000-\u001f\u007f]/g, "")
    .trim()
    .slice(0, 16);
  return cleaned || fallback;
}

function sanitizeToken(raw: unknown): TokenId {
  return typeof raw === "string" && VALID_TOKENS.has(raw) ? (raw as TokenId) : "chinta";
}

function sanitizePlayerToken(raw: unknown): string {
  return String(raw ?? "")
    .replace(/[^a-zA-Z0-9_-]/g, "")
    .slice(0, 48);
}

function sanitizeRoomCode(raw: unknown): string {
  return String(raw ?? "")
    .replace(/[^A-Za-z0-9]/g, "")
    .toUpperCase()
    .slice(0, 6);
}

function generateRoomCode(): string {
  for (let attempt = 0; attempt < 40; attempt++) {
    let out = "";
    for (let i = 0; i < 6; i++) {
      out += ROOM_CHARS[Math.floor(Math.random() * ROOM_CHARS.length)];
    }
    if (!rooms.has(out) && !closedRooms.has(out)) return out;
  }
  return Date.now().toString(36).toUpperCase().slice(-6);
}

function publicSlots(room: Room): Partial<Record<SeatId, LobbySlot>> {
  const copy: Partial<Record<SeatId, LobbySlot>> = {};
  for (const sid of SEAT_ORDER) {
    const slot = room.slots[sid];
    if (slot) {
      copy[sid] = {
        seatId: slot.seatId,
        name: slot.name,
        token: slot.token,
        playerToken: "",
        isHost: slot.isHost,
        connected: slot.connected,
        lastSeen: slot.lastSeen,
      };
    }
  }
  return copy;
}

function sendWsJson(ws: WebSocket | undefined, payload: unknown): void {
  if (!ws || ws.readyState !== WebSocket.OPEN) return;
  try {
    ws.send(JSON.stringify(payload));
  } catch {
    // Ignore errors on closing sockets
  }
}

function flushHttpWaiters(room: Room, playerToken: string): void {
  const waiters = room.httpWaiters.get(playerToken);
  if (!waiters || waiters.length === 0) return;
  const queue = room.httpQueues.get(playerToken);
  if (!queue || queue.length === 0) return;
  const messages = queue.splice(0, queue.length);
  room.httpWaiters.delete(playerToken);
  const body = JSON.stringify({ ok: true, messages });
  for (const w of waiters) {
    clearTimeout(w.timer);
    if (!w.res.writableEnded) {
      try {
        w.res.setHeader("Content-Type", "application/json");
        w.res.end(body);
      } catch {}
    }
  }
}

function deliverToSeat(room: Room, seatId: SeatId, payload: unknown): void {
  const sock = room.sockets.get(seatId);
  if (sock && sock.readyState === WebSocket.OPEN) {
    sendWsJson(sock, payload);
    return;
  }
  const slot = room.slots[seatId];
  if (!slot || !slot.playerToken) return;
  let queue = room.httpQueues.get(slot.playerToken);
  if (!queue) {
    queue = [];
    room.httpQueues.set(slot.playerToken, queue);
  }
  queue.push(payload);
  if (queue.length > MAX_QUEUE_LEN) {
    queue.splice(0, queue.length - MAX_QUEUE_LEN);
  }
  flushHttpWaiters(room, slot.playerToken);
}

function broadcastRoom(room: Room, payload: unknown, exceptSeat?: SeatId | null): void {
  for (const sid of SEAT_ORDER) {
    if (exceptSeat && sid === exceptSeat) continue;
    if (room.slots[sid]) {
      deliverToSeat(room, sid, payload);
    }
  }
}

function broadcastLobby(room: Room): void {
  broadcastRoom(room, {
    type: "LOBBY_SYNC",
    roomCode: room.code,
    slots: publicSlots(room),
  });
}

function resolveAllWaitersWith(room: Room, payload: unknown, exceptToken?: string): void {
  for (const [pToken, waiters] of room.httpWaiters.entries()) {
    if (exceptToken && pToken === exceptToken) continue;
    const body = JSON.stringify({ ok: true, messages: [payload] });
    for (const w of waiters) {
      clearTimeout(w.timer);
      if (!w.res.writableEnded) {
        try {
          w.res.setHeader("Content-Type", "application/json");
          w.res.end(body);
        } catch {}
      }
    }
  }
  room.httpWaiters.clear();
}

function isValidStateObject(candidate: unknown): candidate is Record<string, unknown> {
  if (!candidate || typeof candidate !== "object") return false;
  const s = candidate as Record<string, unknown>;
  return (
    (s.size === 5 || s.size === 7) &&
    Array.isArray(s.activeOrder) &&
    s.activeOrder.length >= 2 &&
    Boolean(s.players) &&
    typeof s.turnIndex === "number" &&
    Array.isArray(s.logs)
  );
}

function detachMember(
  roomCode: string | null,
  seatId: SeatId | null,
  wasHost: boolean,
  explicitLeave: boolean,
  ws?: WebSocket,
  actorToken?: string | null
): void {
  if (!roomCode || !seatId) return;
  const room = rooms.get(roomCode);
  if (!room) return;

  if (ws && room.sockets.get(seatId) !== ws) return;
  if (ws) room.sockets.delete(seatId);

  room.updatedAt = Date.now();

  if (wasHost && explicitLeave) {
    // Notify both WebSocket and HTTP waiting guests immediately
    for (const sid of SEAT_ORDER) {
      if (sid === "red") continue;
      const sock = room.sockets.get(sid);
      if (sock && sock.readyState === WebSocket.OPEN) {
        sendWsJson(sock, { type: "HOST_CLOSED" });
        const meta = wsMetas.get(sock);
        if (meta) {
          meta.ctx.roomCode = null;
          meta.ctx.seatId = null;
          meta.ctx.isHost = false;
        }
      }
    }
    resolveAllWaitersWith(room, { type: "HOST_CLOSED" }, actorToken || undefined);
    closedRooms.set(room.code, Date.now());
    rooms.delete(room.code);
    return;
  }

  const slot = room.slots[seatId];
  if (slot) {
    if (explicitLeave && slot.playerToken) {
      room.httpQueues.delete(slot.playerToken);
    }
    slot.connected = false;
    slot.lastSeen = Date.now();
    broadcastLobby(room);
    broadcastRoom(room, {
      type: explicitLeave ? "PEER_LEFT" : "PEER_DISCONNECTED",
      seatId,
      name: slot.name,
    });
  }
}

function pruneRooms(): void {
  const now = Date.now();
  for (const [code, ts] of closedRooms.entries()) {
    if (now - ts > CLOSED_TOMBSTONE_MS) closedRooms.delete(code);
  }
  for (const [code, room] of rooms.entries()) {
    const anyConnected = SEAT_ORDER.some((sid) => Boolean(room.slots[sid]?.connected));
    if (!anyConnected && room.sockets.size === 0 && now - room.updatedAt > ROOM_TTL_MS) {
      rooms.delete(code);
    }
  }
  for (const [key, list] of httpRateMap.entries()) {
    if (list.length === 0 || now - list[list.length - 1] > 5000) {
      httpRateMap.delete(key);
    }
  }
  if (rooms.size >= MAX_ROOMS) {
    const oldest = [...rooms.values()]
      .filter((r) => r.sockets.size === 0)
      .sort((a, b) => a.updatedAt - b.updatedAt);
    for (let i = 0; i < Math.min(50, oldest.length); i++) {
      rooms.delete(oldest[i].code);
    }
  }
}

function sweepStaleHttpClients(): void {
  const now = Date.now();
  for (const room of rooms.values()) {
    let changed = false;
    for (const sid of SEAT_ORDER) {
      const slot = room.slots[sid];
      if (!slot || !slot.connected) continue;
      if (room.sockets.has(sid)) continue;
      const waiting = room.httpWaiters.get(slot.playerToken);
      if (waiting && waiting.length > 0) {
        slot.lastSeen = now;
        continue;
      }
      if (now - slot.lastSeen > HTTP_STALE_MS) {
        slot.connected = false;
        changed = true;
        broadcastRoom(
          room,
          { type: "PEER_DISCONNECTED", seatId: sid, name: slot.name },
          sid
        );
      }
    }
    if (changed) {
      broadcastLobby(room);
    }
  }
}

function findSeatByToken(room: Room, playerToken: string): SeatId | null {
  for (const sid of SEAT_ORDER) {
    const slot = room.slots[sid];
    if (slot && slot.playerToken === playerToken) return sid;
  }
  return null;
}

function handleMessage(ctx: ClientContext, msg: Record<string, any>): void {
  if (!msg || typeof msg !== "object") return;
  const now = Date.now();
  const type = String(msg.type || "");

  if (type === "PING") {
    const rc = ctx.roomCode || sanitizeRoomCode(msg.roomCode);
    const pt = ctx.playerToken || sanitizePlayerToken(msg.playerToken);
    if (rc && pt) {
      const room = rooms.get(rc);
      const seat = room ? findSeatByToken(room, pt) : null;
      if (room && seat && room.slots[seat]) {
        const slot = room.slots[seat]!;
        slot.lastSeen = now;
        if (!slot.connected) {
          slot.connected = true;
          broadcastLobby(room);
        }
      }
    }
    ctx.reply({ type: "PONG", ts: msg.ts });
    return;
  }

  if (type === "CREATE_ROOM") {
    const pToken = sanitizePlayerToken(msg.playerToken);
    if (!pToken) {
      ctx.reply({ type: "ERR", code: "INVALID_TOKEN", message: "Invalid player session." });
      return;
    }

    if (ctx.ws && ctx.roomCode) {
      detachMember(ctx.roomCode, ctx.seatId, ctx.isHost, false, ctx.ws, ctx.playerToken);
      ctx.roomCode = null;
      ctx.seatId = null;
      ctx.isHost = false;
    }

    pruneRooms();

    const requestedCode = sanitizeRoomCode(msg.roomCode);
    const isResume = Boolean(msg.isResume);
    const name = sanitizeName(msg.name, "Host");
    const token = sanitizeToken(msg.token);

    let room: Room | undefined;
    if (isResume && ROOM_CODE_RE.test(requestedCode)) {
      const existing = rooms.get(requestedCode);
      if (existing && existing.hostToken === pToken) {
        room = existing;
      }
    }

    if (room) {
      if (ctx.ws) {
        const oldHostSock = room.sockets.get("red");
        room.sockets.set("red", ctx.ws);
        if (oldHostSock && oldHostSock !== ctx.ws) {
          const oldMeta = wsMetas.get(oldHostSock);
          if (oldMeta) oldMeta.ctx.roomCode = null;
          try {
            oldHostSock.close();
          } catch {}
        }
      }
      if (room.slots.red) {
        room.slots.red.name = name;
        room.slots.red.token = token;
        room.slots.red.connected = true;
        room.slots.red.lastSeen = now;
      } else {
        room.slots.red = {
          seatId: "red",
          name,
          token,
          playerToken: pToken,
          isHost: true,
          connected: true,
          lastSeen: now,
        };
      }
      room.updatedAt = now;
    } else {
      const code =
        isResume && ROOM_CODE_RE.test(requestedCode) && !rooms.has(requestedCode)
          ? requestedCode
          : generateRoomCode();
      closedRooms.delete(code);
      const restoredState = isResume && isValidStateObject(msg.state) ? msg.state : null;
      const restoredSlots: Partial<Record<SeatId, LobbySlot>> = {
        red: {
          seatId: "red",
          name,
          token,
          playerToken: pToken,
          isHost: true,
          connected: true,
          lastSeen: now,
        },
      };
      room = {
        code,
        hostToken: pToken,
        slots: restoredSlots,
        sockets: ctx.ws ? new Map<SeatId, WebSocket>([["red", ctx.ws]]) : new Map<SeatId, WebSocket>(),
        httpQueues: new Map<string, unknown[]>(),
        httpWaiters: new Map<string, HttpWaiter[]>(),
        state: restoredState,
        createdAt: now,
        updatedAt: now,
      };
      rooms.set(code, room);
    }

    ctx.roomCode = room.code;
    ctx.seatId = "red";
    ctx.playerToken = pToken;
    ctx.isHost = true;

    ctx.reply({
      type: "ROOM_CREATED",
      roomCode: room.code,
      seatId: "red",
      slots: publicSlots(room),
      state: room.state,
    });
    broadcastLobby(room);
    return;
  }

  if (type === "JOIN_ROOM") {
    const code = sanitizeRoomCode(msg.roomCode);
    if (!ROOM_CODE_RE.test(code)) {
      ctx.reply({ type: "ERR", code: "INVALID_CODE", message: "Invalid room code." });
      return;
    }

    const room = rooms.get(code);
    if (!room) {
      ctx.reply({
        type: "ERR",
        code: "ROOM_NOT_FOUND",
        message: `Room ${code} not found.`,
      });
      return;
    }

    const pToken = sanitizePlayerToken(msg.playerToken);
    if (!pToken) {
      ctx.reply({ type: "ERR", code: "INVALID_TOKEN", message: "Invalid player session." });
      return;
    }

    if (ctx.ws && ctx.roomCode && ctx.roomCode !== code) {
      detachMember(ctx.roomCode, ctx.seatId, ctx.isHost, false, ctx.ws, ctx.playerToken);
      ctx.roomCode = null;
      ctx.seatId = null;
      ctx.isHost = false;
    }

    const name = sanitizeName(msg.name, "Player");
    const token = sanitizeToken(msg.token);

    // Check if reconnecting to an existing non-host slot
    const existingSlot = SEAT_ORDER.map((sid) => room.slots[sid]).find(
      (s): s is LobbySlot => Boolean(s && !s.isHost && s.playerToken && s.playerToken === pToken)
    );

    if (existingSlot) {
      if (ctx.ws) {
        const oldSock = room.sockets.get(existingSlot.seatId);
        room.sockets.set(existingSlot.seatId, ctx.ws);
        if (oldSock && oldSock !== ctx.ws) {
          const oldMeta = wsMetas.get(oldSock);
          if (oldMeta) oldMeta.ctx.roomCode = null;
          try {
            oldSock.close();
          } catch {}
        }
      }
      existingSlot.connected = true;
      existingSlot.lastSeen = now;
      existingSlot.name = name;
      existingSlot.token = token;
      room.updatedAt = now;

      ctx.roomCode = room.code;
      ctx.seatId = existingSlot.seatId;
      ctx.playerToken = pToken;
      ctx.isHost = false;

      ctx.reply({
        type: "WELCOME",
        roomCode: room.code,
        seatId: existingSlot.seatId,
        slots: publicSlots(room),
        state: room.state,
        rejoined: true,
      });
      broadcastLobby(room);
      broadcastRoom(room, {
        type: "PEER_REJOINED",
        seatId: existingSlot.seatId,
        name: existingSlot.name,
      }, existingSlot.seatId);
      return;
    }

    if (room.state) {
      ctx.reply({
        type: "ERR",
        code: "MATCH_STARTED",
        message: "Match already started.",
      });
      return;
    }

    const freeSeat = SEAT_ORDER.find((sid) => !room.slots[sid]);
    if (!freeSeat) {
      ctx.reply({
        type: "ERR",
        code: "ROOM_FULL",
        message: "Room is full (4/4).",
      });
      return;
    }

    const newSlot: LobbySlot = {
      seatId: freeSeat,
      name,
      token,
      playerToken: pToken,
      isHost: false,
      connected: true,
      lastSeen: now,
    };
    room.slots[freeSeat] = newSlot;
    if (ctx.ws) room.sockets.set(freeSeat, ctx.ws);
    room.updatedAt = now;

    ctx.roomCode = room.code;
    ctx.seatId = freeSeat;
    ctx.playerToken = pToken;
    ctx.isHost = false;

    ctx.reply({
      type: "WELCOME",
      roomCode: room.code,
      seatId: freeSeat,
      slots: publicSlots(room),
      state: room.state,
      rejoined: false,
    });
    broadcastLobby(room);
    broadcastRoom(room, {
      type: "PEER_JOINED",
      seatId: freeSeat,
      name: newSlot.name,
    }, freeSeat);
    return;
  }

  if (type === "LEAVE_ROOM") {
    detachMember(ctx.roomCode, ctx.seatId, ctx.isHost, true, ctx.ws, ctx.playerToken);
    ctx.roomCode = null;
    ctx.seatId = null;
    ctx.isHost = false;
    return;
  }

  if (type === "REQ_SYNC") {
    if (!ctx.roomCode) return;
    const room = rooms.get(ctx.roomCode);
    if (!room) return;
    ctx.reply({
      type: "LOBBY_SYNC",
      roomCode: room.code,
      slots: publicSlots(room),
    });
    if (room.state) {
      ctx.reply({ type: "STATE_SYNC", state: room.state });
    }
    return;
  }

  if (type === "HOST_STATE_SYNC") {
    if (!ctx.roomCode || !ctx.isHost) return;
    const room = rooms.get(ctx.roomCode);
    if (!room || !isValidStateObject(msg.state)) return;
    room.state = msg.state;
    room.updatedAt = now;
    broadcastRoom(
      room,
      {
        type: msg.isStart ? "START_MATCH" : "STATE_SYNC",
        state: room.state,
      },
      "red"
    );
    return;
  }

  if (type === "HOST_EVENT") {
    if (!ctx.roomCode || !ctx.isHost) return;
    const room = rooms.get(ctx.roomCode);
    if (!room || !msg.event || typeof msg.event !== "object") return;
    const ev = msg.event as Record<string, unknown>;
    if (ev.type !== "NET_THROW" && ev.type !== "NET_RELEASE" && ev.type !== "NET_MOVE") {
      return;
    }
    if (isValidStateObject(ev.nextState)) {
      room.state = ev.nextState;
    }
    room.updatedAt = now;
    broadcastRoom(room, ev, "red");
    return;
  }

  if (type === "GUEST_ACTION") {
    if (!ctx.roomCode || ctx.isHost || !ctx.seatId) return;
    const room = rooms.get(ctx.roomCode);
    if (!room) return;
    const action = msg.action;
    if (!action || typeof action !== "object") return;
    if (action.type !== "REQ_THROW" && action.type !== "REQ_RELEASE" && action.type !== "REQ_MOVE") {
      return;
    }
    deliverToSeat(room, "red", {
      type: "GUEST_ACTION",
      senderSeat: ctx.seatId,
      action: {
        type: action.type,
        coinId: typeof action.coinId === "string" ? action.coinId.slice(0, 32) : undefined,
      },
    });
  }
}

async function startServer(): Promise<void> {
  const app = express();
  app.disable("x-powered-by");
  app.use(express.json({ limit: "256kb" }));

  app.get("/api/health", (_req, res) => {
    res.setHeader("Cache-Control", "no-store");
    res.json({ ok: true, rooms: rooms.size });
  });

  // Primary HTTP REST endpoint (works reliably through every reverse proxy & iframe)
  app.post("/api/net/msg", (req, res) => {
    res.setHeader("Cache-Control", "no-store, no-cache, must-revalidate");
    const body = req.body;
    if (!body || typeof body !== "object") {
      res.status(400).json({ ok: false, message: "Invalid JSON payload." });
      return;
    }

    const pToken = sanitizePlayerToken(body.playerToken);
    const rateKey = pToken || String(req.ip || "anon");
    const now = Date.now();
    const hits = (httpRateMap.get(rateKey) || []).filter((t) => now - t < 1000);
    if (hits.length >= MAX_MSGS_PER_SEC) {
      res.status(429).json({ ok: false, message: "Too many requests." });
      return;
    }
    hits.push(now);
    httpRateMap.set(rateKey, hits);

    const rc = sanitizeRoomCode(body.roomCode);
    const room = rc ? rooms.get(rc) : undefined;
    const seatId = room && pToken ? findSeatByToken(room, pToken) : null;
    if (room && seatId && room.slots[seatId]) {
      room.slots[seatId]!.lastSeen = now;
    }

    const replies: unknown[] = [];
    const ctx: ClientContext = {
      roomCode: room ? room.code : null,
      seatId,
      playerToken: pToken || null,
      isHost: Boolean(room && seatId === "red" && room.hostToken === pToken),
      reply: (m: unknown) => {
        replies.push(m);
      },
    };

    handleMessage(ctx, body);
    res.json({ ok: true, replies, serverTime: now });
  });

  // Instant HTTP long-polling endpoint for real-time updates
  app.get("/api/net/poll", (req, res) => {
    res.setHeader("Cache-Control", "no-store, no-cache, must-revalidate");
    res.setHeader("X-Accel-Buffering", "no");

    const code = sanitizeRoomCode(req.query.roomCode);
    const pToken = sanitizePlayerToken(req.query.playerToken);
    if (!ROOM_CODE_RE.test(code) || !pToken) {
      res.status(400).json({ ok: false, code: "INVALID_CODE", messages: [] });
      return;
    }

    const room = rooms.get(code);
    if (!room) {
      if (closedRooms.has(code)) {
        res.json({ ok: true, messages: [{ type: "HOST_CLOSED" }] });
        return;
      }
      res.json({ ok: false, code: "ROOM_NOT_FOUND", messages: [] });
      return;
    }

    const seatId = findSeatByToken(room, pToken);
    if (!seatId || !room.slots[seatId]) {
      res.json({ ok: false, code: "NOT_IN_ROOM", messages: [] });
      return;
    }

    const slot = room.slots[seatId]!;
    slot.lastSeen = Date.now();
    if (!slot.connected) {
      slot.connected = true;
      broadcastLobby(room);
    }

    const queue = room.httpQueues.get(pToken);
    if (queue && queue.length > 0) {
      const messages = queue.splice(0, queue.length);
      res.json({ ok: true, messages });
      return;
    }

    const timer = setTimeout(() => {
      const list = room.httpWaiters.get(pToken);
      if (list) {
        const next = list.filter((w) => w.res !== res);
        if (next.length > 0) room.httpWaiters.set(pToken, next);
        else room.httpWaiters.delete(pToken);
      }
      if (!res.writableEnded) {
        res.json({ ok: true, messages: [] });
      }
    }, 8000);

    const waiter: HttpWaiter = { res, timer };
    const existing = room.httpWaiters.get(pToken) || [];
    existing.push(waiter);
    room.httpWaiters.set(pToken, existing);

    req.on("close", () => {
      clearTimeout(timer);
      const list = room.httpWaiters.get(pToken);
      if (list) {
        const next = list.filter((w) => w.res !== res);
        if (next.length > 0) room.httpWaiters.set(pToken, next);
        else room.httpWaiters.delete(pToken);
      }
    });
  });

  const server = http.createServer(app);
  const wss = new WebSocketServer({
    server,
    path: "/ws",
    maxPayload: 256 * 1024,
  });

  wss.on("connection", (ws: WebSocket) => {
    const ctx: ClientContext = {
      roomCode: null,
      seatId: null,
      playerToken: null,
      isHost: false,
      ws,
      reply: (m: unknown) => sendWsJson(ws, m),
    };
    wsMetas.set(ws, {
      ctx,
      alive: true,
      msgTimestamps: [],
    });

    ws.on("pong", () => {
      const m = wsMetas.get(ws);
      if (m) m.alive = true;
    });

    ws.on("message", (data) => {
      const m = wsMetas.get(ws);
      if (!m) return;
      const now = Date.now();
      m.alive = true;
      m.msgTimestamps = m.msgTimestamps.filter((t) => now - t < 1000);
      if (m.msgTimestamps.length >= MAX_MSGS_PER_SEC) return;
      m.msgTimestamps.push(now);

      let parsed: Record<string, any>;
      try {
        const obj = JSON.parse(typeof data === "string" ? data : data.toString("utf8"));
        if (!obj || typeof obj !== "object") return;
        parsed = obj;
      } catch {
        return;
      }
      handleMessage(m.ctx, parsed);
    });

    ws.on("close", () => {
      const m = wsMetas.get(ws);
      if (!m) return;
      detachMember(m.ctx.roomCode, m.ctx.seatId, m.ctx.isHost, false, ws, m.ctx.playerToken);
    });

    ws.on("error", () => {
      const m = wsMetas.get(ws);
      if (!m) return;
      detachMember(m.ctx.roomCode, m.ctx.seatId, m.ctx.isHost, false, ws, m.ctx.playerToken);
    });
  });

  const heartbeatInterval = setInterval(() => {
    wss.clients.forEach((ws) => {
      const m = wsMetas.get(ws);
      if (!m) return;
      if (!m.alive) {
        try {
          ws.terminate();
        } catch {}
        return;
      }
      m.alive = false;
      try {
        ws.ping();
      } catch {}
    });
  }, 25000);

  const staleHttpInterval = setInterval(sweepStaleHttpClients, 15000);
  const cleanupInterval = setInterval(pruneRooms, 10 * 60 * 1000);

  wss.on("close", () => {
    clearInterval(heartbeatInterval);
    clearInterval(staleHttpInterval);
    clearInterval(cleanupInterval);
  });

  if (IS_PROD) {
    const distDir = path.join(__dirname, "dist");
    app.use(express.static(distDir));
    app.get("*", (_req, res) => {
      const indexFile = path.join(distDir, "index.html");
      if (fs.existsSync(indexFile)) {
        res.sendFile(indexFile);
      } else {
        res.status(404).send("Build not found.");
      }
    });
  } else {
    const { createServer: createViteServer } = await import("vite");
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: "spa",
    });
    app.use(vite.middlewares);
  }

  server.listen(PORT, "0.0.0.0", () => {
    console.log(`Ashta Chamma server listening on http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error("Failed to start server:", err);
  process.exit(1);
});
