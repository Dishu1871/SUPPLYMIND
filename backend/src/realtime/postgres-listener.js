import pg from "pg";
import { env } from "../config/env.js";
import { publishWorkspaceChange } from "./workspace-events.js";

const { Client } = pg;
const channelName = "supplymind_workspace_changes";
let listenerClient = null;
let retryTimer = null;
let retryDelayMs = 1_000;
let stopped = false;

function scheduleReconnect() {
  if (stopped || retryTimer) return;
  const delay = retryDelayMs;
  retryDelayMs = Math.min(retryDelayMs * 2, 30_000);
  retryTimer = setTimeout(() => {
    retryTimer = null;
    void connectListener();
  }, delay);
  retryTimer.unref?.();
}

async function connectListener() {
  if (stopped) return;
  const client = new Client({
    connectionString: env.databaseUrl,
    ssl: env.isProduction ? { rejectUnauthorized: true } : undefined,
    keepAlive: true,
  });
  client.on("notification", (message) => {
    if (message.channel !== channelName || !message.payload) return;
    try {
      const payload = JSON.parse(message.payload);
      if (payload.organizationId) publishWorkspaceChange(payload.organizationId);
    } catch {
      console.error("Ignored an invalid SUPPLYMIND workspace update notification.");
    }
  });
  client.on("error", (error) => {
    if (listenerClient !== client) return;
    listenerClient = null;
    console.error("SUPPLYMIND live update listener disconnected:", error.message);
    scheduleReconnect();
  });

  try {
    await client.connect();
    await client.query("LISTEN " + channelName);
    if (stopped) {
      await client.end();
      return;
    }
    listenerClient = client;
    retryDelayMs = 1_000;
    console.log("SUPPLYMIND live update listener connected.");
  } catch (error) {
    console.error("SUPPLYMIND live update listener could not connect:", error.message);
    await client.end().catch(() => {});
    scheduleReconnect();
  }
}

export function startPostgresWorkspaceListener() {
  stopped = false;
  void connectListener();
}

export async function stopPostgresWorkspaceListener() {
  stopped = true;
  if (retryTimer) clearTimeout(retryTimer);
  retryTimer = null;
  const client = listenerClient;
  listenerClient = null;
  if (client) await client.end().catch(() => {});
}
