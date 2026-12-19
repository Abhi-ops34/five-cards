import { useEffect, useState } from 'react';
import { useRoute, useLocation } from 'wouter';
import { useGameSocket, CardData } from '../hooks/use-game-socket';
import { useVoiceChat } from '../hooks/use-voice-chat';
import PlayingCard from '../components/playing-card';

const SCORE_PRESETS = [50, 100, 150, 200, 300];

// Points per card — mirrors server logic
function cardPoints(rank: string): number {
  if (rank === 'Joker') return 0;
  if (rank === 'A') return 1;
  if (['J', 'Q', 'K'].includes(rank)) return 10;
  return parseInt(rank, 10) || 0;
}
function handPoints(hand: CardData[]): number {
  return hand.reduce((s, c) => s + cardPoints(c.rank), 0);
}

export default function GameRoom() {
  const [, params] = useRoute('/room/:roomId');
  const [, setLocation] = useLocation();
  const roomId = params?.roomId;
  const playerId = localStorage.getItem('playerId');

  useEffect(() => {
    if (!playerId || !roomId) setLocation('/');
  }, [playerId, roomId, setLocation]);

  const { state, send, connected, error, removed, setVoiceSignalHandler, setVoiceReadyHandler } = useGameSocket(
    roomId,
    playerId || undefined,
    () => setLocation('/'),   // redirect home if the room no longer exists
  );
  const [selectedCards, setSelectedCards] = useState<string[]>([]);
  const [customLimit, setCustomLimit] = useState('');
  const [now, setNow] = useState(() => Date.now());
  const [layoutMode, setLayoutMode] = useState<'mobile' | 'desktop'>(() => {
    const saved = localStorage.getItem('layoutMode');
    if (saved === 'mobile' || saved === 'desktop') return saved;
    return window.innerWidth < 768 ? 'mobile' : 'desktop';
  });

  const isMobile = layoutMode === 'mobile';
  const voicePlayer = state?.players.find(player => player.id === state.myId);
  const voice = useVoiceChat(
    state?.players ?? [],
    state?.myId,
    state?.gamePhase === 'playing' || state?.gamePhase === 'show_result',
    voicePlayer?.voiceMutedByHost ?? false,
    send,
    setVoiceSignalHandler,
    setVoiceReadyHandler,
  );

  const toggleLayout = () => {
    const next = isMobile ? 'desktop' : 'mobile';
    setLayoutMode(next);
    localStorage.setItem('layoutMode', next);
  };

  useEffect(() => {
    setSelectedCards([]);
  }, [state?.turnPhase, state?.currentPlayerId]);

  useEffect(() => {
    if (!removed) return;
    localStorage.removeItem('playerId');
    localStorage.removeItem('playerName');
    setLocation('/');
  }, [removed, setLocation]);

  useEffect(() => {
    if (!state?.showDeadline) return;
    setNow(Date.now());
    const timer = window.setInterval(() => setNow(Date.now()), 100);
    return () => window.clearInterval(timer);
  }, [state?.showDeadline]);

  if (!state || !connected) {
    return (
      <div className="min-h-screen w-full bg-felt flex flex-col items-center justify-center p-4">
        <div className="w-16 h-16 border-4 border-primary/20 border-t-primary rounded-full animate-spin mb-4" />
        <h2 className="text-xl font-serif text-white/80">
          {!connected ? 'Connecting to table...' : 'Loading game...'}
        </h2>
      </div>
    );
  }

  const isMyTurn = state.currentPlayerId === state.myId;
  const amHost = state.hostId === state.myId;
  const me = state.players.find(p => p.id === state.myId);
  const amEliminated = me?.eliminated ?? false;
  const myHandPts = handPoints(state.myHand);
  const showSecondsRemaining = state.showDeadline
    ? Math.max(0, Math.ceil((state.showDeadline - now) / 1000))
    : 0;
  const canCallShow = !amEliminated && (
    state.openShowActive
      ? showSecondsRemaining > 0
      : isMyTurn && state.turnPhase === 'draw'
  );
  const canPlay = isMyTurn && !state.openShowActive;

  // ── Handlers ───────────────────────────────────────────────────────────────
  const handleStartGame = () => send({ type: 'start_game' });
  const handleNextRound = () => send({ type: 'next_round' });
  const handlePlayAgain = () => send({ type: 'play_again' });
  const handleRemovePlayer = (playerId: string, playerName: string) => {
    if (window.confirm(`Remove ${playerName} from the room?`)) {
      send({ type: 'remove_player', playerId });
    }
  };
  const handleEndGame = () => {
    if (window.confirm('End the game for everyone now?')) {
      send({ type: 'end_game' });
    }
  };
  const handleAddWaitingPlayer = (waitingPlayerId: string) => {
    send({ type: 'add_waiting_player', waitingPlayerId });
  };
  const handleReplaceWithWaitingPlayer = (waitingPlayerId: string, playerId: string, playerName: string) => {
    if (window.confirm(`Replace ${playerName} with the waiting player? ${playerName}'s score and cards will transfer.`)) {
      send({ type: 'replace_with_waiting_player', waitingPlayerId, targetPlayerId: playerId });
    }
  };
  const handleDrawDeck = () => { if (canPlay && state.turnPhase === 'draw') send({ type: 'draw_deck' }); };
  const handleDrawDiscard = () => { if (canPlay && state.turnPhase === 'draw' && state.discardTop) send({ type: 'draw_discard' }); };
  const handleCallShow = () => { if (canCallShow) send({ type: 'call_show' }); };
  const handleSetScoreLimit = (limit: number) => send({ type: 'set_score_limit', limit });
  const handleVoiceMute = (playerId: string, muted: boolean) => {
    send({ type: 'set_voice_mute', playerId, muted });
  };

  const toggleCardSelection = (cardId: string) => {
    if (!isMyTurn || state.turnPhase !== 'discard') return;
    setSelectedCards(prev => prev.includes(cardId) ? prev.filter(id => id !== cardId) : [...prev, cardId]);
  };
// TODO: add validation for discarding multiple cards (must be same rank)
  const handleDiscard = () => {
    if (!isMyTurn || state.turnPhase !== 'discard' || selectedCards.length === 0) return;
    if (state.pickedFromDiscardCardId && selectedCards.includes(state.pickedFromDiscardCardId)) return;
    if (selectedCards.length > 1) {
      const ranks = selectedCards.map(id => state.myHand.find(c => c.id === id)?.rank);
      if (!ranks.every(r => r === ranks[0])) return;
    }
    send({ type: 'discard_cards', cardIds: selectedCards });
  };

  const canDiscard = () => {
    if (selectedCards.length === 0) return false;
    if (state.pickedFromDiscardCardId && selectedCards.includes(state.pickedFromDiscardCardId)) return false;
    if (selectedCards.length > 1) {
      const ranks = selectedCards.map(id => state.myHand.find(c => c.id === id)?.rank);
      return ranks.every(r => r === ranks[0]);
    }
    return true;
  };

  const voiceControls = (
    <div className="flex items-center gap-1.5">
      {voice.needsAudioTap && (
        <button
          onClick={voice.enableAudio}
          className="min-h-10 touch-manipulation whitespace-nowrap px-3 py-2 text-[10px] font-bold uppercase tracking-wider text-primary bg-primary/15 border border-primary/40 rounded-lg"
        >
          Enable Audio
        </button>
      )}
      {!voice.joined ? (
        <button
          onClick={voice.joinVoice}
          disabled={!voice.voiceSupported || (state.gamePhase !== 'playing' && state.gamePhase !== 'show_result')}
          className="min-h-10 touch-manipulation whitespace-nowrap px-3 py-2 text-[10px] font-bold uppercase tracking-wider text-primary bg-primary/10 border border-primary/35 rounded-lg hover:bg-primary hover:text-primary-foreground disabled:opacity-40 disabled:cursor-not-allowed transition-colors"
        >
          Join Voice
        </button>
      ) : (
        <>
          <button
            onClick={voice.toggleMicrophone}
            className={`min-h-10 touch-manipulation whitespace-nowrap px-3 py-2 text-[10px] font-bold uppercase tracking-wider rounded-lg border transition-colors ${
              voice.microphoneMuted
                ? 'text-red-200 bg-red-950/60 border-red-700/70'
                : 'text-emerald-200 bg-emerald-950/50 border-emerald-700/60'
            }`}
          >
            {voice.microphoneMuted ? 'Mic Muted' : 'Mic On'}
          </button>
          <button
            onClick={voice.leaveVoice}
            className="min-h-10 touch-manipulation whitespace-nowrap px-3 py-2 text-[10px] font-bold uppercase tracking-wider text-zinc-300 bg-zinc-800 border border-zinc-700 rounded-lg hover:bg-zinc-700 transition-colors"
          >
            Leave Voice
          </button>
        </>
      )}
      {!voice.voiceSupported && <span className="max-w-40 text-[10px] text-red-300">Voice needs a current HTTPS browser</span>}
      {voice.error && <span className="max-w-48 text-[10px] text-red-300">{voice.error}</span>}
      {voice.joined && !voice.error && (
        <span className="whitespace-nowrap text-[10px] font-semibold text-zinc-300">
          {voice.connectedPeerCount > 0
            ? `Voice: ${voice.connectedPeerCount} connected`
            : 'Voice: waiting for players'}
        </span>
      )}
    </div>
  );

  if (state.isWaitingRoom) {
    return (
      <div className="min-h-screen w-full bg-felt flex items-center justify-center p-4">
        <div className="w-full max-w-lg bg-zinc-900/80 backdrop-blur-md rounded-2xl border border-white/10 shadow-2xl p-8 text-center">
          <div className="w-14 h-14 mx-auto mb-5 rounded-full bg-primary/15 border border-primary/30 flex items-center justify-center text-primary text-2xl font-serif">5</div>
          <p className="text-xs font-semibold uppercase tracking-[0.2em] text-primary mb-3">Room {state.roomId}</p>
          <h1 className="text-3xl font-serif text-white mb-3">You’re in the waiting room</h1>
          <p className="text-zinc-400 leading-relaxed">
            The game is already underway. The host can add you with the current average score, or replace an active player with you.
          </p>
          <div className="mt-7 flex items-center justify-center gap-2 text-xs text-zinc-500">
            <span className="w-2 h-2 rounded-full bg-primary animate-pulse" />
            Waiting for the host’s decision
          </div>
        </div>
      </div>
    );
  }

  // ── Layout toggle button (shared) ─────────────────────────────────────────
  const layoutToggle = (
    <button
      onClick={toggleLayout}
      title={`Switch to ${isMobile ? 'desktop' : 'mobile'} mode`}
      className="flex items-center gap-1 px-2.5 py-1 bg-zinc-800/80 border border-white/10 rounded-full text-[10px] text-zinc-400 hover:text-white hover:border-primary/40 transition-all"
    >
      <span>{isMobile ? '📱' : '🖥️'}</span>
      <span className="uppercase tracking-wider font-semibold">{layoutMode}</span>
    </button>
  );

  // ── Lobby ──────────────────────────────────────────────────────────────────
  if (state.gamePhase === 'lobby') {
    return (
      <div className="min-h-screen w-full bg-felt flex items-center justify-center p-4">
        <div className="fixed top-4 right-4 z-50">{layoutToggle}</div>
        <div className="w-full max-w-lg bg-zinc-900/80 backdrop-blur-md rounded-2xl border border-white/10 shadow-2xl p-8">
          <div className="flex justify-between items-start mb-8">
            <div>
              <h1 className="text-3xl font-serif text-primary mb-1">Room {state.roomId}</h1>
              <p className="text-zinc-400 text-sm">Waiting for players...</p>
            </div>
            <div className="px-3 py-1 bg-zinc-800 rounded-full text-xs font-mono text-zinc-300 border border-white/10">
              {state.players.length} / 6
            </div>
          </div>

          <div className="space-y-3 mb-8">
            {state.players.map(player => (
              <div key={player.id} className="flex items-center justify-between p-3 bg-white/5 rounded-lg border border-white/5">
                <div className="flex items-center gap-3">
                  <div className="w-8 h-8 rounded-full bg-zinc-700 flex items-center justify-center font-bold text-white text-sm">
                    {player.name.charAt(0).toUpperCase()}
                  </div>
                  <span className="text-white font-medium">{player.name}</span>
                  {player.id === state.hostId && <span className="text-[10px] uppercase tracking-wider text-primary bg-primary/10 px-2 py-0.5 rounded-sm">Host</span>}
                  {player.id === state.myId && <span className="text-[10px] uppercase tracking-wider text-zinc-400 bg-white/10 px-2 py-0.5 rounded-sm">You</span>}
                </div>
                <div className="flex items-center gap-2">
                  {!player.connected && <span className="text-xs text-red-400">Offline</span>}
                  {amHost && player.id !== state.myId && (
                    <button
                      onClick={() => handleRemovePlayer(player.id, player.name)}
                      className="px-2 py-1 text-[10px] font-semibold uppercase tracking-wider text-red-300 bg-red-950/40 border border-red-800/50 rounded hover:bg-red-900/60"
                    >
                      Remove
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>

          <div className="mb-6 p-4 bg-white/5 rounded-xl border border-white/10">
            <div className="flex items-center justify-between mb-3">
              <span className="text-sm font-semibold text-zinc-300 uppercase tracking-wider">Score Ceiling</span>
              <span className="text-primary font-mono font-bold text-lg">{state.scoreLimit} pts</span>
            </div>
            <p className="text-xs text-zinc-500 mb-3">Players are eliminated when they reach or exceed this score.</p>
            {amHost ? (
              <>
                <div className="flex gap-2 flex-wrap mb-3">
                  {SCORE_PRESETS.map(preset => (
                    <button key={preset} onClick={() => handleSetScoreLimit(preset)}
                      className={`px-3 py-1.5 rounded-lg text-sm font-bold border transition-all ${state.scoreLimit === preset ? 'bg-primary text-primary-foreground border-primary' : 'bg-zinc-800 text-zinc-300 border-zinc-700 hover:border-primary/50'}`}>
                      {preset}
                    </button>
                  ))}
                </div>
                <div className="flex gap-2">
                  <input type="number" min={10} max={1000} placeholder="Custom..." value={customLimit}
                    onChange={e => setCustomLimit(e.target.value)}
                    className="flex-1 bg-zinc-800 border border-zinc-700 rounded-lg px-3 py-1.5 text-sm text-white placeholder-zinc-600 focus:outline-none focus:border-primary" />
                  <button onClick={() => { const v = parseInt(customLimit, 10); if (v >= 10 && v <= 1000) { handleSetScoreLimit(v); setCustomLimit(''); } }}
                    className="px-4 py-1.5 bg-zinc-700 hover:bg-zinc-600 text-white text-sm font-semibold rounded-lg border border-zinc-600 transition-colors">
                    Set
                  </button>
                </div>
              </>
            ) : (
              <p className="text-xs text-zinc-500 italic">Only the host can change this.</p>
            )}
          </div>

          {amHost ? (
            <button onClick={handleStartGame} disabled={state.players.length < 2}
              className="w-full py-3 px-4 bg-primary hover:bg-primary/90 text-primary-foreground font-bold rounded-lg shadow-lg uppercase tracking-widest text-sm disabled:opacity-50">
              Start Game
            </button>
          ) : (
            <div className="w-full py-3 px-4 bg-white/5 text-center text-zinc-400 rounded-lg text-sm font-medium border border-white/10">
              Waiting for host to start...
            </div>
          )}
        </div>
      </div>
    );
  }

  // ── Game Over overlay ──────────────────────────────────────────────────────
  const gameOverOverlay = state.gamePhase === 'game_over' && (
    <div className="absolute inset-0 z-50 bg-black/85 backdrop-blur-sm flex items-center justify-center p-4 animate-in fade-in duration-300">
      <div className="bg-zinc-900 border border-white/10 p-8 rounded-2xl max-w-md w-full shadow-2xl text-center">
        <div className="text-6xl mb-4">🏆</div>
        <h2 className="text-4xl font-serif text-primary mb-2 italic">Game Over!</h2>
        {state.winnerId && (
          <p className="text-2xl font-bold text-white mb-1">
            {state.players.find(p => p.id === state.winnerId)?.name ?? 'Unknown'} wins!
          </p>
        )}
        <p className="text-zinc-400 text-sm mb-8">
          {state.gameEndReason === 'host_ended' ? 'The host ended the game.' : 'All other players were eliminated.'}
        </p>
        <div className="space-y-2 mb-8 text-left">
          {[...state.players].sort((a, b) => a.totalScore - b.totalScore).map((p, i) => (
            <div key={p.id} className={`flex items-center justify-between px-4 py-2 rounded-lg border ${p.id === state.winnerId ? 'bg-primary/20 border-primary text-white' : 'bg-white/5 border-white/5 text-zinc-400'}`}>
              <div className="flex items-center gap-3">
                <span className="text-xs font-mono text-zinc-500">#{i + 1}</span>
                <span className="font-semibold">{p.name}</span>
                {p.id === state.myId && <span className="text-xs text-zinc-500">(you)</span>}
              </div>
              <span className="font-mono font-bold">{p.totalScore} pts</span>
            </div>
          ))}
        </div>
        {amHost ? (
          <button onClick={handlePlayAgain} className="w-full py-3 px-4 bg-primary hover:bg-primary/90 text-primary-foreground font-bold rounded-lg shadow-lg uppercase tracking-widest text-sm">
            Return to Lobby
          </button>
        ) : (
          <div className="text-center text-zinc-500 text-sm uppercase tracking-wider font-semibold">Waiting for host to return to lobby...</div>
        )}
      </div>
    </div>
  );

  // ── Show Result overlay ────────────────────────────────────────────────────
  const showResultOverlay = state.gamePhase === 'show_result' && state.showResult && (
    <div className="absolute inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-center justify-center p-4 animate-in fade-in duration-300">
      <div className="bg-zinc-900 border border-white/10 p-6 rounded-2xl max-w-4xl w-full shadow-2xl flex flex-col max-h-[90vh]">
        <div className="text-center mb-4">
          <h2 className="text-3xl font-serif text-primary mb-1 italic">
            {state.showResult.callerWon ? 'Successful Show!' : 'Show Failed!'}
          </h2>
          <p className="text-zinc-300 text-sm">
            {state.players.find(p => p.id === state.showResult?.callerId)?.name} called Show.
            {!state.showResult.callerWon && ' They received a 50pt penalty.'}
          </p>
        </div>
        {state.showResult.newlyEliminatedIds.length > 0 && (
          <div className="mb-4 px-4 py-3 bg-red-900/40 border border-red-700/50 rounded-xl text-center">
            <span className="text-red-400 font-bold text-sm uppercase tracking-wider">
              💀 Eliminated: {state.showResult.newlyEliminatedIds.map(id => state.players.find(p => p.id === id)?.name).filter(Boolean).join(', ')}
            </span>
            <p className="text-red-400/60 text-xs mt-1">Reached the {state.scoreLimit}pt ceiling</p>
          </div>
        )}
        <div className="flex-1 overflow-y-auto no-scrollbar space-y-3 mb-4">
          {state.showResult.playerResults.map(res => {
            const added = state.showResult!.pointsAdded.find(p => p.playerId === res.playerId)?.points || 0;
            const isElim = state.showResult!.newlyEliminatedIds.includes(res.playerId);
            return (
              <div key={res.playerId} className={`p-4 rounded-xl border ${isElim ? 'bg-red-900/20 border-red-800/40' : 'bg-white/5 border-white/5'}`}>
                <div className="flex justify-between items-center mb-3">
                  <div className="flex items-center gap-2">
                    <span className="font-bold text-white">{res.playerName}</span>
                    {isElim && <span className="text-xs text-red-400 font-semibold">💀 Out</span>}
                  </div>
                  <div className="text-right">
                    <span className="text-sm text-zinc-400">Hand: {res.handPoints}</span>
                    <span className={`ml-3 font-mono font-bold ${added > 0 ? 'text-red-400' : 'text-green-400'}`}>+{added} pts</span>
                  </div>
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {res.hand.map((c: CardData, i: number) => (
                    <PlayingCard key={i} card={c} size="sm" />
                  ))}
                </div>
              </div>
            );
          })}
        </div>
        {amHost ? (
          <div className="flex gap-3">
            <button onClick={handleNextRound} className="flex-1 py-4 bg-primary hover:bg-primary/90 text-primary-foreground font-bold rounded-lg uppercase tracking-widest text-sm">
              Start Round {state.round + 1}
            </button>
            <button onClick={handleEndGame} className="px-5 py-4 bg-red-950/50 hover:bg-red-900/70 text-red-300 font-bold rounded-lg uppercase tracking-widest text-xs border border-red-800/60">
              End Game
            </button>
          </div>
        ) : (
          <div className="text-center text-zinc-500 text-sm uppercase tracking-wider font-semibold">Waiting for host...</div>
        )}
      </div>
    </div>
  );

  // ═══════════════════════════════════════════════════════════════════════════
  // MOBILE LAYOUT
  // ═══════════════════════════════════════════════════════════════════════════
  if (isMobile) {
    return (
      <div className="min-h-screen w-full bg-felt flex flex-col overflow-hidden relative">
        {gameOverOverlay}
        {showResultOverlay}

        {/* Mobile HUD — single compact bar */}
        <div className="flex items-center justify-between px-3 py-2 bg-black/50 border-b border-white/5 z-10">
          <div className="flex items-center gap-2">
            <span className="text-xs font-mono text-primary font-bold">{state.roomId}</span>
            <span className="text-zinc-600">·</span>
            <span className="text-xs text-amber-400 font-mono font-bold">⌀{state.scoreLimit}</span>
          </div>
          <div className="flex items-center gap-2">
            {error && <span className="text-xs text-red-400 font-semibold">{error}</span>}
             {amHost && (
               <button onClick={handleEndGame} className="px-2 py-1 text-[10px] font-bold uppercase tracking-wider text-red-300 bg-red-950/50 border border-red-800/60 rounded">
                 End Game
               </button>
             )}
            {layoutToggle}
          </div>
        </div>
        <div className="flex justify-center px-3 py-2 bg-black/25 border-b border-white/5 z-10 overflow-x-auto">
          {voiceControls}
        </div>

        {/* Opponents — compact avatar row */}
        <div className="flex justify-center gap-3 px-4 py-3 flex-wrap">
          {state.players.filter(p => p.id !== state.myId).map(player => (
            <div key={player.id} className={`flex flex-col items-center gap-1 transition-all ${player.eliminated ? 'opacity-40 grayscale' : ''}`}>
              <div className={`relative w-10 h-10 rounded-full flex items-center justify-center font-bold text-white text-sm border-2 transition-all ${
                player.eliminated ? 'bg-zinc-800 border-red-800/50' :
                player.isCurrentPlayer ? 'bg-primary/30 border-primary shadow-[0_0_12px_rgba(234,179,8,0.4)]' :
                'bg-zinc-700 border-zinc-600'
              }`}>
                {player.name.charAt(0).toUpperCase()}
                {/* Card count badge */}
                <span className="absolute -top-1.5 -right-1.5 w-4 h-4 rounded-full bg-zinc-900 border border-zinc-700 text-[9px] font-bold text-zinc-300 flex items-center justify-center">
                  {player.cardCount}
                </span>
              </div>
               <span className={`text-[10px] font-semibold max-w-[52px] truncate text-center ${player.eliminated ? 'text-red-400' : player.isCurrentPlayer ? 'text-primary' : 'text-zinc-400'}`}>
                {player.eliminated ? '💀' : ''}{player.name}
              </span>
              <span className="text-[9px] text-zinc-600 font-mono">{player.totalScore}pt</span>
               {amHost && !player.eliminated && (
                 <button onClick={() => handleRemovePlayer(player.id, player.name)} className="px-1.5 py-0.5 text-[8px] font-bold uppercase text-red-300 bg-red-950/50 border border-red-800/50 rounded">
                   Remove
                 </button>
               )}
                {amHost && player.id !== state.myId && !player.eliminated && (
                  <button
                    onClick={() => handleVoiceMute(player.id, !player.voiceMutedByHost)}
                    className={`px-1.5 py-0.5 text-[8px] font-bold uppercase rounded border ${
                      player.voiceMutedByHost
                        ? 'text-emerald-200 bg-emerald-950/50 border-emerald-700/60'
                        : 'text-amber-200 bg-amber-950/50 border-amber-700/60'
                    }`}
                  >
                    {player.voiceMutedByHost ? 'Unmute' : 'Mute voice'}
                  </button>
                )}
            </div>
          ))}
        </div>

        {amHost && state.waitingPlayers.length > 0 && (
          <div className="mx-4 mb-2 p-3 rounded-xl bg-primary/10 border border-primary/30">
            <p className="text-[10px] uppercase tracking-widest font-bold text-primary mb-2">Waiting room</p>
            {state.waitingPlayers.map(waiting => (
              <div key={waiting.id} className="flex items-center justify-between gap-2 py-1.5">
                <span className="text-sm font-semibold text-white">{waiting.name}</span>
                <div className="flex gap-1.5">
                  <button onClick={() => handleAddWaitingPlayer(waiting.id)} className="px-2 py-1 text-[9px] font-bold uppercase rounded border border-primary/50 bg-primary text-primary-foreground">Add</button>
                  {state.players.filter(player => player.id !== state.hostId && !player.eliminated).map(player => (
                    <button key={player.id} onClick={() => handleReplaceWithWaitingPlayer(waiting.id, player.id, player.name)} className="px-2 py-1 text-[9px] font-bold uppercase rounded border border-white/15 bg-zinc-800 text-zinc-200">Replace {player.name}</button>
                  ))}
                </div>
              </div>
            ))}
          </div>
        )}

        {/* Table centre — deck & discard */}
        <div className="flex justify-center items-center gap-10 py-2">
          {/* Discard */}
          <div className="flex flex-col items-center gap-1">
            {state.discardGroup.length > 1 ? (
              /* Fan — doubles / triples / quads */
              <div className="relative" style={{ width: `${48 + (state.discardGroup.length - 1) * 14}px`, height: '80px' }}>
                {state.discardGroup.map((card, i) => {
                  const isTop = i === state.discardGroup.length - 1;
                  const mid = (state.discardGroup.length - 1) / 2;
                  const rotate = (i - mid) * 10;
                  return (
                    <div key={card.id} className="absolute bottom-0" style={{ left: `${i * 14}px`, zIndex: i, transform: `rotate(${rotate}deg)`, transformOrigin: 'bottom center' }}>
                      <PlayingCard card={card} isDiscard={isTop} size="sm"
                        onClick={isTop ? handleDrawDiscard : undefined}
                        className={isTop && isMyTurn && state.turnPhase === 'draw' ? 'ring-2 ring-primary ring-offset-1 ring-offset-zinc-900' : ''} />
                    </div>
                  );
                })}
                <span className="absolute -top-1 right-0 w-4 h-4 rounded-full bg-amber-400 text-black text-[8px] font-black flex items-center justify-center z-20">×{state.discardGroup.length}</span>
              </div>
            ) : state.discardTop ? (
              <PlayingCard card={state.discardTop} isDiscard size="sm" onClick={handleDrawDiscard}
                className={isMyTurn && state.turnPhase === 'draw' ? 'ring-2 ring-primary ring-offset-2 ring-offset-zinc-900' : ''} />
            ) : (
              <div className="w-12 h-[68px] rounded-lg border-2 border-dashed border-white/20 flex items-center justify-center bg-black/20">
                <span className="text-white/20 text-[9px]">Empty</span>
              </div>
            )}
            <span className="text-[9px] text-zinc-500 uppercase tracking-wider font-semibold">Discard</span>
          </div>

          {/* Deck */}
          <div className="flex flex-col items-center gap-1">
            {state.deckSize > 0 ? (
              <div className={isMyTurn && state.turnPhase === 'draw' ? 'cursor-pointer' : ''} onClick={handleDrawDeck}>
                <PlayingCard faceDown isDeck size="sm"
                  className={isMyTurn && state.turnPhase === 'draw' ? 'ring-2 ring-primary ring-offset-2 ring-offset-zinc-900' : ''} />
              </div>
            ) : (
              <div className="w-12 h-[68px] rounded-lg border-2 border-dashed border-white/20 bg-black/20" />
            )}
            <span className="text-[9px] text-zinc-500 uppercase tracking-wider font-semibold">Deck ({state.deckSize})</span>
          </div>
        </div>

        {/* Status pill */}
        <div className="flex justify-center px-4 py-1">
          {amEliminated ? (
            <div className="text-xs text-red-400 font-bold uppercase tracking-widest px-4 py-1.5 rounded-full bg-red-900/30 border border-red-800/50">
              You've been eliminated
            </div>
           ) : state.openShowActive ? (
             <div className="text-xs text-amber-300 font-bold uppercase tracking-widest px-4 py-1.5 rounded-full bg-amber-900/30 border border-amber-500/40">
               Open Show — anyone can call · {showSecondsRemaining}s
             </div>
           ) : !isMyTurn ? (
            <div className="text-xs text-zinc-400 font-semibold uppercase tracking-wider px-4 py-1.5 rounded-full bg-black/40 border border-white/5">
               Waiting for {state.players.find(p => p.id === state.currentPlayerId)?.name}…
            </div>
          ) : (
             <div className="animate-pulse text-xs text-primary font-bold uppercase tracking-widest px-4 py-1.5 rounded-full bg-primary/10 border border-primary/30">
               Your Turn — {state.turnPhase === 'draw' ? 'Draw' : 'Discard'}
            </div>
          )}
        </div>

        {/* My hand */}
        <div className="flex-1 flex flex-col justify-end pb-4">
          {!amEliminated ? (
            <>
              {/* My info row — small, private hand value */}
              <div className="flex items-center justify-between px-5 mb-2">
                <div className="flex items-center gap-2">
                  <span className="text-[10px] text-zinc-500 uppercase tracking-wider">Score</span>
                  <span className="text-xs font-mono text-white font-bold">{me?.totalScore ?? 0}<span className="text-zinc-600">/{state.scoreLimit}</span></span>
                </div>
                {/* Hand value — only visible to this player */}
                <div className="flex items-center gap-1.5">
                  <span className="text-[10px] text-zinc-500 uppercase tracking-wider">Hand</span>
                  <span className="text-xs font-mono font-bold text-amber-300">{myHandPts}pt</span>
                </div>
              </div>

              <div className="flex justify-center px-2">
                <div className="flex -space-x-5 hover:-space-x-2 transition-all duration-300 ease-out">
                  {state.myHand.map((card, i) => {
                    const isSelected = selectedCards.includes(card.id);
                    const isLocked = state.pickedFromDiscardCardId === card.id;
                    return (
                      <div key={card.id} className="transition-transform duration-300 origin-bottom active:scale-95"
                        style={{ zIndex: isSelected ? 40 : i }}>
                        <PlayingCard card={card} size="sm" selected={isSelected}
                          onClick={() => toggleCardSelection(card.id)}
                          className={`${!isMyTurn || state.turnPhase !== 'discard' ? 'pointer-events-none' : ''} ${isLocked ? 'opacity-60 ring-1 ring-zinc-500' : ''}`} />
                        {isLocked && (
                          <div className="absolute inset-0 flex items-end justify-center pb-0.5 pointer-events-none">
                            <span className="text-[8px] bg-zinc-900/80 text-zinc-400 px-1 rounded">hold</span>
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>

              {/* Mobile action buttons */}
              {!amEliminated && (
                <div className="flex gap-2 px-4 mt-3">
                  {canCallShow && (
                    <button onClick={handleCallShow}
                      className="flex-1 py-3.5 bg-gradient-to-r from-red-600 to-orange-600 text-white font-bold rounded-xl border border-red-400 uppercase tracking-wider text-sm shadow-lg active:scale-95 transition-transform">
                      {state.openShowActive ? 'Call Show' : 'Call Show'}
                      {state.openShowActive && <span className="font-mono"> ({showSecondsRemaining}s)</span>}
                    </button>
                  )}
                  {canPlay && state.turnPhase === 'discard' && (
                    <button onClick={handleDiscard} disabled={!canDiscard()}
                      className={`flex-1 py-3.5 font-bold rounded-xl uppercase tracking-wider text-sm transition-all active:scale-95 ${canDiscard() ? 'bg-primary text-primary-foreground shadow-lg' : 'bg-zinc-800 text-zinc-500 border border-zinc-700'}`}>
                      Discard{selectedCards.length > 0 ? ` (${selectedCards.length})` : ''}
                    </button>
                  )}
                </div>
              )}
            </>
          ) : (
            <div className="flex justify-center items-center flex-1">
              <p className="text-zinc-600 text-sm uppercase tracking-widest font-semibold">Spectating</p>
            </div>
          )}
        </div>
      </div>
    );
  }

  // ═══════════════════════════════════════════════════════════════════════════
  // DESKTOP LAYOUT
  // ═══════════════════════════════════════════════════════════════════════════
  return (
    <div className="min-h-screen w-full bg-felt flex flex-col justify-between overflow-hidden relative">
      {gameOverOverlay}
      {showResultOverlay}

      {/* Desktop HUD */}
      <div className="absolute top-0 left-0 right-0 p-4 flex justify-between items-start pointer-events-none z-10">
        <div className="bg-black/40 backdrop-blur-sm px-4 py-2 rounded-lg border border-white/10 pointer-events-auto">
          <div className="text-xs text-zinc-400 uppercase tracking-widest font-semibold mb-0.5">Room</div>
          <div className="text-lg font-mono text-primary font-bold">{state.roomId}</div>
        </div>
        <div className="flex items-center gap-3">
          <div className="bg-black/40 backdrop-blur-sm px-4 py-2 rounded-lg border border-white/10 text-center">
            <div className="text-xs text-zinc-400 uppercase tracking-widest font-semibold mb-0.5">Ceiling</div>
            <div className="text-lg font-mono text-amber-400 font-bold">{state.scoreLimit} pts</div>
          </div>
          <div className="pointer-events-auto">{layoutToggle}</div>
           {amHost && (
             <button onClick={handleEndGame} className="pointer-events-auto px-3 py-2 text-xs font-bold uppercase tracking-wider text-red-300 bg-red-950/50 border border-red-800/60 rounded-lg hover:bg-red-900/70">
               End Game
             </button>
           )}
           <div className="pointer-events-auto">{voiceControls}</div>
        </div>
        {error && (
          <div className="bg-red-500/90 text-white px-4 py-2 rounded-lg shadow-lg pointer-events-auto max-w-sm animate-in fade-in slide-in-from-top-4">
            {error}
          </div>
        )}
      </div>

      {/* Opponents */}
      <div className="flex-1 w-full pt-20 px-8 flex justify-center gap-6 sm:gap-12 flex-wrap content-start">
        {state.players.filter(p => p.id !== state.myId).map(player => (
          <div key={player.id} className={`flex flex-col items-center transition-all duration-300 ${player.eliminated ? 'opacity-40 grayscale' : player.isCurrentPlayer ? 'scale-110' : 'opacity-80'}`}>
            <div className={`relative mb-4 flex -space-x-8 sm:-space-x-12 ${player.isCurrentPlayer && !player.eliminated ? 'drop-shadow-[0_0_15px_rgba(234,179,8,0.4)]' : ''}`}>
              {Array.from({ length: Math.max(player.cardCount, 0) }).map((_, i) => (
                <PlayingCard key={i} faceDown className="transform -rotate-6 scale-75 sm:scale-90" />
              ))}
              {player.cardCount === 0 && !player.eliminated && (
                <div className="w-14 h-20 rounded-lg border-2 border-dashed border-white/20 flex items-center justify-center">
                  <span className="text-white/20 text-xs">—</span>
                </div>
              )}
            </div>
            <div className={`px-4 py-2 rounded-full border flex flex-col items-center backdrop-blur-md ${
              player.eliminated ? 'bg-red-900/30 border-red-800/50 text-red-400' :
              player.isCurrentPlayer ? 'bg-primary/20 border-primary text-white shadow-[0_0_20px_rgba(234,179,8,0.2)]' :
              'bg-black/40 border-white/10 text-zinc-300'
            }`}>
              <span className="font-bold text-sm">{player.name}</span>
               <span className="text-xs opacity-70">
                {player.eliminated ? '💀 Eliminated' : `Score: ${player.totalScore}`}
              </span>
               {amHost && !player.eliminated && (
                 <button onClick={() => handleRemovePlayer(player.id, player.name)} className="mt-1 px-2 py-0.5 text-[9px] font-bold uppercase text-red-300 bg-red-950/50 border border-red-800/50 rounded">
                   Remove
                 </button>
               )}
                {amHost && player.id !== state.myId && !player.eliminated && (
                  <button
                    onClick={() => handleVoiceMute(player.id, !player.voiceMutedByHost)}
                    className={`mt-1 px-2 py-0.5 text-[9px] font-bold uppercase rounded border ${
                      player.voiceMutedByHost
                        ? 'text-emerald-200 bg-emerald-950/50 border-emerald-700/60'
                        : 'text-amber-200 bg-amber-950/50 border-amber-700/60'
                    }`}
                  >
                    {player.voiceMutedByHost ? 'Unmute voice' : 'Mute voice'}
                  </button>
                )}
            </div>
          </div>
        ))}
      </div>

      {amHost && state.waitingPlayers.length > 0 && (
        <div className="absolute left-6 bottom-6 z-30 w-72 p-4 rounded-xl bg-zinc-950/85 backdrop-blur-md border border-primary/30 shadow-2xl">
          <p className="text-[10px] uppercase tracking-[0.2em] font-bold text-primary mb-3">Waiting room</p>
          <div className="space-y-3">
            {state.waitingPlayers.map(waiting => (
              <div key={waiting.id}>
                <p className="text-sm font-semibold text-white mb-2">{waiting.name}</p>
                <div className="flex flex-wrap gap-1.5">
                  <button onClick={() => handleAddWaitingPlayer(waiting.id)} className="px-2.5 py-1 text-[9px] font-bold uppercase rounded border border-primary/50 bg-primary text-primary-foreground">Add</button>
                  {state.players.filter(player => player.id !== state.hostId && !player.eliminated).map(player => (
                    <button key={player.id} onClick={() => handleReplaceWithWaitingPlayer(waiting.id, player.id, player.name)} className="px-2.5 py-1 text-[9px] font-bold uppercase rounded border border-white/15 bg-zinc-800 text-zinc-200 hover:bg-zinc-700">Replace {player.name}</button>
                  ))}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Table centre */}
      <div className="absolute top-1/2 left-1/2 transform -translate-x-1/2 -translate-y-1/2 flex items-center gap-10 sm:gap-16">
        <div className="relative flex flex-col items-center">
          {state.discardGroup.length > 1 ? (
            /* Fan — doubles / triples / quads */
            <div className="relative flex items-end" style={{ width: `${52 + (state.discardGroup.length - 1) * 22}px`, height: '96px' }}>
              {state.discardGroup.map((card, i) => {
                const isTop = i === state.discardGroup.length - 1;
                const rotate = (i - (state.discardGroup.length - 1) / 2) * 10;
                return (
                  <div key={card.id} className="absolute bottom-0" style={{ left: `${i * 22}px`, zIndex: i, transform: `rotate(${rotate}deg)`, transformOrigin: 'bottom center' }}>
                    <PlayingCard card={card} isDiscard={isTop}
                      onClick={isTop ? handleDrawDiscard : undefined}
                      className={isTop && canPlay && state.turnPhase === 'draw' ? 'ring-2 ring-primary ring-offset-2 ring-offset-zinc-900' : ''} />
                  </div>
                );
              })}
              <span className="absolute -top-2 -right-2 w-6 h-6 rounded-full bg-amber-400 text-black text-[10px] font-black flex items-center justify-center z-20">×{state.discardGroup.length}</span>
            </div>
          ) : state.discardTop ? (
            <PlayingCard card={state.discardTop} isDiscard onClick={handleDrawDiscard}
                className={canPlay && state.turnPhase === 'draw' ? 'ring-2 ring-primary ring-offset-4 ring-offset-zinc-900' : ''} />
          ) : (
            <div className="w-16 h-24 sm:w-20 sm:h-28 md:w-24 md:h-36 rounded-lg border-2 border-dashed border-white/20 flex items-center justify-center bg-black/20">
              <span className="text-white/20 text-xs uppercase tracking-widest font-semibold">Empty</span>
            </div>
          )}
          <span className="absolute -bottom-8 text-xs text-zinc-400 font-semibold tracking-wider uppercase bg-black/40 px-3 py-1 rounded-full border border-white/5">Discard</span>
        </div>

        <div className="relative flex flex-col items-center">
          {state.deckSize > 0 && (
            <div className={`-translate-y-4 ${canPlay && state.turnPhase === 'draw' ? 'cursor-pointer' : ''}`} onClick={handleDrawDeck}>
              <PlayingCard faceDown isDeck
                className={canPlay && state.turnPhase === 'draw' ? 'ring-2 ring-primary ring-offset-4 ring-offset-zinc-900' : ''} />
            </div>
          )}
          <span className="absolute -bottom-8 text-xs text-zinc-400 font-semibold tracking-wider uppercase bg-black/40 px-3 py-1 rounded-full border border-white/5">Deck ({state.deckSize})</span>
        </div>
      </div>

      {/* My area */}
      <div className={`relative z-20 transition-all duration-300 pb-8 px-4 sm:px-8 pt-16 ${isMyTurn && !amEliminated ? 'bg-gradient-to-t from-primary/10 to-transparent' : ''}`}>

        {/* Actions bar */}
        <div className="max-w-4xl mx-auto flex justify-between items-end mb-4 relative">

          {/* Score + private hand value */}
          <div className="flex flex-col gap-0.5">
            <div className="flex items-baseline gap-1.5">
              <span className="text-[10px] text-zinc-500 uppercase tracking-wider">Score</span>
              <span className="text-2xl font-mono text-white font-bold">{me?.totalScore ?? 0}</span>
              <span className="text-xs text-zinc-600 font-mono">/ {state.scoreLimit}</span>
            </div>
            <div className="w-24 h-1 bg-zinc-800 rounded-full overflow-hidden">
              <div className={`h-full rounded-full transition-all duration-500 ${(me?.totalScore ?? 0) >= state.scoreLimit * 0.8 ? 'bg-red-500' : (me?.totalScore ?? 0) >= state.scoreLimit * 0.5 ? 'bg-amber-500' : 'bg-green-500'}`}
                style={{ width: `${Math.min(100, ((me?.totalScore ?? 0) / state.scoreLimit) * 100)}%` }} />
            </div>
            {/* Private hand value — only this player sees it */}
            {!amEliminated && (
              <div className="flex items-center gap-1 mt-0.5">
                <span className="text-[10px] text-zinc-600 uppercase tracking-wider">Hand</span>
                <span className="text-[11px] font-mono font-bold text-amber-300/80">{myHandPts}pt</span>
              </div>
            )}
          </div>

          {/* Status */}
          <div className="absolute left-1/2 -translate-x-1/2 flex items-center justify-center text-center">
            {amEliminated ? (
              <div className="text-red-400 font-bold uppercase tracking-widest px-6 py-2 rounded-full bg-red-900/30 border border-red-800/50">
                You've been eliminated
              </div>
            ) : state.openShowActive ? (
              <div className="text-amber-300 font-bold uppercase tracking-widest px-6 py-2 rounded-full bg-amber-900/30 border border-amber-500/40 backdrop-blur-md">
                Open Show — anyone can call · {showSecondsRemaining}s
              </div>
            ) : !isMyTurn ? (
              <div className="text-zinc-400 font-semibold uppercase tracking-wider px-6 py-2 rounded-full bg-black/40 border border-white/5 backdrop-blur-md">
                Waiting for {state.players.find(p => p.id === state.currentPlayerId)?.name}…
              </div>
            ) : (
              <div className="animate-pulse text-primary font-bold uppercase tracking-widest px-6 py-2 rounded-full bg-primary/10 border border-primary/30 backdrop-blur-md">
                Your Turn — {state.turnPhase === 'draw' ? 'Draw a card' : 'Discard'}
              </div>
            )}
          </div>

          {/* Action buttons */}
          <div className="flex gap-3">
            {canCallShow && (
              <button onClick={handleCallShow}
                className="px-6 py-3 bg-gradient-to-r from-red-600 to-orange-600 hover:from-red-500 hover:to-orange-500 text-white font-bold rounded-lg shadow-[0_0_20px_rgba(220,38,38,0.4)] border border-red-400 uppercase tracking-widest text-sm transition-all hover:-translate-y-1">
                Call Show{state.openShowActive && <span className="font-mono"> ({showSecondsRemaining}s)</span>}
              </button>
            )}
            {isMyTurn && !amEliminated && state.turnPhase === 'discard' && (
              <button onClick={handleDiscard} disabled={!canDiscard()}
                className={`px-8 py-3 font-bold rounded-lg uppercase tracking-widest text-sm transition-all ${canDiscard() ? 'bg-primary hover:bg-primary/90 text-primary-foreground shadow-lg hover:-translate-y-1' : 'bg-zinc-800 text-zinc-500 border border-zinc-700 cursor-not-allowed'}`}>
                Discard{selectedCards.length > 0 ? ` (${selectedCards.length})` : ''}
              </button>
            )}
          </div>
        </div>

        {/* Hand */}
        {!amEliminated ? (
          <div className="max-w-4xl mx-auto flex justify-center h-32 sm:h-40">
            <div className="flex -space-x-8 sm:-space-x-12 px-12 hover:space-x-1 sm:hover:-space-x-4 transition-all duration-300 ease-out">
              {state.myHand.map((card, i) => {
                const isSelected = selectedCards.includes(card.id);
                const isLocked = state.pickedFromDiscardCardId === card.id;
                return (
                  <div key={card.id} className="transition-transform duration-300 origin-bottom hover:-translate-y-5 hover:z-30"
                    style={{ zIndex: isSelected ? 40 : i }}>
                    <PlayingCard card={card} selected={isSelected}
                      onClick={() => toggleCardSelection(card.id)}
                      className={`${!isMyTurn || state.turnPhase !== 'discard' ? 'pointer-events-none' : ''} ${isLocked ? 'opacity-70 ring-1 ring-zinc-500 ring-offset-1 ring-offset-zinc-900' : ''}`} />
                  </div>
                );
              })}
            </div>
          </div>
        ) : (
          <div className="max-w-4xl mx-auto flex justify-center items-center h-32 sm:h-40">
            <p className="text-zinc-600 text-sm uppercase tracking-widest font-semibold">Spectating</p>
          </div>
        )}
      </div>
    </div>
  );
}
