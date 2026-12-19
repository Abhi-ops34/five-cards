import { WebSocketServer, WebSocket } from "ws";
import type { Server } from "http";
import type { IncomingMessage } from "http";
import { eq } from "drizzle-orm";
import { db, gameRoomsTable, type LobbyRoomPlayer } from "@workspace/db";
import { logger } from "./logger";
import {
  Card,
  handPoints,
  createDeck,
  shuffleDeck,
} from "./game";

// ─── Types ────────────────────────────────────────────────────────────────────

type GamePhase = "lobby" | "playing" | "show_result" | "game_over";
type TurnPhase = "draw" | "discard";

interface WaitingPlayer {
  id: string;
  name: string;
  ws: WebSocket | null;
}

interface Player {
  id: string;
  name: string;
  hand: Card[];
  totalScore: number;
  eliminated: boolean;
  voiceMutedByHost: boolean;
  pickedFromDiscardCardId: string | null;
  ws: WebSocket | null;
}

interface ShowPlayerResult {
  playerId: string;
  playerName: string;
  hand: Card[];
  handPoints: number;
}

interface ShowResult {
  callerId: string;
  callerWon: boolean;
  playerResults: ShowPlayerResult[];
  pointsAdded: Array<{ playerId: string; points: number }>;
  newlyEliminatedIds: string[];
}

type GameEndReason = "score_limit" | "host_ended" | null;

export interface Room {
  id: string;
  hostId: string;
  players: Map<string, Player>;
  waitingPlayers: Map<string, WaitingPlayer>;
  playerOrder: string[];       // only active (non-eliminated) players during a round
  allPlayerOrder: string[];    // all players ever joined, for results display
  deck: Card[];
  discardPile: Card[];
  discardGroup: Card[];        // last batch discarded together (1 card = normal, 2+ = doubles/triples/quads)
  currentPlayerIndex: number;
  roundStartOffset: number;    // index into allPlayerOrder for who starts each round (host=0, rotates)
  gamePhase: GamePhase;
  turnPhase: TurnPhase;
  openShowActive: boolean;
  showDeadline: number | null;
  showTimer: ReturnType<typeof setTimeout> | null;
  showResult: ShowResult | null;
  round: number;
  scoreLimit: number;
  winnerId: string | null;
  gameEndReason: GameEndReason;
}

// ─── Room registry ───────────────────────────────────────────────────────────

const rooms = new Map<string, Room>();
const OPEN_SHOW_WINDOW_MS = 15_000;

export function normalizeRoomId(roomId: string): string {
  return roomId.trim().replace(/\s+/g, "").toUpperCase();
}

function generateRoomCode(): string {
  const chars = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  let code = "";
  for (let i = 0; i < 6; i++) {
    code += chars[Math.floor(Math.random() * chars.length)];
  }
  return rooms.has(code) ? generateRoomCode() : code;
}

export function createRoom(hostId: string, hostName: string): Room {
  const roomId = generateRoomCode();
  const host: Player = {
    id: hostId,
    name: hostName,
    hand: [],
    totalScore: 0,
    eliminated: false,
      voiceMutedByHost: false,
    pickedFromDiscardCardId: null,
    ws: null,
  };
  const room: Room = {
    id: roomId,
    hostId,
    players: new Map([[hostId, host]]),
    waitingPlayers: new Map(),
    playerOrder: [hostId],
    allPlayerOrder: [hostId],
    deck: [],
    discardPile: [],
    discardGroup: [],
    currentPlayerIndex: 0,
    roundStartOffset: 0,
    gamePhase: "lobby",
    turnPhase: "draw",
    openShowActive: false,
    showDeadline: null,
    showTimer: null,
    showResult: null,
    round: 1,
    scoreLimit: 100,
    winnerId: null,
    gameEndReason: null,
  };
  rooms.set(roomId, room);
  return room;
}

function lobbyPlayers(room: Room): LobbyRoomPlayer[] {
  return room.allPlayerOrder
    .map((playerId) => room.players.get(playerId))
    .filter((player): player is Player => player !== undefined)
    .map((player) => ({ id: player.id, name: player.name }));
}

