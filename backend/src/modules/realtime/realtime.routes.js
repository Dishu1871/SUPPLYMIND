import { Router } from "express";
import { hasPermission } from "../../auth/permissions.js";
import { requireAuth } from "../../auth/session.js";
import { subscribeToWorkspaceEvents } from "../../realtime/workspace-events.js";

const router = Router();
const streamPermissions = [
  "purchase_orders.read",
  "shipments.read",
  "orders.read",
  "retailer_orders.read",
  "inventory.read",
];

router.get("/events", requireAuth, (request, response) => {
  if (!streamPermissions.some((permission) => hasPermission(request.user, permission))) {
    return response.status(403).json({ error: "Your workspace role does not allow live order or shipment updates." });
  }

  response.status(200);
  response.set({
    "Content-Type": "text/event-stream; charset=utf-8",
    "Cache-Control": "no-cache, no-transform",
    Connection: "keep-alive",
    "X-Accel-Buffering": "no",
  });
  response.flushHeaders();
  response.write("retry: 3000\n\n");

  const unsubscribe = subscribeToWorkspaceEvents(request.user.organization.id, response);
  const heartbeat = setInterval(() => {
    if (!response.writableEnded && !response.destroyed) response.write(": keepalive\n\n");
  }, 25_000);
  heartbeat.unref?.();
  const refreshAuthentication = setTimeout(() => response.end(), 15 * 60_000);
  refreshAuthentication.unref?.();

  response.on("close", () => {
    clearInterval(heartbeat);
    clearTimeout(refreshAuthentication);
    unsubscribe();
  });
});

export default router;
