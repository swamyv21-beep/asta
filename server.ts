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

interface Room {
  code: string;
  hostToken: string;
  slots: Partial<Record<SeatId, LobbySlot>>;
  sockets: Map<SeatId, WebSocket>;
  state: Record<string, unknown> | null;
  createdAt: number;
  updatedAt: number;
}

interface ClientMeta {
  roomCode: string | null;
  seatId: SeatId | null;
  playerToken: string | null;
  isHost: boolean;
  alive: boolean;
  msgTimestamps: number[];
}

const SEAT_ORDER: SeatId[] = ["red", "yellow", "blue", "green"];
const VALID_TOKENS = new Set<string>(["chinta", "katte", "rallu", "gaju", "coin"]);
const ROOM_CHARS = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
const ROOM_CODE_RE = /^[A-Z0-9]{4,6}$/;
const MAX_ROOMS = 500;
const ROOM_TTL_MS = 4 * 60 * 60 * 1000;
const MAX_MSGS_PER_SEC = 40;

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const PORT = Number(process.env.PORT) || 3000;
const IS_PROD = process.env.NODE_ENV === "production";

const rooms = new Map<string, Room>();
const clientMeta = new WeakMap<WebSocket, ClientMeta>();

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
  const s = String(raw ?? "")
    .replace(/[^a-zA-Z0-9_-]/g, "")
    .slice(0, 48);
  return s;
}

function generateRoomCode(): string {
  for (let attempt = 0; attempt < 40; attempt++) {
    let out = "";
    for (let i = 0; i < 6; i++) {
      out += ROOM_CHARS[Math.floor(Math.random() * ROOM_CHARS.length)];
    }
    if (!rooms.has(out)) return out;
  }
  return Date.now().toString(36).toUpperCase().slice(-6);
}

