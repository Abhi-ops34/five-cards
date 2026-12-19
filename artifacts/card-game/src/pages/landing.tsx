import { useState, useEffect } from 'react';
import { useLocation } from 'wouter';
import { useCreateRoom, useJoinRoom } from '@workspace/api-client-react';

export default function Landing() {
  const [, setLocation] = useLocation();
  const [playerName, setPlayerName] = useState('');
  const [roomCode, setRoomCode] = useState('');
  const [mode, setMode] = useState<'create' | 'join'>('create');
  const [layoutMode, setLayoutMode] = useState<'mobile' | 'desktop'>(() => {
    const saved = localStorage.getItem('layoutMode');
    if (saved === 'mobile' || saved === 'desktop') return saved;
    return window.innerWidth < 768 ? 'mobile' : 'desktop';
  });

  const createRoom = useCreateRoom();
  const joinRoom = useJoinRoom();

  useEffect(() => {
    const savedName = localStorage.getItem('playerName');
    if (savedName) setPlayerName(savedName);
  }, []);

  const toggleLayout = () => {
    const next = layoutMode === 'mobile' ? 'desktop' : 'mobile';
    setLayoutMode(next);
    localStorage.setItem('layoutMode', next);
  };

  const handleCreate = (e: React.FormEvent) => {
    e.preventDefault();
    if (!playerName.trim()) return;
    localStorage.setItem('playerName', playerName);
    createRoom.mutate(
      { data: { playerName } },
      {
        onSuccess: (data) => {
          localStorage.setItem('playerId', data.playerId);
          localStorage.setItem('roomId', data.roomId);
          setLocation(`/room/${data.roomId}`);
        }
      }
    );
  };

  const handleJoin = (e: React.FormEvent) => {
    e.preventDefault();
    const normalizedRoomCode = roomCode.replace(/\s+/g, '').toUpperCase();
    if (!playerName.trim() || !normalizedRoomCode) return;
    localStorage.setItem('playerName', playerName);
    joinRoom.mutate(
      { roomId: normalizedRoomCode, data: { playerName } },
      {
        onSuccess: (data) => {
          localStorage.setItem('playerId', data.playerId);
          localStorage.setItem('roomId', data.roomId);
          setLocation(`/room/${data.roomId}`);
        },
        onError: (err: any) => {
          alert('Failed to join room. ' + (err.message || ''));
        }
      }
    );
  };

  return (
    <div className="min-h-screen w-full bg-felt flex items-center justify-center p-4 relative z-10">

      {/* Layout mode toggle — top right */}
      <button
        onClick={toggleLayout}
        title={`Switch to ${layoutMode === 'mobile' ? 'desktop' : 'mobile'} mode`}
        className="fixed top-4 right-4 z-50 flex items-center gap-1.5 px-3 py-1.5 bg-zinc-800/90 border border-white/10 rounded-full text-xs text-zinc-300 hover:text-white hover:border-primary/50 transition-all backdrop-blur-sm"
      >
        <span>{layoutMode === 'mobile' ? '📱' : '🖥️'}</span>
        <span className="uppercase tracking-wider font-semibold">{layoutMode}</span>
      </button>

      <div className="w-full max-w-md bg-zinc-900/80 backdrop-blur-md rounded-2xl border border-white/10 shadow-2xl p-8 relative z-20">
        
        <div className="text-center mb-10">
          <h1 className="text-6xl font-serif text-primary mb-2 drop-shadow-md tracking-tight font-bold italic">
            5 Cards
          </h1>
          <p className="text-zinc-300 font-sans text-sm tracking-wide">
            A strategy game of timing, risk, and reading the table.
          </p>
        </div>

        <div className="flex bg-zinc-800/50 p-1 rounded-lg mb-8 border border-white/5">
          <button
            onClick={() => setMode('create')}
            className={`flex-1 py-2 rounded-md text-sm font-medium transition-all ${
              mode === 'create' 
                ? 'bg-primary text-primary-foreground shadow-md' 
                : 'text-zinc-400 hover:text-zinc-200'
            }`}
          >
            New Game
          </button>
          <button
            onClick={() => setMode('join')}
            className={`flex-1 py-2 rounded-md text-sm font-medium transition-all ${
              mode === 'join' 
                ? 'bg-primary text-primary-foreground shadow-md' 
                : 'text-zinc-400 hover:text-zinc-200'
            }`}
          >
            Join Game
          </button>
        </div>

        {mode === 'create' ? (
          <form onSubmit={handleCreate} className="space-y-6">
            <div className="space-y-2">
              <label className="text-xs font-semibold text-zinc-400 uppercase tracking-wider">Your Name</label>
              <input
                type="text"
                autoFocus
                value={playerName}
                onChange={(e) => setPlayerName(e.target.value)}
                placeholder="Enter your name"
                className="w-full px-4 py-3 bg-zinc-950/50 border border-white/10 rounded-lg text-white placeholder-zinc-600 focus:outline-none focus:ring-2 focus:ring-primary focus:border-transparent transition-all"
                required
                maxLength={20}
              />
            </div>
            <button
              type="submit"
              disabled={createRoom.isPending || !playerName.trim()}
              className="w-full py-3.5 px-4 bg-primary hover:bg-primary/90 text-primary-foreground font-bold rounded-lg shadow-lg hover:shadow-primary/25 transition-all disabled:opacity-50 disabled:cursor-not-allowed uppercase tracking-widest text-sm"
            >
              {createRoom.isPending ? 'Creating...' : 'Create Room'}
            </button>
          </form>
        ) : (
          <form onSubmit={handleJoin} className="space-y-6">
            <div className="space-y-2">
              <label className="text-xs font-semibold text-zinc-400 uppercase tracking-wider">Your Name</label>
              <input
                type="text"
                value={playerName}
                onChange={(e) => setPlayerName(e.target.value)}
                placeholder="Enter your name"
                className="w-full px-4 py-3 bg-zinc-950/50 border border-white/10 rounded-lg text-white placeholder-zinc-600 focus:outline-none focus:ring-2 focus:ring-primary focus:border-transparent transition-all"
                required
                maxLength={20}
              />
            </div>
            <div className="space-y-2">
              <label className="text-xs font-semibold text-zinc-400 uppercase tracking-wider">Room Code</label>
              <input
                type="text"
                value={roomCode}
                onChange={(e) => setRoomCode(e.target.value)}
                placeholder="e.g. ABCD12"
                className="w-full px-4 py-3 bg-zinc-950/50 border border-white/10 rounded-lg text-white placeholder-zinc-600 focus:outline-none focus:ring-2 focus:ring-primary focus:border-transparent transition-all uppercase"
                required
              />
            </div>
            <button
              type="submit"
              disabled={joinRoom.isPending || !playerName.trim() || !roomCode.trim()}
              className="w-full py-3.5 px-4 bg-primary hover:bg-primary/90 text-primary-foreground font-bold rounded-lg shadow-lg hover:shadow-primary/25 transition-all disabled:opacity-50 disabled:cursor-not-allowed uppercase tracking-widest text-sm"
            >
              {joinRoom.isPending ? 'Joining...' : 'Join Room'}
            </button>
          </form>
        )}
      </div>
    </div>
  );
}
