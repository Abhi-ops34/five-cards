import { useEffect, useRef, useState, useCallback } from 'react';

export type CardData = { 
  id: string; 
  suit: 'hearts' | 'diamonds' | 'clubs' | 'spades' | 'joker'; 
  rank: string;
};

export type Player = { 
  id: string; 
  name: string; 
  cardCount: number; 
  totalScore: number; 
  eliminated: boolean;
  voiceMutedByHost: boolean;
  isCurrentPlayer: boolean; 
  connected: boolean;
};

export type WaitingPlayer = {
  id: string;
  name: string;
};

export type GameState = {
  myId: string;
  myHand: CardData[];
  pickedFromDiscardCardId: string | null;
  players: Player[];
  discardTop: CardData | null;
  discardGroup: CardData[];
  discardPileSize: number;
  deckSize: number;
  currentPlayerId: string;
  gamePhase: 'lobby' | 'playing' | 'show_result' | 'game_over';
  turnPhase: 'draw' | 'discard';
  openShowActive: boolean;
  showDeadline: number | null;
  showResult: {
    callerId: string;
    callerWon: boolean;
    playerResults: { playerId: string; playerName: string; hand: CardData[]; handPoints: number }[];
    pointsAdded: { playerId: string; points: number }[];
    newlyEliminatedIds: string[];
  } | null;
  round: number;
  roomId: string;
  hostId: string;
  playerCount: number;
  scoreLimit: number;
  winnerId: string | null;
  gameEndReason: 'score_limit' | 'host_ended' | null;
  isWaitingRoom: boolean;
  waitingPlayers: WaitingPlayer[];
};

export function useGameSocket(
  roomId: string | undefined,
  playerId: string | undefined,
  onRoomGone?: () => void,
) {
  const [state, setState] = useState<GameState | null>(null);
  const [connected, setConnected] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [removed, setRemoved] = useState(false);
  const voiceSignalHandlerRef = useRef<((fromPlayerId: string, signal: unknown) => void) | null>(null);
  const voiceReadyHandlerRef = useRef<((playerId: string) => void) | null>(null);
  const wsRef = useRef<WebSocket | null>(null);
  const reconnectTimeout = useRef<NodeJS.Timeout | undefined>(undefined);
  const isConnecting = useRef(false);
  const removedRef = useRef(false);
  // True only after the server confirms join_room by sending a game_state back.
  // send() is gated on this so we never talk to an unregistered socket.
  const joinedRef = useRef(false);
  const onRoomGoneRef = useRef(onRoomGone);
  useEffect(() => { onRoomGoneRef.current = onRoomGone; }, [onRoomGone]);

  const connect = useCallback(() => {
    if (!roomId || !playerId) return;
    if (wsRef.current?.readyState === WebSocket.OPEN || isConnecting.current) return;
    
    isConnecting.current = true;
    joinedRef.current = false;
    
    const wsProtocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    const wsUrl = `${wsProtocol}//${window.location.host}/ws`;
    const ws = new WebSocket(wsUrl);

    ws.onopen = () => {
      setConnected(true);
      setError(null);
      isConnecting.current = false;
      ws.send(JSON.stringify({ type: 'join_room', roomId, playerId }));
    };

    ws.onmessage = (event) => {
      try {
        const data = JSON.parse(event.data);
        if (data.type === 'game_state') {
          // Server accepted join_room — mark this socket as authenticated.
          joinedRef.current = true;
          // Normalise optional fields so downstream code never sees undefined
          const s = data.state;
          if (!Array.isArray(s.discardGroup)) s.discardGroup = [];
          setState(s);
        } else if (data.type === 'voice_signal') {
          voiceSignalHandlerRef.current?.(data.fromPlayerId, data.signal);
        } else if (data.type === 'voice_ready') {
          voiceReadyHandlerRef.current?.(data.playerId);
        } else if (data.type === 'error') {
          const msg: string = data.message ?? '';

          if (msg === 'You were removed by the host') {
            removedRef.current = true;
            setRemoved(true);
            ws.close();
            return;
          }

          // A missing room cannot recover. A missing player can happen briefly
          // while the host is moving a waiting player into the active table, so
          // reconnect before sending the user away.
          if (msg === 'Room not found') {
            ws.close();
            onRoomGoneRef.current?.();
            return;
          }
          if (msg === 'Player not found in room') {
            ws.close();
            return;
          }

          // Socket is open but server never got join_room — close to force a
          // clean reconnect that will re-send join_room on open.
          if (msg === 'Must send join_room first') {
            ws.close();
            return;
          }

          setError(msg);
          setTimeout(() => setError(null), 3000);
        }
      } catch (e) {
        console.error('Failed to parse WS message', e);
      }
    };

    ws.onclose = () => {
      setConnected(false);
      isConnecting.current = false;
      joinedRef.current = false;
      wsRef.current = null;
      if (!removedRef.current) {
        reconnectTimeout.current = setTimeout(connect, 2000);
      }
    };

    ws.onerror = () => {
      isConnecting.current = false;
      ws.close();
    };

    wsRef.current = ws;
  }, [roomId, playerId]);

  useEffect(() => {
    if (roomId && playerId) {
      connect();
    }
    return () => {
      clearTimeout(reconnectTimeout.current);
      if (wsRef.current) {
        wsRef.current.close();
      }
    };
  }, [connect, roomId, playerId]);

  const send = useCallback((msg: object) => {
    // Only send if the socket is open AND the server confirmed join_room.
    if (wsRef.current?.readyState === WebSocket.OPEN && joinedRef.current) {
      wsRef.current.send(JSON.stringify(msg));
    }
  }, []);

  const setVoiceSignalHandler = useCallback((handler: ((fromPlayerId: string, signal: unknown) => void) | null) => {
    voiceSignalHandlerRef.current = handler;
  }, []);

  const setVoiceReadyHandler = useCallback((handler: ((playerId: string) => void) | null) => {
    voiceReadyHandlerRef.current = handler;
  }, []);

  return { state, send, connected, error, removed, setVoiceSignalHandler, setVoiceReadyHandler };
}
