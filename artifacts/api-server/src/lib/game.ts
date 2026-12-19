export type Suit = "spades" | "hearts" | "diamonds" | "clubs" | "joker";
export type Rank =
  | "A"
  | "2"
  | "3"
  | "4"
  | "5"
  | "6"
  | "7"
  | "8"
  | "9"
  | "10"
  | "J"
  | "Q"
  | "K"
  | "Joker";

export interface Card {
  id: string; // e.g. "spades-A", "joker-1"
  suit: Suit;
  rank: Rank;
}

export function cardPoints(card: Card): number {
  if (card.rank === "Joker") return 0;
  if (card.rank === "A") return 1;
  if (["J", "Q", "K"].includes(card.rank)) return 10;
  return parseInt(card.rank, 10);
}

export function handPoints(hand: Card[]): number {
  return hand.reduce((sum, c) => sum + cardPoints(c), 0);
}

export function createDeck(): Card[] {
  const suits: Suit[] = ["spades", "hearts", "diamonds", "clubs"];
  const ranks: Rank[] = [
    "A", "2", "3", "4", "5", "6", "7", "8", "9", "10", "J", "Q", "K",
  ];
  const deck: Card[] = [];
  for (const suit of suits) {
    for (const rank of ranks) {
      deck.push({ id: `${suit}-${rank}`, suit, rank });
    }
  }
  // Add 2 jokers
  deck.push({ id: "joker-1", suit: "joker", rank: "Joker" });
  deck.push({ id: "joker-2", suit: "joker", rank: "Joker" });
  return deck;
}

// Fisher-Yates shuffle using Node's cryptographically-secure randomInt.
// crypto.randomInt(min, max) draws from the OS entropy pool (no modulo bias).
import { randomInt } from "crypto";

export function shuffleDeck(deck: Card[]): Card[] {
  const shuffled = [...deck];
  for (let i = shuffled.length - 1; i > 0; i--) {
    const j = randomInt(0, i + 1);          // uniform in [0, i]
    [shuffled[i], shuffled[j]] = [shuffled[j]!, shuffled[i]!];
  }
  return shuffled;
}
