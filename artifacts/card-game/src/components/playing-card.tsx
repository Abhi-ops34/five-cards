import React from 'react';
import { CardData } from '../hooks/use-game-socket';

interface PlayingCardProps {
  card?: CardData;
  faceDown?: boolean;
  selected?: boolean;
  onClick?: () => void;
  className?: string;
  isDeck?: boolean;
  isDiscard?: boolean;
  size?: 'sm' | 'md';
}

const suitSymbols: Record<string, string> = {
  hearts: '♥',
  diamonds: '♦',
  clubs: '♣',
  spades: '♠',
  joker: '★',
};

const suitColors: Record<string, string> = {
  hearts: 'text-red-600',
  diamonds: 'text-red-600',
  clubs: 'text-zinc-900',
  spades: 'text-zinc-900',
  joker: 'text-purple-600',
};

const sizeClasses = {
  sm: 'w-12 h-[68px]',
  md: 'w-16 h-24 sm:w-20 sm:h-28 md:w-24 md:h-36',
};

const centerTextSize = {
  sm: 'text-xl',
  md: 'text-3xl sm:text-4xl md:text-5xl',
};

const cornerTextSize = {
  sm: 'text-[10px]',
  md: 'text-sm sm:text-lg md:text-xl',
};

const cornerSuitSize = {
  sm: 'text-[9px]',
  md: 'text-xs sm:text-sm md:text-base',
};

export default function PlayingCard({ 
  card, 
  faceDown, 
  selected, 
  onClick, 
  className = '',
  isDeck,
  isDiscard,
  size = 'md',
}: PlayingCardProps) {

  const sizeClass = sizeClasses[size];

  if (faceDown || !card) {
    return (
      <div 
        onClick={onClick}
        className={`
          relative ${sizeClass}
          rounded-lg bg-red-800 border-2 border-white/20 
          shadow-lg flex items-center justify-center 
          bg-[radial-gradient(ellipse_at_center,_var(--tw-gradient-stops))] 
          from-red-700 to-red-950 card-shadow
          ${onClick ? 'cursor-pointer hover:-translate-y-2 transition-transform' : ''}
          ${isDeck ? 'hover:shadow-amber-500/30' : ''}
          ${className}
        `}
      >
        <div className="absolute inset-1 border-[1px] border-white/10 rounded" />
        <div className="absolute inset-2 border-[1px] border-white/10 rounded" />
        <div className="absolute inset-0 opacity-20 bg-[url('data:image/svg+xml;base64,PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIHdpZHRoPSI4IiBoZWlnaHQ9IjgiPgo8cmVjdCB3aWR0aD0iOCIgaGVpZ2h0PSI4IiBmaWxsPSIjZmZmIiBmaWxsLW9wYWNpdHk9IjAuMSIvPgo8cGF0aCBkPSJNMCAwTDggOFpNOCAwTDAgOFoiIHN0cm9rZT0iI2ZmZiIgc3Ryb2tlLW9wYWNpdHk9IjAuNSIgc3Ryb2tlLXdpZHRoPSIwLjUiLz4KPC9zdmc+')] mix-blend-overlay rounded-lg" />
      </div>
    );
  }

  // ── Joker card ────────────────────────────────────────────────────────────
  if (card.suit === 'joker') {
    return (
      <div
        onClick={onClick}
        className={`
          relative ${sizeClass}
          rounded-lg card-shadow select-none transition-all duration-200 border-2
          bg-white overflow-hidden
          ${selected ? 'border-purple-500 -translate-y-4 shadow-purple-400/40 shadow-xl' : 'border-purple-300'}
          ${onClick && !selected ? 'hover:-translate-y-2 cursor-pointer hover:shadow-2xl' : ''}
          ${className}
        `}
      >
        <div className="absolute inset-0 bg-gradient-to-br from-purple-100 via-pink-50 to-yellow-50 opacity-60" />
        <div className="absolute top-1 left-1 flex flex-col items-center leading-none">
          <span className={`${cornerTextSize[size]} font-black text-purple-600 leading-none`}>J</span>
          <span className={`${cornerTextSize[size]} font-black text-purple-600 leading-none`}>K</span>
          <span className="text-[7px] text-purple-400 font-bold leading-none mt-0.5">0pt</span>
        </div>
        <div className="absolute inset-0 flex flex-col items-center justify-center pointer-events-none">
          <span className={`${size === 'sm' ? 'text-lg' : 'text-2xl sm:text-3xl md:text-4xl'}`}>🃏</span>
        </div>
        <div className="absolute bottom-1 right-1 flex flex-col items-center rotate-180 leading-none">
          <span className={`${cornerTextSize[size]} font-black text-purple-600 leading-none`}>J</span>
          <span className={`${cornerTextSize[size]} font-black text-purple-600 leading-none`}>K</span>
          <span className="text-[7px] text-purple-400 font-bold leading-none mt-0.5">0pt</span>
        </div>
      </div>
    );
  }

  // ── Standard card ─────────────────────────────────────────────────────────
  return (
    <div
      onClick={onClick}
      className={`
        relative ${sizeClass}
        rounded-lg bg-white card-shadow 
        select-none transition-all duration-200 border-2
        ${selected ? 'border-primary -translate-y-4 shadow-primary/40 shadow-xl' : 'border-zinc-200'}
        ${onClick && !selected ? 'hover:-translate-y-2 cursor-pointer hover:shadow-2xl' : ''}
        ${isDiscard && onClick ? 'hover:border-primary hover:shadow-primary/20' : ''}
        ${suitColors[card.suit] ?? 'text-zinc-900'} 
        ${className}
      `}
    >
      <div className="absolute top-1 left-1.5 flex flex-col items-center">
        <span className={`${cornerTextSize[size]} font-bold leading-none font-sans`}>{card.rank}</span>
        <span className={`${cornerSuitSize[size]} leading-none mt-0.5`}>{suitSymbols[card.suit]}</span>
      </div>
      <div className="absolute inset-0 flex items-center justify-center opacity-80 pointer-events-none">
        <span className={centerTextSize[size]}>{suitSymbols[card.suit]}</span>
      </div>
      <div className="absolute bottom-1 right-1.5 flex flex-col items-center rotate-180">
        <span className={`${cornerTextSize[size]} font-bold leading-none font-sans`}>{card.rank}</span>
        <span className={`${cornerSuitSize[size]} leading-none mt-0.5`}>{suitSymbols[card.suit]}</span>
      </div>
    </div>
  );
}
