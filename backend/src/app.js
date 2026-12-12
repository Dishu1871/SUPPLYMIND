import express from "express";
import cors from "cors";
import cookieParser from "cookie-parser";
import helmet from "helmet";
import { env } from "./config/env.js";
import authRoutes from "./modules/auth/auth.routes.js";
import teamRoutes from "./modules/team/team.routes.js";
import manufacturerRoutes from "./modules/manufacturer/manufacturer.routes.js";
import partnerRoutes from "./modules/partners/partners.routes.js";
import shipmentRoutes from "./modules/shipments/shipments.routes.js";
import warehouseRoutes from "./modules/warehouses/warehouses.routes.js";
import retailerOrderRoutes from "./modules/retailer-orders/retailer-orders.routes.js";
import workspaceRoutes from "./modules/workspace/workspace.routes.js";
import realtimeRoutes from "./modules/realtime/realtime.routes.js";
import aiRoutes from "./modules/ai/ai.routes.js";
import { pool } from "./db/pool.js";

export const app = express();

app.disable("x-powered-by");
app.use(helmet());
app.use(cors({ origin: env.frontendOrigin, credentials: true }));
app.use(express.json({ limit: "32kb" }));
app.use(cookieParser());

app.get("/api/v1/health", async (_request, response) => {
  await pool.query("SELECT 1");
  response.json({ status: "ok", service: "supplymind-api" });
});

app.use("/api/v1/auth", authRoutes);
app.use("/api/v1", realtimeRoutes);
app.use("/api/v1", teamRoutes);
app.use("/api/v1/workspace", workspaceRoutes);
app.use("/api/v1/ai", aiRoutes);
app.use("/api/v1/manufacturer", manufacturerRoutes);
app.use("/api/v1", partnerRoutes);
app.use("/api/v1", retailerOrderRoutes);
app.use("/api/v1", shipmentRoutes);
app.use("/api/v1", warehouseRoutes);

app.use((_request, response) => {
  response.status(404).json({ error: "The requested API endpoint was not found." });
});

app.use((error, _request, response, _next) => {
  console.error("API error:", error.message);
  if (response.headersSent) return;
  response.status(500).json({
    error: env.isProduction
      ? "Something went wrong. Please try again."
      : error.message || "Unexpected server error.",
  });
});
