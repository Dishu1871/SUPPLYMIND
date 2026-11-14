import { app } from "./app.js";
import { env } from "./config/env.js";
import { pool } from "./db/pool.js";
import { startPostgresWorkspaceListener, stopPostgresWorkspaceListener } from "./realtime/postgres-listener.js";
import { closeWorkspaceEventStreams } from "./realtime/workspace-events.js";

const server = app.listen(env.port, () => {
  console.log("SUPPLYMIND API listening on http://localhost:" + env.port);
});
startPostgresWorkspaceListener();

async function shutDown(signal) {
  console.log(signal + " received. Closing SUPPLYMIND API.");
  closeWorkspaceEventStreams();
  server.close(async () => {
    await stopPostgresWorkspaceListener();
    await pool.end();
    process.exit(0);
  });
}

process.on("SIGINT", () => shutDown("SIGINT"));
process.on("SIGTERM", () => shutDown("SIGTERM"));
