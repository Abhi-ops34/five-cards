import { Router } from "express";
import { randomUUID } from "crypto";
import {
  createRoom,
  getRoom,
  joinRoom,
  normalizeRoomId,
  persistLobbyRoom,
} from "../lib/gameManager";

const router = Router();

router.post("/rooms", async (req, res): Promise<void> => {
  const { playerName } = req.body as { playerName?: string };
  if (!playerName || typeof playerName !== "string" || !playerName.trim()) {
    res.status(400).json({ error: "playerName is required" });
    return;
  }

  const playerId = randomUUID();
  const name = playerName.trim().slice(0, 20);
  const room = createRoom(playerId, name);
  await persistLobbyRoom(room);

  res.status(201).json({
    roomId: room.id,
    playerId,
    playerName: name,
  });
});

router.post("/rooms/:roomId/join", async (req, res): Promise<void> => {
  const rawId = req.params["roomId"];
  const roomId = normalizeRoomId(Array.isArray(rawId) ? rawId[0] : rawId ?? "");
  const { playerName } = req.body as { playerName?: string };

  if (!playerName || typeof playerName !== "string" || !playerName.trim()) {
    res.status(400).json({ error: "playerName is required" });
    return;
  }

  if (!roomId) {
    res.status(400).json({ error: "roomId is required" });
    return;
  }

  const room = getRoom(roomId);
  if (!room) {
    res.status(404).json({ error: "Room not found" });
    return;
  }

  const playerId = randomUUID();
  const name = playerName.trim().slice(0, 20);
  const result = joinRoom(roomId, playerId, name);

  if (!result.success) {
    res.status(400).json({ error: result.error });
    return;
  }
  await persistLobbyRoom(room);

  res.json({
    roomId: room.id,
    playerId,
    playerName: name,
  });
});

router.get("/rooms/:roomId", async (req, res): Promise<void> => {
  const rawId = req.params["roomId"];
  const roomId = normalizeRoomId((Array.isArray(rawId) ? rawId[0] : rawId) ?? "");
  const room = getRoom(roomId);

  if (!room) {
    res.status(404).json({ error: "Room not found" });
    return;
  }

  res.json({
    roomId: room.id,
    hostId: room.hostId,
    gamePhase: room.gamePhase,
    playerCount: room.players.size,
    players: room.playerOrder.map((pid) => {
      const p = room.players.get(pid)!;
      return { id: p.id, name: p.name, totalScore: p.totalScore };
    }),
    round: room.round,
  });
});

export default router;
