import { app } from "./app.js";
import { env } from "./config/env.js";
import { pool } from "./db/pool.js";

const server = app.listen(env.port, () => {
  console.log("SUPPLYMIND API listening on http://localhost:" + env.port);
});

async function shutDown(signal) {
  console.log(signal + " received. Closing SUPPLYMIND API.");
  server.close(async () => {
    await pool.end();
    process.exit(0);
  });
}

process.on("SIGINT", () => shutDown("SIGINT"));
process.on("SIGTERM", () => shutDown("SIGTERM"));
