# 5 Cards

5 Cards is a real-time multiplayer card game for private rooms of up to six players. This export keeps the original React interface, Express API, WebSocket game server, PostgreSQL lobby persistence, and optional browser voice chat.

## Game features

- Create a room and invite players with a short room code.
- Play turn-based rounds with a standard deck and two jokers.
- Draw and discard cards, call Show, compare hands, and track cumulative scores.
- Eliminate players at the configured score limit, with host controls for the room and game.
- Rejoin active rooms after a connection drop; lobby details are restored after a server restart.
- Use optional peer-to-peer voice chat with microphone controls.

## Stack

- React, Vite, TypeScript, Tailwind CSS
- Express and WebSockets for the API and live game state
- PostgreSQL with Drizzle for lobby persistence
- WebRTC for optional voice chat

## Run locally

Use Node.js 24 and pnpm 12.26.0 (the project-pinned version).

1. Create a PostgreSQL database and set `DATABASE_URL` in the shell environment.
2. Install dependencies from the repository root:

   ```sh
   pnpm install --frozen-lockfile
   ```

3. Create the lobby table:

   ```sh
   pnpm run db:push
   ```

4. Build and start the single web service:

   ```sh
   pnpm run dev
   ```

The server listens on `PORT` when provided, or `5000` by default. The frontend, `/api` routes, and `/ws` multiplayer socket are served from the same origin. `pnpm run build` creates the frontend and backend production bundles; `pnpm run start` starts the backend and serves the built frontend.

## Configuration

Required:

- `DATABASE_URL`: PostgreSQL connection string. The server exits at startup without it.

Optional:

- `PORT`: HTTP port. Defaults to `5000`.
- `TURN_CREDENTIALS_URL` and `TURN_API_KEY`: credentials for a TURN provider. Without these, voice chat uses public STUN and may not connect through restrictive networks.

Set secrets in Google AI Studio's Settings / Secrets panel or in the hosting environment. Do not commit live credentials.

## Hosting notes

The game runs as one Node service so HTTP requests and WebSocket connections share an origin. Active room state lives in server memory; PostgreSQL stores lobby information for restart recovery. Run one server instance for consistent multiplayer state. Horizontal scaling requires moving active game state and socket coordination to a shared service.

Microphone access requires browser permission and HTTPS outside localhost. The app does not call the Gemini API; AI Studio is the destination environment for this existing codebase.

## Google AI Studio

AI Studio Build imports existing code from GitHub. See [GEMINI_AI_STUDIO_IMPORT.md](GEMINI_AI_STUDIO_IMPORT.md) for the import steps and the preservation prompt to give its coding agent.