export async function persistLobbyRoom(room: Room): Promise<void> {
  if (room.gamePhase !== "lobby") return;

  await db
    .insert(gameRoomsTable)
    .values({
      roomId: room.id,
      hostId: room.hostId,
      hostName: room.players.get(room.hostId)?.name ?? "Host",
      players: lobbyPlayers(room),
      gamePhase: room.gamePhase,
      round: room.round,
      scoreLimit: room.scoreLimit,
      updatedAt: new Date(),
    })
    .onConflictDoUpdate({
      target: gameRoomsTable.roomId,
      set: {
        hostId: room.hostId,
        hostName: room.players.get(room.hostId)?.name ?? "Host",
        players: lobbyPlayers(room),
        gamePhase: room.gamePhase,
        round: room.round,
        scoreLimit: room.scoreLimit,
        updatedAt: new Date(),
      },
    });
}

export async function removePersistedRoom(roomId: string): Promise<void> {
  await db.delete(gameRoomsTable).where(eq(gameRoomsTable.roomId, normalizeRoomId(roomId)));
}

export async function restoreLobbyRooms(): Promise<void> {
  const savedRooms = await db
    .select()
    .from(gameRoomsTable)
    .where(eq(gameRoomsTable.gamePhase, "lobby"));

  for (const saved of savedRooms) {
    const players = Array.isArray(saved.players) ? saved.players : [];
    const validPlayers = players.filter(
      (player): player is LobbyRoomPlayer =>
        Boolean(player) &&
        typeof player.id === "string" &&
        typeof player.name === "string",
    );
    if (!validPlayers.some((player) => player.id === saved.hostId)) continue;

    const restoredPlayers = new Map<string, Player>(
      validPlayers.map((player) => [
        player.id,
        {
          id: player.id,
          name: player.name,
          hand: [],
          totalScore: 0,
          eliminated: false,
          voiceMutedByHost: false,
          pickedFromDiscardCardId: null,
          ws: null,
        },
      ]),
    );
    const playerOrder = validPlayers.map((player) => player.id);

    rooms.set(saved.roomId, {
      id: saved.roomId,
      hostId: saved.hostId,
      players: restoredPlayers,
      waitingPlayers: new Map(),
      playerOrder,
      allPlayerOrder: [...playerOrder],
      deck: [],
      discardPile: [],
      discardGroup: [],
      currentPlayerIndex: 0,
      roundStartOffset: 0,
      gamePhase: "lobby",
      turnPhase: "draw",
      openShowActive: false,
      showDeadline: null,
      showTimer: null,
      showResult: null,
      round: saved.round,
      scoreLimit: saved.scoreLimit,
      winnerId: null,
      gameEndReason: null,
    });
  }

  logger.info({ restoredRooms: savedRooms.length }, "Restored lobby rooms");
}

export function joinRoom(
  roomId: string,
  playerId: string,
  playerName: string
): { success: boolean; waiting?: boolean; error?: string } {
  const room = rooms.get(roomId);
  if (!room) return { success: false, error: "Room not found" };
  if (room.gamePhase === "game_over") {
    return { success: false, error: "This game has ended. Ask the host to return to the lobby." };
  }

  if (room.gamePhase !== "lobby") {
    room.waitingPlayers.set(playerId, { id: playerId, name: playerName, ws: null });
    return { success: true, waiting: true };
  }

  if (room.players.size >= 6) return { success: false, error: "Room is full (max 6)" };

  const player: Player = {
    id: playerId,
    name: playerName,
    hand: [],
    totalScore: 0,
    eliminated: false,
    voiceMutedByHost: false,
    pickedFromDiscardCardId: null,
    ws: null,
  };
  room.players.set(playerId, player);
  room.playerOrder.push(playerId);
  room.allPlayerOrder.push(playerId);
  return { success: true };
}

export function getRoom(roomId: string): Room | undefined {
  return rooms.get(normalizeRoomId(roomId));
}

// ─── Game logic ───────────────────────────────────────────────────────────────

function getActivePlayers(room: Room): string[] {
  return room.allPlayerOrder.filter(pid => !room.players.get(pid)?.eliminated);
}

function getCurrentPlayer(room: Room): Player | undefined {
  return room.players.get(room.playerOrder[room.currentPlayerIndex]!);
}

