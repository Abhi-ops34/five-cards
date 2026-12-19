import http from "http";
import app from "./app";
import { logger } from "./lib/logger";
import { restoreLobbyRooms, setupWebSocket } from "./lib/gameManager";

const rawPort = process.env["PORT"] ?? "5000";

const port = Number(rawPort);

if (Number.isNaN(port) || port <= 0) {
  throw new Error(`Invalid PORT value: "${rawPort}"`);
}

const server = http.createServer(app);
setupWebSocket(server);

async function startServer(): Promise<void> {
  await restoreLobbyRooms();
  server.listen(port, (err?: Error) => {
    if (err) {
      logger.error({ err }, "Error listening on port");
      process.exit(1);
    }
    logger.info({ port }, "Server listening");
  });
}

startServer().catch((err: unknown) => {
  logger.error({ err }, "Failed to restore lobby rooms");
  process.exit(1);
});
