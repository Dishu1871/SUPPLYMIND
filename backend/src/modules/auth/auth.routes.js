import { Router } from "express";
import { randomUUID } from "node:crypto";
import bcrypt from "bcryptjs";
import { rateLimit } from "express-rate-limit";
import { pool } from "../../db/pool.js";
import { clearSessionCookie, requireAuth, setSessionCookie } from "../../auth/session.js";
import { loginSchema, registerSchema } from "./auth.schemas.js";

const router = Router();
const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 30,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: "Too many attempts. Please try again in a few minutes." },
});

function getValidationError(result) {
  return result.error.issues.map((issue) => issue.message).join(" ");
}

function publicUser(user) {
  return {
    id: user.id,
    fullName: user.fullName,
    email: user.email,
    organization: user.organization,
    businessType: user.organization.businessType,
    jobRole: user.jobRole,
  };
}

router.post("/register", authLimiter, async (request, response) => {
  const parsed = registerSchema.safeParse(request.body);
  if (!parsed.success) {
    return response.status(400).json({ error: getValidationError(parsed) });
  }

  const { fullName, email, password, businessType, businessName } = parsed.data;
  const passwordHash = await bcrypt.hash(password, 12);
  const slugBase = businessName
    .normalize("NFKD")
    .toLowerCase()
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "")
    .slice(0, 100);
  const slug = (slugBase || "business") + "-" + randomUUID().slice(0, 8);
  const client = await pool.connect();

  try {
    await client.query("BEGIN");
    const organizationResult = await client.query(
      "INSERT INTO organizations (name, slug, business_type) VALUES ($1, $2, $3) RETURNING id, name, business_type",
      [businessName, slug, businessType],
    );
    const organization = organizationResult.rows[0];
    const userResult = await client.query(
      "INSERT INTO users (full_name, email, password_hash) VALUES ($1, $2, $3) RETURNING id, full_name, email",
      [fullName, email, passwordHash],
    );
    const user = userResult.rows[0];
    await client.query(
      "INSERT INTO organization_memberships (organization_id, user_id, job_role) VALUES ($1, $2, 'OWNER')",
      [organization.id, user.id],
    );
    await client.query(
      "INSERT INTO audit_events (organization_id, actor_user_id, action, entity_type, entity_id) VALUES ($1, $2, 'ACCOUNT_REGISTERED', 'organization', $1)",
      [organization.id, user.id],
    );
    await client.query("COMMIT");

    setSessionCookie(response, user.id);
    return response.status(201).json({
      user: publicUser({
        id: user.id,
        fullName: user.full_name,
        email: user.email,
        organization: {
          id: organization.id,
          name: organization.name,
          businessType: organization.business_type,
        },
        jobRole: "OWNER",
      }),
    });
  } catch (error) {
    await client.query("ROLLBACK");
    if (error.code === "23505" && error.constraint === "users_email_key") {
      return response.status(409).json({ error: "An account with this email already exists. Sign in instead." });
    }
    throw error;
  } finally {
    client.release();
  }
});

router.post("/login", authLimiter, async (request, response) => {
  const parsed = loginSchema.safeParse(request.body);
  if (!parsed.success) {
    return response.status(400).json({ error: getValidationError(parsed) });
  }

  const { email, password } = parsed.data;
  const result = await pool.query([
    "SELECT u.id, u.full_name, u.email, u.password_hash, u.is_active,",
    "o.id AS organization_id, o.name AS organization_name,",
    "o.business_type, m.job_role",
    "FROM users u",
    "JOIN organization_memberships m ON m.user_id = u.id",
    "JOIN organizations o ON o.id = m.organization_id",
    "WHERE u.email = $1",
  ].join(" "), [email]);
  const row = result.rows[0];
  const passwordMatches = row ? await bcrypt.compare(password, row.password_hash) : false;

  if (!row || !row.is_active || !passwordMatches) {
    return response.status(401).json({ error: "Email or password is incorrect." });
  }

  await pool.query(
    "INSERT INTO audit_events (organization_id, actor_user_id, action, entity_type, entity_id) VALUES ($1, $2, 'ACCOUNT_SIGNED_IN', 'user', $2)",
    [row.organization_id, row.id],
  );
  setSessionCookie(response, row.id);
  return response.json({
    user: publicUser({
      id: row.id,
      fullName: row.full_name,
      email: row.email,
      organization: {
        id: row.organization_id,
        name: row.organization_name,
        businessType: row.business_type,
      },
      jobRole: row.job_role,
    }),
  });
});

router.get("/me", requireAuth, (request, response) => {
  response.json({ user: request.user });
});

router.post("/logout", requireAuth, async (request, response) => {
  await pool.query(
    "INSERT INTO audit_events (organization_id, actor_user_id, action, entity_type, entity_id) VALUES ($1, $2, 'ACCOUNT_SIGNED_OUT', 'user', $2)",
    [request.user.organization.id, request.user.id],
  );
  clearSessionCookie(response);
  response.status(204).end();
});

export default router;