function dealNewRound(room: Room): void {
  clearShowWindow(room);
  room.deck = shuffleDeck(createDeck());
  room.discardPile = [];
  room.discardGroup = [];

  // Only deal to non-eliminated players
  const active = getActivePlayers(room);
  room.playerOrder = active;

  for (const pid of room.playerOrder) {
    const p = room.players.get(pid)!;
    p.hand = [];
    p.pickedFromDiscardCardId = null;
    for (let i = 0; i < 5; i++) {
      const card = room.deck.pop()!;
      p.hand.push(card);
    }
  }

  // Flip first discard
  room.discardPile.push(room.deck.pop()!);

  // Determine who starts this round using roundStartOffset.
  // Walk allPlayerOrder from the offset position and find the first active player.
  const n = room.allPlayerOrder.length;
  let startPlayerId: string | null = null;
  for (let i = 0; i < n; i++) {
    const candidate = room.allPlayerOrder[(room.roundStartOffset + i) % n]!;
    if (active.includes(candidate)) {
      startPlayerId = candidate;
      break;
    }
  }
  const startIdx = startPlayerId ? active.indexOf(startPlayerId) : 0;
  room.currentPlayerIndex = startIdx >= 0 ? startIdx : 0;

  room.turnPhase = "draw";
  room.showResult = null;
}

function ensureDeckHasCards(room: Room): void {
  if (room.deck.length > 1) return;
  if (room.discardPile.length <= 1) return;
  const top = room.discardPile.pop()!;
  room.deck = shuffleDeck(room.discardPile);
  room.discardPile = [top];
}

function advanceTurn(room: Room): void {
  room.currentPlayerIndex =
    (room.currentPlayerIndex + 1) % room.playerOrder.length;
  room.turnPhase = "draw";
  const next = getCurrentPlayer(room);
  if (next) next.pickedFromDiscardCardId = null;
}

function removePlayerFromRoom(room: Room, playerId: string): boolean {
  const player = room.players.get(playerId);
  if (!player) return false;

  const removedIndex = room.playerOrder.indexOf(playerId);
  const wasCurrentPlayer = removedIndex === room.currentPlayerIndex;

  room.players.delete(playerId);

  // Adjust roundStartOffset before shrinking allPlayerOrder so future round
  // rotation still lands on the same intended player.  If the removed player
  // sat at an index strictly before the current offset, decrement the offset
  // so it keeps pointing at the same (next) player.
  const removedAllIndex = room.allPlayerOrder.indexOf(playerId);
  if (removedAllIndex >= 0 && removedAllIndex < room.roundStartOffset) {
    room.roundStartOffset = Math.max(0, room.roundStartOffset - 1);
  }

  room.allPlayerOrder = room.allPlayerOrder.filter((id) => id !== playerId);
  room.playerOrder = room.playerOrder.filter((id) => id !== playerId);

  if (room.playerOrder.length === 0) {
    room.currentPlayerIndex = 0;
  } else if (removedIndex >= 0) {
    if (removedIndex < room.currentPlayerIndex) {
      room.currentPlayerIndex--;
    } else if (room.currentPlayerIndex >= room.playerOrder.length) {
      room.currentPlayerIndex = 0;
    }
  }

  if (wasCurrentPlayer && room.gamePhase === "playing") {
    room.turnPhase = "draw";
    const next = getCurrentPlayer(room);
    if (next) next.pickedFromDiscardCardId = null;
  }

  return true;
}

function dealMidGameHand(room: Room): Card[] | null {
  const hand: Card[] = [];
  for (let index = 0; index < 5; index++) {
    ensureDeckHasCards(room);
    const card = room.deck.pop();
    if (!card) {
      room.deck.push(...hand);
      return null;
    }
    hand.push(card);
  }
  return hand;
}

function addWaitingPlayer(room: Room, waitingPlayerId: string): string | null {
  if (room.players.size >= 6) return "The table is full. Replace a player instead.";
  const waiting = room.waitingPlayers.get(waitingPlayerId);
  if (!waiting) return "Waiting player not found";
  const hand = dealMidGameHand(room);
  if (!hand) return "Not enough cards are available to add a player";
  const activePlayers = [...room.players.values()].filter((player) => !player.eliminated);
  const averageScore = activePlayers.length === 0
    ? 0
    : Math.round(activePlayers.reduce((sum, player) => sum + player.totalScore, 0) / activePlayers.length);

  room.waitingPlayers.delete(waitingPlayerId);
  room.players.set(waiting.id, {
    id: waiting.id,
    name: waiting.name,
    hand,
    totalScore: averageScore,
    eliminated: false,
    voiceMutedByHost: false,
    pickedFromDiscardCardId: null,
    ws: waiting.ws,
  });
  room.playerOrder.push(waiting.id);
  room.allPlayerOrder.push(waiting.id);
  return null;
}

