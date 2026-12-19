import { Router } from "express";

const router = Router();

router.get("/turn-credentials", async (_req, res): Promise<void> => {
  const credentialsUrl = process.env["TURN_CREDENTIALS_URL"];
  const apiKey = process.env["TURN_API_KEY"];

  if (!credentialsUrl || !apiKey) {
    res.status(503).json({ error: "TURN credentials are not configured" });
    return;
  }

  try {
    const url = new URL(credentialsUrl);
    url.searchParams.set("apiKey", apiKey);
    const response = await fetch(url);

    if (!response.ok) {
      res.status(502).json({ error: "TURN provider rejected the credentials request" });
      return;
    }

    const iceServers: unknown = await response.json();
    if (!Array.isArray(iceServers)) {
      res.status(502).json({ error: "TURN provider returned an invalid response" });
      return;
    }

    res.json(iceServers);
  } catch {
    res.status(502).json({ error: "Unable to reach the TURN provider" });
  }
});

export default router;