function publicSlots(room: Room): Partial<Record<SeatId, Omit<LobbySlot, "playerToken"> & { playerToken: string }>> {
  const copy: Partial<Record<SeatId, LobbySlot>> = {};
  for (const sid of SEAT_ORDER) {
    const slot = room.slots[sid];
    if (slot) {
      // Mask other players' tokens so guests can never impersonate another player's reconnect token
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

function sendJson(ws: WebSocket | undefined, payload: unknown): void {
  if (!ws || ws.readyState !== WebSocket.OPEN) return;
  try {
    ws.send(JSON.stringify(payload));
  } catch {
    // Ignore write errors on closing sockets
  }
}

function broadcastRoom(room: Room, payload: unknown, exceptSocket?: WebSocket): void {
  const raw = JSON.stringify(payload);
  room.sockets.forEach((sock) => {
    if (sock !== exceptSocket && sock.readyState === WebSocket.OPEN) {
      try {
        sock.send(raw);
      } catch {
        // Ignore write errors on closing sockets
      }
    }
  });
}

function broadcastLobby(room: Room): void {
  broadcastRoom(room, {
    type: "LOBBY_SYNC",
    roomCode: room.code,
    slots: publicSlots(room),
  });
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

function detachSocketFromRoom(ws: WebSocket, explicitLeave: boolean): void {
  const meta = clientMeta.get(ws);
  if (!meta || !meta.roomCode) return;

  const room = rooms.get(meta.roomCode);
  const seatId = meta.seatId;
  const wasHost = meta.isHost;

  meta.roomCode = null;
  meta.seatId = null;
  meta.isHost = false;

  if (!room || !seatId) return;
  if (room.sockets.get(seatId) !== ws) return;

  room.sockets.delete(seatId);
  room.updatedAt = Date.now();

  if (wasHost && explicitLeave) {
    broadcastRoom(room, { type: "HOST_CLOSED" }, ws);
    room.sockets.forEach((sock) => {
      const m = clientMeta.get(sock);
      if (m) {
        m.roomCode = null;
        m.seatId = null;
        m.isHost = false;
      }
    });
    rooms.delete(room.code);
    return;
  }

  const slot = room.slots[seatId];
  if (slot) {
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
  for (const [code, room] of rooms.entries()) {
    if (room.sockets.size === 0 && now - room.updatedAt > ROOM_TTL_MS) {
      rooms.delete(code);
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

function handleMessage(ws: WebSocket, rawData: string): void {
  const meta = clientMeta.get(ws);
  if (!meta) return;

  const now = Date.now();
  meta.alive = true;
  meta.msgTimestamps = meta.msgTimestamps.filter((t) => now - t < 1000);
  if (meta.msgTimestamps.length >= MAX_MSGS_PER_SEC) return;
  meta.msgTimestamps.push(now);

  let msg: Record<string, any>;
  try {
    const parsed = JSON.parse(rawData);
    if (!parsed || typeof parsed !== "object") return;
    msg = parsed;
  } catch {
    return;
  }

  const type = String(msg.type || "");

  if (type === "PING") {
    if (meta.roomCode && meta.seatId) {
      const room = rooms.get(meta.roomCode);
      const slot = room?.slots[meta.seatId];
      if (room && slot) {
        slot.lastSeen = now;
        if (!slot.connected) {
          slot.connected = true;
          broadcastLobby(room);
        }
      }
    }
    sendJson(ws, { type: "PONG", ts: msg.ts });
    return;
  }

  if (type === "CREATE_ROOM") {
    const pToken = sanitizePlayerToken(msg.playerToken);
    if (!pToken) {
      sendJson(ws, { type: "ERR", code: "INVALID_TOKEN", message: "Invalid player session." });
      return;
    }

    // Leave any previous room this socket was attached to
    if (meta.roomCode) {
      detachSocketFromRoom(ws, false);
    }

    pruneRooms();

    const requestedCode = String(msg.roomCode || "")
      .trim()
      .toUpperCase();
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
      const oldHostSock = room.sockets.get("red");
      room.sockets.set("red", ws);
      if (oldHostSock && oldHostSock !== ws) {
        const oldMeta = clientMeta.get(oldHostSock);
        if (oldMeta) oldMeta.roomCode = null;
        try {
          oldHostSock.close();
        } catch {}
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
      const restoredState = isResume && isValidStateObject(msg.state) ? msg.state : null;
      const restoredSlots: Partial<Record<SeatId, LobbySlot>> = {};
      if (isResume && msg.lobbySlots && typeof msg.lobbySlots === "object") {
        for (const sid of SEAT_ORDER) {
          const s = msg.lobbySlots[sid];
          if (s && typeof s === "object" && s.seatId === sid && !s.isHost) {
            restoredSlots[sid] = {
              seatId: sid,
              name: sanitizeName(s.name, sid),
              token: sanitizeToken(s.token),
              playerToken: sanitizePlayerToken(s.playerToken),
              isHost: false,
              connected: false,
              lastSeen: Number(s.lastSeen) || now,
            };
          }
        }
      }
      restoredSlots.red = {
        seatId: "red",
        name,
        token,
        playerToken: pToken,
        isHost: true,
        connected: true,
        lastSeen: now,
      };
      room = {
        code,
        hostToken: pToken,
        slots: restoredSlots,
        sockets: new Map<SeatId, WebSocket>([["red", ws]]),
        state: restoredState,
        createdAt: now,
        updatedAt: now,
      };
      rooms.set(code, room);
    }

    meta.roomCode = room.code;
    meta.seatId = "red";
    meta.playerToken = pToken;
    meta.isHost = true;

    sendJson(ws, {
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
    const code = String(msg.roomCode || "")
      .replace(/[^A-Za-z0-9]/g, "")
      .toUpperCase();
    if (!ROOM_CODE_RE.test(code)) {
      sendJson(ws, { type: "ERR", code: "INVALID_CODE", message: "Invalid room code." });
      return;
    }

    const room = rooms.get(code);
    if (!room) {
      sendJson(ws, {
        type: "ERR",
        code: "ROOM_NOT_FOUND",
        message: `Room ${code} not found.`,
      });
      return;
    }

    const pToken = sanitizePlayerToken(msg.playerToken);
    if (!pToken) {
      sendJson(ws, { type: "ERR", code: "INVALID_TOKEN", message: "Invalid player session." });
      return;
    }

    if (meta.roomCode && meta.roomCode !== code) {
      detachSocketFromRoom(ws, false);
    }

    const name = sanitizeName(msg.name, "Player");
    const token = sanitizeToken(msg.token);

    // Check if reconnecting to an existing non-host slot
    const existingSlot = SEAT_ORDER.map((sid) => room.slots[sid]).find(
      (s): s is LobbySlot => Boolean(s && !s.isHost && s.playerToken && s.playerToken === pToken)
    );

    if (existingSlot) {
      const oldSock = room.sockets.get(existingSlot.seatId);
      room.sockets.set(existingSlot.seatId, ws);
      if (oldSock && oldSock !== ws) {
        const oldMeta = clientMeta.get(oldSock);
        if (oldMeta) oldMeta.roomCode = null;
        try {
          oldSock.close();
        } catch {}
      }
      existingSlot.connected = true;
      existingSlot.lastSeen = now;
      existingSlot.name = name;
      existingSlot.token = token;
      room.updatedAt = now;

      meta.roomCode = room.code;
      meta.seatId = existingSlot.seatId;
      meta.playerToken = pToken;
      meta.isHost = false;

      sendJson(ws, {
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
      });
      return;
    }

    if (room.state) {
      sendJson(ws, {
        type: "ERR",
        code: "MATCH_STARTED",
        message: "Match already started.",
      });
      return;
    }

    const freeSeat = SEAT_ORDER.find((sid) => !room.slots[sid]);
    if (!freeSeat) {
      sendJson(ws, {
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
    room.sockets.set(freeSeat, ws);
    room.updatedAt = now;

    meta.roomCode = room.code;
    meta.seatId = freeSeat;
    meta.playerToken = pToken;
    meta.isHost = false;

    sendJson(ws, {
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
    });
    return;
  }

  if (type === "LEAVE_ROOM") {
    detachSocketFromRoom(ws, true);
    return;
  }

  if (type === "REQ_SYNC") {
    if (!meta.roomCode) return;
    const room = rooms.get(meta.roomCode);
    if (!room) return;
    sendJson(ws, {
      type: "LOBBY_SYNC",
      roomCode: room.code,
      slots: publicSlots(room),
    });
    if (room.state) {
      sendJson(ws, { type: "STATE_SYNC", state: room.state });
    }
    return;
  }

  if (type === "HOST_STATE_SYNC") {
    if (!meta.roomCode || !meta.isHost) return;
    const room = rooms.get(meta.roomCode);
    if (!room || !isValidStateObject(msg.state)) return;
    room.state = msg.state;
    room.updatedAt = now;
    broadcastRoom(
      room,
      {
        type: msg.isStart ? "START_MATCH" : "STATE_SYNC",
        state: room.state,
      },
      ws
    );
    return;
  }

  if (type === "HOST_EVENT") {
    if (!meta.roomCode || !meta.isHost) return;
    const room = rooms.get(meta.roomCode);
    if (!room || !msg.event || typeof msg.event !== "object") return;
    const ev = msg.event as Record<string, unknown>;
    if (
      ev.type !== "NET_THROW" &&
      ev.type !== "NET_RELEASE" &&
      ev.type !== "NET_MOVE"
    ) {
      return;
    }
    if (isValidStateObject(ev.nextState)) {
      room.state = ev.nextState;
    }
    room.updatedAt = now;
    broadcastRoom(room, ev, ws);
    return;
  }

  if (type === "GUEST_ACTION") {
    if (!meta.roomCode || meta.isHost || !meta.seatId) return;
    const room = rooms.get(meta.roomCode);
    if (!room) return;
    const action = msg.action;
    if (!action || typeof action !== "object") return;
    if (
      action.type !== "REQ_THROW" &&
      action.type !== "REQ_RELEASE" &&
      action.type !== "REQ_MOVE"
    ) {
      return;
    }
    const hostSock = room.sockets.get("red");
    sendJson(hostSock, {
      type: "GUEST_ACTION",
      senderSeat: meta.seatId,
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

  app.get("/api/health", (_req, res) => {
    res.json({ ok: true, rooms: rooms.size });
  });

  const server = http.createServer(app);
  const wss = new WebSocketServer({
    server,
    path: "/ws",
    maxPayload: 256 * 1024,
  });

  wss.on("connection", (ws: WebSocket) => {
    clientMeta.set(ws, {
      roomCode: null,
      seatId: null,
      playerToken: null,
      isHost: false,
      alive: true,
      msgTimestamps: [],
    });

    ws.on("pong", () => {
      const m = clientMeta.get(ws);
      if (m) m.alive = true;
    });

    ws.on("message", (data) => {
      handleMessage(ws, typeof data === "string" ? data : data.toString("utf8"));
    });

    ws.on("close", () => {
      detachSocketFromRoom(ws, false);
    });

    ws.on("error", () => {
      detachSocketFromRoom(ws, false);
    });
  });

  // Keep-alive pings every 25s so proxies never drop idle WebSocket connections
  const heartbeatInterval = setInterval(() => {
    wss.clients.forEach((ws) => {
      const m = clientMeta.get(ws);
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

  const cleanupInterval = setInterval(pruneRooms, 10 * 60 * 1000);

  wss.on("close", () => {
    clearInterval(heartbeatInterval);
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