function replaceWithWaitingPlayer(room: Room, waitingPlayerId: string, targetPlayerId: string): string | null {
  const waiting = room.waitingPlayers.get(waitingPlayerId);
  const target = room.players.get(targetPlayerId);
  if (!waiting) return "Waiting player not found";
  if (!target || target.id === room.hostId || target.eliminated) {
    return "Choose an active non-host player to replace";
  }

  if (target.ws && target.ws.readyState === WebSocket.OPEN) {
    target.ws.send(JSON.stringify({ type: "error", message: "You were replaced by the host" }));
    target.ws.close();
  }

  room.waitingPlayers.delete(waitingPlayerId);
  room.players.delete(targetPlayerId);
  room.players.set(waiting.id, {
    id: waiting.id,
    name: waiting.name,
    hand: target.hand,
    totalScore: target.totalScore,
    eliminated: false,
    voiceMutedByHost: target.voiceMutedByHost,
    pickedFromDiscardCardId: target.pickedFromDiscardCardId,
    ws: waiting.ws,
  });
  room.playerOrder = room.playerOrder.map((id) => id === targetPlayerId ? waiting.id : id);
  room.allPlayerOrder = room.allPlayerOrder.map((id) => id === targetPlayerId ? waiting.id : id);
  return null;
}

function endGame(room: Room, reason: Exclude<GameEndReason, null>): void {
  clearShowWindow(room);
  const remaining = getActivePlayers(room)
    .map((playerId) => room.players.get(playerId))
    .filter((player): player is Player => player !== undefined)
    .sort((a, b) => a.totalScore - b.totalScore);

  room.winnerId = remaining[0]?.id ?? null;
  room.gameEndReason = reason;
  room.showResult = null;
  room.gamePhase = "game_over";
}

function clearShowWindow(room: Room): void {
  if (room.showTimer) {
    clearTimeout(room.showTimer);
    room.showTimer = null;
  }
  room.openShowActive = false;
  room.showDeadline = null;
}

function startOpenShowWindow(room: Room): void {
  clearShowWindow(room);
  if (room.gamePhase !== "playing" || room.turnPhase !== "draw") return;

  const deadline = Date.now() + OPEN_SHOW_WINDOW_MS;
  room.openShowActive = true;
  room.showDeadline = deadline;
  room.showTimer = setTimeout(() => {
    if (
      room.showDeadline === deadline &&
      room.openShowActive &&
      room.gamePhase === "playing" &&
      room.turnPhase === "draw"
    ) {
      room.openShowActive = false;
      room.showDeadline = null;
      room.showTimer = null;
      broadcastState(room);
    }
  }, OPEN_SHOW_WINDOW_MS);
}

function resolveShow(room: Room, callerId: string): void {
  clearShowWindow(room);
  const caller = room.players.get(callerId);
  if (!caller) return;

  const callerPts = handPoints(caller.hand);
  // A Show of 0 or 1 points is always successful, even when another
  // active player has the same hand total.
  let callerWon = callerPts <= 1;

  if (!callerWon) {
    callerWon = true;
    for (const [pid, p] of room.players) {
      if (pid === callerId) continue;
      if (p.eliminated) continue;
      if (handPoints(p.hand) <= callerPts) {
        callerWon = false;
        break;
      }
    }
  }

  const playerResults: ShowPlayerResult[] = [];
  const pointsAdded: Array<{ playerId: string; points: number }> = [];

  for (const pid of room.allPlayerOrder) {
    const p = room.players.get(pid)!;
    if (p.eliminated) continue;
    const hp = handPoints(p.hand);
    playerResults.push({
      playerId: pid,
      playerName: p.name,
      hand: [...p.hand],
      handPoints: hp,
    });

    if (pid === callerId) {
      if (callerWon) {
        pointsAdded.push({ playerId: pid, points: 0 });
      } else {
        pointsAdded.push({ playerId: pid, points: 50 });
        p.totalScore += 50;
      }
    } else {
      if (callerWon) {
        pointsAdded.push({ playerId: pid, points: hp });
        p.totalScore += hp;
      } else {
        pointsAdded.push({ playerId: pid, points: 0 });
      }
    }
  }

  // Check eliminations
  const newlyEliminatedIds: string[] = [];
  for (const pid of room.allPlayerOrder) {
    const p = room.players.get(pid)!;
    if (!p.eliminated && p.totalScore >= room.scoreLimit) {
      p.eliminated = true;
      newlyEliminatedIds.push(pid);
    }
  }

  room.showResult = { callerId, callerWon, playerResults, pointsAdded, newlyEliminatedIds };

  // Check if game is over
  const remaining = getActivePlayers(room);
  if (remaining.length <= 1) {
    room.gamePhase = "game_over";
    room.gameEndReason = "score_limit";
    room.winnerId = remaining.length === 1 ? remaining[0]! : (
      // Everyone eliminated at once: caller wins if they were active (scored 0 when winning)
      callerWon ? callerId : remaining[0] ?? callerId
    );
  } else {
    room.gamePhase = "show_result";
  }
}

