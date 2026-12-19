import { integer, jsonb, pgTable, text, timestamp } from "drizzle-orm/pg-core";

export type LobbyRoomPlayer = {
  id: string;
  name: string;
};

export const gameRoomsTable = pgTable("game_rooms", {
  roomId: text("room_id").primaryKey(),
  hostId: text("host_id").notNull(),
  hostName: text("host_name").notNull(),
  players: jsonb("players").$type<LobbyRoomPlayer[]>().notNull(),
  gamePhase: text("game_phase").notNull(),
  round: integer("round").notNull(),
  scoreLimit: integer("score_limit").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
});