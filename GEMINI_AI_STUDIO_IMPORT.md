# Import 5 Cards into Google AI Studio

Google AI Studio Build currently imports existing code through GitHub. The ZIP alongside this project is a portable backup; to import into Build, first put this project folder in a GitHub repository.

## Import steps

1. Create a GitHub repository and upload the contents of this folder. Keep `package.json`, `pnpm-workspace.yaml`, and `pnpm-lock.yaml` at the repository root.
2. Open [Google AI Studio Build](https://aistudio.google.com/apps).
3. In the prompt box, open **Add files (+)** and choose **Import from GitHub**. Select the repository.
4. Add `DATABASE_URL` in AI Studio's server-side Secrets settings. The value must point to a reachable PostgreSQL database.
5. If you want voice chat to work across restrictive networks, also add `TURN_CREDENTIALS_URL` and `TURN_API_KEY` for your TURN provider.
6. Give the agent the preservation prompt below. Have it install with pnpm, build the workspace, and run the single server entry point. The app listens on `PORT` (default `5000`) and serves the frontend, `/api`, and `/ws` together.

## Preservation prompt

```text
This repository is the existing 5 Cards multiplayer game. Preserve its source code, card rules, game flow, visual design, and every current feature. Do not replace it with a new demo, a single-player mockup, or a Gemini-powered game. This app does not need Gemini API calls.

Keep the React/Vite frontend, Express API, WebSocket multiplayer server, PostgreSQL lobby persistence, and optional WebRTC voice chat working together on one origin. Use the existing pnpm workspace and lockfile. Install with pnpm, run `pnpm run db:push` against the configured DATABASE_URL when database setup is needed, run `pnpm run build`, then start with `pnpm run start` (or `pnpm run dev` to build and start).

The Node service must bind to the provided PORT (default 5000) and serve both the built frontend and backend routes, including the `/ws` WebSocket path. Do not remove or stub out multiplayer, persistence, voice chat, host controls, or scoring. If a platform constraint requires a code change, explain it first and make the smallest compatible change while keeping the existing behavior.
```

## Runtime requirements

- A reachable PostgreSQL database is required. AI Studio's server-side Node runtime does not automatically supply this project's `DATABASE_URL`.
- The application keeps active game state in a single server process. Use one instance for multiplayer sessions unless you add a shared state/socket layer.
- Microphone access needs HTTPS and user permission. TURN credentials are optional but improve peer connectivity.

See [Google's AI Studio Build documentation](https://ai.google.dev/gemini-api/docs/aistudio-build-mode) for current GitHub import and secret-management steps.