// ─── Message handling ─────────────────────────────────────────────────────────

type IncomingMsg = { type: string; [key: string]: unknown };

function handleMessage(
  room: Room,
  playerId: string,
  data: IncomingMsg,
  ws: WebSocket
): void {
  const player = room.players.get(playerId);
  if (!player) return;

  const err = (msg: string) => {
    if (ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify({ type: "error", message: msg }));
    }
  };

  switch (data.type) {
    case "set_score_limit": {
      if (playerId !== room.hostId) { err("Only the host can change the score limit"); return; }
      if (room.gamePhase !== "lobby") { err("Score limit can only be changed in the lobby"); return; }
      const limit = data["limit"];
      if (typeof limit !== "number" || limit < 10 || limit > 1000) {
        err("Score limit must be between 10 and 1000");
        return;
      }
      room.scoreLimit = Math.floor(limit);
      void persistLobbyRoom(room);
      broadcastState(room);
      break;
    }

    case "start_game": {
      if (playerId !== room.hostId) {
        err("Only the host can start the game");
        return;
      }
      if (room.gamePhase !== "lobby") {
        err("Game already started");
        return;
      }
      if (room.players.size < 2) {
        err("Need at least 2 players to start");
        return;
      }
      dealNewRound(room);
      room.gamePhase = "playing";
      void removePersistedRoom(room.id);
      startOpenShowWindow(room);
      broadcastState(room);
      break;
    }

    case "remove_player": {
      if (playerId !== room.hostId) {
        err("Only the host can remove players");
        return;
      }
      const targetId = data["playerId"];
      if (typeof targetId !== "string" || targetId === room.hostId) {
        err("The host cannot remove themselves");
        return;
      }
      const target = room.players.get(targetId);
      if (!target) {
        err("Player not found");
        return;
      }

      if (target.ws && target.ws.readyState === WebSocket.OPEN) {
        target.ws.send(JSON.stringify({ type: "error", message: "You were removed by the host" }));
      }
      const targetSocket = target.ws;
      removePlayerFromRoom(room, targetId);
      if (targetSocket && targetSocket.readyState === WebSocket.OPEN) {
        targetSocket.close();
      }

      if (room.gamePhase === "playing" && getActivePlayers(room).length <= 1) {
        endGame(room, "host_ended");
      }
      if (room.gamePhase === "lobby") {
        void persistLobbyRoom(room);
      }
      broadcastState(room);
      break;
    }

    case "end_game": {
      if (playerId !== room.hostId) {
        err("Only the host can end the game");
        return;
      }
      if (room.gamePhase === "lobby") {
        err("The game has not started yet");
        return;
      }
      endGame(room, "host_ended");
      broadcastState(room);
      break;
    }

    case "add_waiting_player": {
      if (playerId !== room.hostId) { err("Only the host can admit waiting players"); return; }
      if (room.gamePhase !== "playing" && room.gamePhase !== "show_result") {
        err("Players can only be admitted during an active game");
        return;
      }
      const waitingPlayerId = data["waitingPlayerId"];
      if (typeof waitingPlayerId !== "string") { err("Waiting player is required"); return; }
      const admissionError = addWaitingPlayer(room, waitingPlayerId);
      if (admissionError) { err(admissionError); return; }
      broadcastState(room);
      break;
    }

    case "replace_with_waiting_player": {
      if (playerId !== room.hostId) { err("Only the host can admit waiting players"); return; }
      if (room.gamePhase !== "playing" && room.gamePhase !== "show_result") {
        err("Players can only be admitted during an active game");
        return;
      }
      const waitingPlayerId = data["waitingPlayerId"];
      const targetPlayerId = data["targetPlayerId"];
      if (typeof waitingPlayerId !== "string" || typeof targetPlayerId !== "string") {
        err("Waiting player and replacement target are required");
        return;
      }
      const admissionError = replaceWithWaitingPlayer(room, waitingPlayerId, targetPlayerId);
      if (admissionError) { err(admissionError); return; }
      broadcastState(room);
      break;
    }

    case "set_voice_mute": {
      if (playerId !== room.hostId) { err("Only the host can mute players"); return; }
      const targetPlayerId = data["playerId"];
      const muted = data["muted"];
      if (typeof targetPlayerId !== "string" || typeof muted !== "boolean") {
        err("Player and mute state are required");
        return;
      }
      const target = room.players.get(targetPlayerId);
      if (!target || targetPlayerId === room.hostId) {
        err("Choose a non-host player to mute");
        return;
      }
      target.voiceMutedByHost = muted;
      broadcastState(room);
      break;
    }

    case "voice_signal": {
      if (room.gamePhase === "lobby") { err("Voice chat starts when the game starts"); return; }
      const targetPlayerId = data["targetPlayerId"];
      const signal = data["signal"];
      if (typeof targetPlayerId !== "string" || !signal || typeof signal !== "object") {
        err("Invalid voice signal");
        return;
      }
      const target = room.players.get(targetPlayerId);
      if (!target || !target.ws || target.ws.readyState !== WebSocket.OPEN) return;
      target.ws.send(JSON.stringify({ type: "voice_signal", fromPlayerId: playerId, signal }));
      break;
    }

    case "voice_ready": {
      if (room.gamePhase === "lobby") { err("Voice chat starts when the game starts"); return; }
      for (const [targetPlayerId, target] of room.players) {
        if (targetPlayerId === playerId || !target.ws || target.ws.readyState !== WebSocket.OPEN) continue;
        target.ws.send(JSON.stringify({ type: "voice_ready", playerId }));
      }
      break;
    }

    case "draw_deck": {
      if (room.gamePhase !== "playing") { err("Game not in progress"); return; }
      if (room.openShowActive) { err("The opening Show window is still active"); return; }
      if (room.turnPhase !== "draw") { err("Not your draw phase"); return; }
      const cur = getCurrentPlayer(room);
      if (!cur || cur.id !== playerId) { err("Not your turn"); return; }

      ensureDeckHasCards(room);
      if (room.deck.length === 0) { err("Deck is empty"); return; }

      const card = room.deck.pop()!;
      player.hand.push(card);
      player.pickedFromDiscardCardId = null;
      room.turnPhase = "discard";
      clearShowWindow(room);
      broadcastState(room);
      break;
    }

    case "draw_discard": {
      if (room.gamePhase !== "playing") { err("Game not in progress"); return; }
      if (room.openShowActive) { err("The opening Show window is still active"); return; }
      if (room.turnPhase !== "draw") { err("Not your draw phase"); return; }
      const cur = getCurrentPlayer(room);
      if (!cur || cur.id !== playerId) { err("Not your turn"); return; }
      if (room.discardPile.length === 0) { err("Discard pile is empty"); return; }

      const card = room.discardPile.pop()!;
      player.hand.push(card);
      player.pickedFromDiscardCardId = card.id;
      room.discardGroup = [];           // group is consumed when top card is taken
      room.turnPhase = "discard";
      clearShowWindow(room);
      broadcastState(room);
      break;
    }

    case "discard_cards": {
      if (room.gamePhase !== "playing") { err("Game not in progress"); return; }
      if (room.openShowActive) { err("The opening Show window is still active"); return; }
      if (room.turnPhase !== "discard") { err("Not your discard phase"); return; }
      const cur = getCurrentPlayer(room);
      if (!cur || cur.id !== playerId) { err("Not your turn"); return; }

      const cardIds = data["cardIds"];
      if (!Array.isArray(cardIds) || cardIds.length === 0) {
        err("Select at least one card to discard");
        return;
      }

      if (player.pickedFromDiscardCardId && (cardIds as string[]).includes(player.pickedFromDiscardCardId)) {
        err("You can't discard the card you just picked up — hold it until next turn");
        return;
      }

      const cardsToDiscard = (cardIds as string[])
        .map((id) => player.hand.find((c) => c.id === id))
        .filter((c): c is Card => c !== undefined);

      if (cardsToDiscard.length !== cardIds.length) {
        err("Invalid card selection");
        return;
      }

      if (cardIds.length > 1) {
        const rank = cardsToDiscard[0]!.rank;
        if (!cardsToDiscard.every((c) => c.rank === rank)) {
          err("All cards discarded together must have the same rank");
          return;
        }
      }

      const discardSet = new Set(cardIds as string[]);
      player.hand = player.hand.filter((c) => !discardSet.has(c.id));
      room.discardPile.push(...cardsToDiscard);
      room.discardGroup = [...cardsToDiscard]; // remember the whole group for display

      advanceTurn(room);
      broadcastState(room);
      break;
    }

    case "call_show": {
      if (room.gamePhase !== "playing") { err("Game not in progress"); return; }
      if (player.eliminated) { err("Eliminated players cannot call Show"); return; }

      if (room.openShowActive) {
        if (room.showDeadline === null || Date.now() >= room.showDeadline) {
          clearShowWindow(room);
          err("The opening Show window has closed");
          broadcastState(room);
          return;
        }
      } else {
        if (room.turnPhase !== "draw") { err("You can only call Show at the start of your turn"); return; }
        const cur = getCurrentPlayer(room);
        if (!cur || cur.id !== playerId) { err("Not your turn"); return; }
      }

      resolveShow(room, playerId);
      broadcastState(room);
      break;
    }

    case "next_round": {
      if (room.gamePhase !== "show_result") { err("Not in show result phase"); return; }
      if (playerId !== room.hostId) { err("Only the host can start the next round"); return; }

      room.round++;
      // Advance the round-start rotation by one before dealing so the next
      // active player in allPlayerOrder opens the new round.
      room.roundStartOffset = (room.roundStartOffset + 1) % room.allPlayerOrder.length;
      dealNewRound(room);
      room.gamePhase = "playing";
      room.gameEndReason = null;
      startOpenShowWindow(room);
      broadcastState(room);
      break;
    }

    case "play_again": {
      if (room.gamePhase !== "game_over") { err("Game is not over"); return; }
      if (playerId !== room.hostId) { err("Only the host can start a new game"); return; }

      // Reset all players — scores, hands, elimination — but keep them in the room
      for (const [, p] of room.players) {
        p.totalScore = 0;
        p.eliminated = false;
        p.hand = [];
        p.pickedFromDiscardCardId = null;
      }
      room.playerOrder = [...room.allPlayerOrder];
      room.round = 1;
      room.roundStartOffset = 0;
      room.winnerId = null;
      room.gameEndReason = null;
      room.showResult = null;
      room.discardGroup = [];
      room.discardPile = [];
      room.deck = [];
      room.currentPlayerIndex = 0;
      room.turnPhase = "draw";
      room.openShowActive = false;
      room.showDeadline = null;

      // Return to lobby so new players can join before the next game starts
      room.gamePhase = "lobby";
      persistLobbyRoom(room).catch((e) =>
        logger.error({ err: e }, "Failed to re-persist lobby after play_again")
      );
      broadcastState(room);
      break;
    }

    default:
      logger.warn({ type: data.type }, "Unknown WebSocket message type");
  }
}

