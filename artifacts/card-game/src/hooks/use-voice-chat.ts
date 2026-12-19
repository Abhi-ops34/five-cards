import { useCallback, useEffect, useRef, useState } from 'react';
import type { Player } from './use-game-socket';

const fallbackIceServers: RTCIceServer[] = [
  { urls: 'stun:stun.l.google.com:19302' },
];

type VoiceSignal = {
  kind: 'offer' | 'answer' | 'ice';
  payload: RTCSessionDescriptionInit | RTCIceCandidateInit;
};

export function useVoiceChat(
  players: Player[],
  myId: string | undefined,
  enabled: boolean,
  mutedByHost: boolean,
  send: (message: object) => void,
  setVoiceSignalHandler: (handler: ((fromPlayerId: string, signal: unknown) => void) | null) => void,
  setVoiceReadyHandler: (handler: ((playerId: string) => void) | null) => void,
) {
  const [joined, setJoined] = useState(false);
  const [microphoneMuted, setMicrophoneMuted] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [voiceSupported, setVoiceSupported] = useState(true);
  const [needsAudioTap, setNeedsAudioTap] = useState(false);
  const [connectedPeerCount, setConnectedPeerCount] = useState(0);
  const streamRef = useRef<MediaStream | null>(null);
  const peersRef = useRef(new Map<string, RTCPeerConnection>());
  const audioRef = useRef(new Map<string, HTMLAudioElement>());
  const joinedRef = useRef(false);
  const myIdRef = useRef<string | undefined>(myId);
  const rtcConfigRef = useRef<RTCConfiguration>({ iceServers: fallbackIceServers });
  // Pending reconnect timers keyed by remote player ID
  const reconnectTimersRef = useRef(new Map<string, ReturnType<typeof setTimeout>>());

  // Keep myIdRef in sync so stable callbacks can read the latest value
  useEffect(() => { myIdRef.current = myId; }, [myId]);

  const sendSignal = useCallback((targetPlayerId: string, signal: VoiceSignal) => {
    send({ type: 'voice_signal', targetPlayerId, signal });
  }, [send]);

  const clearReconnectTimer = useCallback((playerId: string) => {
    const timer = reconnectTimersRef.current.get(playerId);
    if (timer !== undefined) {
      clearTimeout(timer);
      reconnectTimersRef.current.delete(playerId);
    }
  }, []);

  const closePeer = useCallback((playerId: string) => {
    clearReconnectTimer(playerId);
    const peer = peersRef.current.get(playerId);
    if (peer) {
      const wasConnected = peer.connectionState === 'connected';
      peer.close();
      peersRef.current.delete(playerId);
      if (wasConnected) setConnectedPeerCount(c => Math.max(0, c - 1));
    }
    const audio = audioRef.current.get(playerId);
    if (audio) {
      audio.pause();
      audio.srcObject = null;
      audio.remove();
      audioRef.current.delete(playerId);
    }
  }, [clearReconnectTimer]);

  // Forward-declared via ref so createPeer can call it without a circular dep
  const startOfferRef = useRef<(playerId: string) => Promise<void>>(async () => {});

  const scheduleReconnect = useCallback((playerId: string) => {
    // Don't schedule if we're already waiting on one, or if we've left voice
    if (reconnectTimersRef.current.has(playerId)) return;
    const timer = setTimeout(() => {
      reconnectTimersRef.current.delete(playerId);
      if (!joinedRef.current) return;
      // Deterministic initiator: smaller ID sends the offer, larger waits for it
      const me = myIdRef.current;
      if (!me) return;
      // Close the dead peer first so startOffer can create a fresh one
      closePeer(playerId);
      if (me.localeCompare(playerId) < 0) {
        void startOfferRef.current(playerId);
      }
      // The other side's onconnectionstatechange also fires, so they will
      // also close their peer. They'll receive the new offer and answer it.
    }, 3000);
    reconnectTimersRef.current.set(playerId, timer);
  }, [closePeer]);

  const createPeer = useCallback((playerId: string) => {
    const existing = peersRef.current.get(playerId);
    if (existing) return existing;
    const peer = new RTCPeerConnection(rtcConfigRef.current);
    peersRef.current.set(playerId, peer);
    streamRef.current?.getTracks().forEach(track => peer.addTrack(track, streamRef.current!));
    peer.onicecandidate = event => {
      if (event.candidate) sendSignal(playerId, { kind: 'ice', payload: event.candidate.toJSON() });
    };
    peer.ontrack = event => {
      let audio = audioRef.current.get(playerId);
      if (!audio) {
        audio = document.createElement('audio');
        audio.autoplay = true;
        audio.setAttribute('playsinline', 'true');
        audioRef.current.set(playerId, audio);
      }
      audio.srcObject = event.streams[0];
      void audio.play().catch(() => setNeedsAudioTap(true));
    };
    peer.onconnectionstatechange = () => {
      switch (peer.connectionState) {
        case 'connected':
          // Cancel any pending reconnect — we recovered on our own
          clearReconnectTimer(playerId);
          setConnectedPeerCount(c => c + 1);
          break;
        case 'disconnected':
          // Transient — may recover by itself; wait before acting
          setConnectedPeerCount(c => Math.max(0, c - 1));
          scheduleReconnect(playerId);
          break;
        case 'failed':
          // Unrecoverable — reconnect immediately (timer fires after 0 ms)
          setConnectedPeerCount(c => Math.max(0, c - 1));
          clearReconnectTimer(playerId);
          closePeer(playerId);
          {
            const me = myIdRef.current;
            if (me && me.localeCompare(playerId) < 0 && joinedRef.current) {
              void startOfferRef.current(playerId);
            }
          }
          break;
        case 'closed':
          break;
      }
    };
    return peer;
  }, [clearReconnectTimer, closePeer, scheduleReconnect, sendSignal]);

  const startOffer = useCallback(async (playerId: string) => {
    if (!joinedRef.current || peersRef.current.has(playerId)) return;
    try {
      const peer = createPeer(playerId);
      const offer = await peer.createOffer();
      await peer.setLocalDescription(offer);
      sendSignal(playerId, { kind: 'offer', payload: offer });
    } catch {
      closePeer(playerId);
      setError('Could not start voice chat with one player.');
    }
  }, [closePeer, createPeer, sendSignal]);

  // Keep the ref in sync so scheduleReconnect can call startOffer
  useEffect(() => { startOfferRef.current = startOffer; }, [startOffer]);

  const handleSignal = useCallback(async (fromPlayerId: string, rawSignal: unknown) => {
    if (!joinedRef.current || !rawSignal || typeof rawSignal !== 'object') return;
    const signal = rawSignal as VoiceSignal;
    if (!['offer', 'answer', 'ice'].includes(signal.kind)) return;
    try {
      // An incoming offer during reconnect means the other side is initiating
      // a fresh peer — close our stale one first so createPeer makes a new one.
      if (signal.kind === 'offer' && peersRef.current.has(fromPlayerId)) {
        closePeer(fromPlayerId);
      }
      const peer = createPeer(fromPlayerId);
      if (signal.kind === 'offer') {
        await peer.setRemoteDescription(signal.payload as RTCSessionDescriptionInit);
        const answer = await peer.createAnswer();
        await peer.setLocalDescription(answer);
        sendSignal(fromPlayerId, { kind: 'answer', payload: answer });
      } else if (signal.kind === 'answer') {
        await peer.setRemoteDescription(signal.payload as RTCSessionDescriptionInit);
      } else {
        await peer.addIceCandidate(signal.payload as RTCIceCandidateInit);
      }
    } catch {
      setError('Could not connect voice chat with one player.');
    }
  }, [closePeer, createPeer, sendSignal]);

  useEffect(() => {
    setVoiceSignalHandler(handleSignal);
    return () => setVoiceSignalHandler(null);
  }, [handleSignal, setVoiceSignalHandler]);

  useEffect(() => {
    const handleVoiceReady = (otherPlayerId: string) => {
      if (!joinedRef.current || !myId || otherPlayerId === myId) return;
      // Exactly one browser starts the call, regardless of who enabled voice first.
      if (myId.localeCompare(otherPlayerId) < 0) void startOffer(otherPlayerId);
    };
    setVoiceReadyHandler(handleVoiceReady);
    return () => setVoiceReadyHandler(null);
  }, [myId, setVoiceReadyHandler, startOffer]);

  useEffect(() => {
    streamRef.current?.getAudioTracks().forEach(track => {
      track.enabled = !microphoneMuted && !mutedByHost;
    });
  }, [microphoneMuted, mutedByHost]);

  const joinVoice = useCallback(async () => {
    if (!enabled || !myId || joinedRef.current) return;
    try {
      if (!navigator.mediaDevices?.getUserMedia || typeof RTCPeerConnection === 'undefined') {
        setError('Voice chat needs a current browser over HTTPS.');
        return;
      }
      let iceServers = fallbackIceServers;
      try {
        const response = await fetch('/api/turn-credentials');
        if (response.ok) {
          const providerServers = await response.json() as RTCIceServer[];
          if (Array.isArray(providerServers) && providerServers.length > 0) {
            iceServers = providerServers;
          }
        }
      } catch {
        // Direct WebRTC with public STUN remains available if TURN is unavailable.
      }
      rtcConfigRef.current = { iceServers };

      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      streamRef.current = stream;
      joinedRef.current = true;
      setJoined(true);
      setError(null);
      setNeedsAudioTap(false);
      stream.getAudioTracks().forEach(track => { track.enabled = !mutedByHost; });
      const others = players.filter(player => player.id !== myId && player.connected && !player.eliminated);
      for (const other of others) {
        if (myId.localeCompare(other.id) < 0) await startOffer(other.id);
      }
      send({ type: 'voice_ready' });
    } catch {
      setError('Allow microphone access in your mobile browser, then tap Join Voice again.');
    }
  }, [enabled, mutedByHost, myId, players, send, startOffer]);

  const enableAudio = useCallback(() => {
    setNeedsAudioTap(false);
    audioRef.current.forEach(audio => {
      void audio.play().catch(() => setNeedsAudioTap(true));
    });
  }, []);

  const leaveVoice = useCallback(() => {
    joinedRef.current = false;
    setJoined(false);
    setConnectedPeerCount(0);
    // Clear all pending reconnect timers before closing peers
    reconnectTimersRef.current.forEach(timer => clearTimeout(timer));
    reconnectTimersRef.current.clear();
    peersRef.current.forEach((_peer, id) => closePeer(id));
    streamRef.current?.getTracks().forEach(track => track.stop());
    streamRef.current = null;
  }, [closePeer]);

  useEffect(() => () => leaveVoice(), [leaveVoice]);

  useEffect(() => {
    setVoiceSupported(
      typeof window !== 'undefined' &&
      Boolean(navigator.mediaDevices?.getUserMedia) &&
      typeof RTCPeerConnection !== 'undefined',
    );
  }, []);

  useEffect(() => {
    if (!joined || !myId) return;
    for (const player of players) {
      if (player.id === myId || player.connected) continue;
      closePeer(player.id);
    }
  }, [closePeer, joined, myId, players]);

  return {
    joined,
    microphoneMuted: microphoneMuted || mutedByHost,
    mutedByHost,
    error,
    voiceSupported,
    needsAudioTap,
    connectedPeerCount,
    enableAudio,
    joinVoice,
    leaveVoice,
    toggleMicrophone: () => setMicrophoneMuted(value => !value),
  };
}
