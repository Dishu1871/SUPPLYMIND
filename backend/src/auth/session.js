import jwt from "jsonwebtoken";
import { env } from "../config/env.js";
import { pool } from "../db/pool.js";

export const sessionCookieName = "supplymind_session";
const sessionDurationSeconds = 60 * 60 * 8;

export function setSessionCookie(response, userId) {
  const token = jwt.sign({ sub: userId }, env.jwtSecret, {
    expiresIn: sessionDurationSeconds,
    issuer: "supplymind",
    audience: "supplymind-web",
  });

  response.cookie(sessionCookieName, token, {
    httpOnly: true,
    secure: env.isProduction,
    sameSite: "lax",
    path: "/",
    maxAge: sessionDurationSeconds * 1000,
  });
}

export function clearSessionCookie(response) {
  response.clearCookie(sessionCookieName, {
    httpOnly: true,
    secure: env.isProduction,
    sameSite: "lax",
    path: "/",
  });
}

export async function requireAuth(request, response, next) {
  const token = request.cookies?.[sessionCookieName];
  if (!token) {
    return response.status(401).json({ error: "Please sign in to continue." });
  }

  try {
    const claims = jwt.verify(token, env.jwtSecret, {
      issuer: "supplymind",
      audience: "supplymind-web",
    });
    const result = await pool.query([
      "SELECT u.id, u.full_name, u.email, u.is_active,",
      "o.id AS organization_id, o.name AS organization_name,",
      "o.business_type, m.job_role",
      "FROM users u",
      "JOIN organization_memberships m ON m.user_id = u.id",
      "JOIN organizations o ON o.id = m.organization_id",
      "WHERE u.id = $1",
    ].join(" "), [claims.sub]);

    const row = result.rows[0];
    if (!row || !row.is_active) {
      clearSessionCookie(response);
      return response.status(401).json({ error: "This account is not active." });
    }

    request.user = {
      id: row.id,
      fullName: row.full_name,
      email: row.email,
      organization: {
        id: row.organization_id,
        name: row.organization_name,
        businessType: row.business_type,
      },
      businessType: row.business_type,
      jobRole: row.job_role,
    };
    return next();
  } catch (error) {
    clearSessionCookie(response);
    if (error.name === "JsonWebTokenError" || error.name === "TokenExpiredError") {
      return response.status(401).json({ error: "Your session has expired. Please sign in again." });
    }
    return next(error);
  }
}