// ─── State broadcasting ───────────────────────────────────────────────────────

function buildPlayerView(room: Room, viewerId: string): object | null {
  const viewer = room.players.get(viewerId);
  const waitingViewer = room.waitingPlayers.get(viewerId);
  if (!viewer && !waitingViewer) return null;

  const currentPlayerId = room.playerOrder[room.currentPlayerIndex];

  return {
    myId: viewerId,
    myHand: viewer?.hand ?? [],
    pickedFromDiscardCardId: viewer?.pickedFromDiscardCardId ?? null,
    players: room.allPlayerOrder.map((pid) => {
      const p = room.players.get(pid)!;
      return {
        id: p.id,
        name: p.name,
        cardCount: p.hand.length,
        totalScore: p.totalScore,
        eliminated: p.eliminated,
        voiceMutedByHost: p.voiceMutedByHost,
        isCurrentPlayer: pid === currentPlayerId,
        connected: p.ws !== null && p.ws.readyState === WebSocket.OPEN,
      };
    }),
    discardTop:
      room.discardPile.length > 0
        ? room.discardPile[room.discardPile.length - 1]
        : null,
    discardGroup: room.discardGroup,
    discardPileSize: room.discardPile.length,
    deckSize: room.deck.length,
    currentPlayerId,
    gamePhase: room.gamePhase,
    turnPhase: room.turnPhase,
    openShowActive: room.openShowActive,
    showDeadline: room.showDeadline,
    showResult: room.showResult,
    round: room.round,
    roomId: room.id,
    hostId: room.hostId,
    playerCount: room.players.size,
    scoreLimit: room.scoreLimit,
    winnerId: room.winnerId,
    gameEndReason: room.gameEndReason,
    isWaitingRoom: !viewer,
    waitingPlayers: viewerId === room.hostId
      ? [...room.waitingPlayers.values()].map((player) => ({ id: player.id, name: player.name }))
      : [],
  };
}

function broadcastState(room: Room): void {
  for (const [pid, player] of [...room.players, ...room.waitingPlayers]) {
    if (player.ws && player.ws.readyState === WebSocket.OPEN) {
      const view = buildPlayerView(room, pid);
      if (view) {
        player.ws.send(JSON.stringify({ type: "game_state", state: view }));
      }
    }
  }
}

// ─── WebSocket server setup ───────────────────────────────────────────────────

export function setupWebSocket(server: Server): void {
  const wss = new WebSocketServer({ server, path: "/ws" });

  wss.on("connection", (ws: WebSocket, _req: IncomingMessage) => {
    logger.info("WebSocket client connected");

    let playerId: string | null = null;
    let roomId: string | null = null;

    ws.on("message", (rawData) => {
      try {
        const data = JSON.parse(rawData.toString()) as IncomingMsg;

        if (data.type === "join_room") {
          const rid = (data["roomId"] as string | undefined)?.toUpperCase();
          const pid = data["playerId"] as string | undefined;
          if (!rid || !pid) {
            ws.send(JSON.stringify({ type: "error", message: "roomId and playerId required" }));
            return;
          }

          const room = getRoom(rid);
          if (!room) {
            ws.send(JSON.stringify({ type: "error", message: "Room not found" }));
            return;
          }
          const player = room.players.get(pid) ?? room.waitingPlayers.get(pid);
          if (!player) {
            ws.send(JSON.stringify({ type: "error", message: "Player not found in room" }));
            return;
          }

          if (player.ws && player.ws !== ws) {
            try { player.ws.close(); } catch (_) { /* ignore */ }
          }
          player.ws = ws;
          playerId = pid;
          roomId = rid;

          const view = buildPlayerView(room, pid);
          if (!view) {
            ws.send(JSON.stringify({ type: "error", message: "Player not found in room" }));
            return;
          }
          ws.send(JSON.stringify({ type: "game_state", state: view }));
          broadcastState(room);
          return;
        }

        if (!playerId || !roomId) {
          ws.send(JSON.stringify({ type: "error", message: "Must send join_room first" }));
          return;
        }

         const room = getRoom(roomId);
        if (!room) {
          ws.send(JSON.stringify({ type: "error", message: "Room not found" }));
          return;
        }

        handleMessage(room, playerId, data, ws);
      } catch (e) {
        logger.error({ err: e }, "Error handling WebSocket message");
        ws.send(JSON.stringify({ type: "error", message: "Invalid message format" }));
      }
    });

    ws.on("close", () => {
      if (playerId && roomId) {
        const room = rooms.get(roomId);
        if (room) {
          const player = room.players.get(playerId) ?? room.waitingPlayers.get(playerId);
          if (player && player.ws === ws) {
            player.ws = null;
            broadcastState(room);
          }
        }
      }
      logger.info("WebSocket client disconnected");
    });

    ws.on("error", (err) => {
      logger.error({ err }, "WebSocket error");
    });
  });

  logger.info("WebSocket server listening on /ws");
}
