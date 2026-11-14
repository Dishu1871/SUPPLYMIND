import { createHash, randomBytes } from "node:crypto";
import { Router } from "express";
import bcrypt from "bcryptjs";
import { rateLimit } from "express-rate-limit";
import { pool } from "../../db/pool.js";
import { requireAuth, setSessionCookie } from "../../auth/session.js";
import { hasPermission, roleOptionsByBusinessType, requirePermission } from "../../auth/permissions.js";
import { env } from "../../config/env.js";
import { acceptInvitationSchema, createInvitationSchema, updateMemberRoleSchema } from "./team.schemas.js";

const router = Router();
const invitationLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 10,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: "Too many invitation attempts. Please try again later." },
});

function hashToken(token) {
  return createHash("sha256").update(token).digest("hex");
}

function validationError(result) {
  return result.error.issues.map((issue) => issue.message).join(" ");
}

function isRoleValidForBusiness(businessType, role) {
  return roleOptionsByBusinessType[businessType]?.some((option) => option.value === role) ?? false;
}

router.get("/team", requireAuth, requirePermission("team.read"), async (request, response) => {
  const organizationId = request.user.organization.id;
  const canManage = hasPermission(request.user, "team.manage");
  const [members, invitations] = await Promise.all([
    pool.query([
      "SELECT u.id, u.full_name, u.email, m.job_role, m.created_at AS joined_at",
      "FROM organization_memberships m JOIN users u ON u.id = m.user_id",
      "WHERE m.organization_id = $1 AND u.is_active = TRUE",
      "ORDER BY (m.job_role = 'OWNER') DESC, u.full_name ASC",
    ].join(" "), [organizationId]),
    canManage ? pool.query([
      "SELECT id, email, job_role, expires_at, created_at",
      "FROM team_invitations",
      "WHERE organization_id = $1 AND accepted_at IS NULL AND revoked_at IS NULL AND expires_at > NOW()",
      "ORDER BY created_at DESC",
    ].join(" "), [organizationId]) : Promise.resolve({ rows: [] }),
  ]);

  response.json({
    canManage,
    businessType: request.user.businessType,
    roleOptions: roleOptionsByBusinessType[request.user.businessType] ?? [],
    members: members.rows.map((row) => ({
      id: row.id,
      fullName: row.full_name,
      email: row.email,
      jobRole: row.job_role,
      joinedAt: row.joined_at,
    })),
    invitations: invitations.rows.map((row) => ({
      id: row.id,
      email: row.email,
      jobRole: row.job_role,
      expiresAt: row.expires_at,
      createdAt: row.created_at,
    })),
  });
});

router.post("/team/invitations", requireAuth, requirePermission("team.manage"), invitationLimiter, async (request, response) => {
  const parsed = createInvitationSchema.safeParse(request.body);
  if (!parsed.success) return response.status(400).json({ error: validationError(parsed) });

  const { email, jobRole } = parsed.data;
  if (!isRoleValidForBusiness(request.user.businessType, jobRole)) {
    return response.status(400).json({ error: "Choose a role that belongs to your business type." });
  }
  if (email === request.user.email) {
    return response.status(409).json({ error: "You already have owner access to this workspace." });
  }

  const existingUser = await pool.query("SELECT 1 FROM users WHERE email = $1", [email]);
  if (existingUser.rowCount > 0) {
    return response.status(409).json({ error: "This email already has a SUPPLYMIND account. Invitations require an unused email address." });
  }

  const rawToken = randomBytes(32).toString("base64url");
  const tokenHash = hashToken(rawToken);
  const expiresAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000);
  const organizationId = request.user.organization.id;
  let invitation;
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await client.query([
      "UPDATE team_invitations SET revoked_at = NOW()",
      "WHERE organization_id = $1 AND email = $2 AND accepted_at IS NULL AND revoked_at IS NULL AND expires_at <= NOW()",
    ].join(" "), [organizationId, email]);
    const result = await client.query([
      "INSERT INTO team_invitations (organization_id, email, job_role, token_hash, invited_by, expires_at)",
      "VALUES ($1, $2, $3, $4, $5, $6)",
      "RETURNING id, email, job_role, expires_at, created_at",
    ].join(" "), [organizationId, email, jobRole, tokenHash, request.user.id, expiresAt]);
    invitation = result.rows[0];
    await client.query([
      "INSERT INTO audit_events (organization_id, actor_user_id, action, entity_type, entity_id, details)",
      "VALUES ($1, $2, 'TEAM_INVITATION_CREATED', 'team_invitation', $3, $4::jsonb)",
    ].join(" "), [organizationId, request.user.id, invitation.id, JSON.stringify({ email, jobRole })]);
    await client.query("COMMIT");
  } catch (error) {
    await client.query("ROLLBACK");
    if (error.code === "23505") {
      return response.status(409).json({ error: "There is already a pending invitation for this email in your workspace." });
    }
    throw error;
  } finally {
    client.release();
  }

  response.status(201).json({
    invitation: {
      id: invitation.id,
      email: invitation.email,
      jobRole: invitation.job_role,
      expiresAt: invitation.expires_at,
      inviteUrl: env.frontendOrigin.replace(/\/$/, "") + "/join/" + rawToken,
    },
  });
});

router.patch("/team/members/:memberId/role", requireAuth, requirePermission("team.manage"), async (request, response) => {
  const parsed = updateMemberRoleSchema.safeParse(request.body);
  if (!parsed.success) return response.status(400).json({ error: validationError(parsed) });
  if (!isRoleValidForBusiness(request.user.businessType, parsed.data.jobRole)) {
    return response.status(400).json({ error: "Choose a role that belongs to your business type." });
  }
  if (request.params.memberId === request.user.id) {
    return response.status(409).json({ error: "The workspace owner cannot change their own role." });
  }

  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const currentResult = await client.query([
      "SELECT user_id, job_role FROM organization_memberships",
      "WHERE organization_id = $1 AND user_id = $2 FOR UPDATE",
    ].join(" "), [request.user.organization.id, request.params.memberId]);
    const current = currentResult.rows[0];
    if (!current) {
      await client.query("ROLLBACK");
      return response.status(404).json({ error: "That member was not found in this workspace." });
    }
    if (current.job_role === "OWNER") {
      await client.query("ROLLBACK");
      return response.status(409).json({ error: "Owner access cannot be changed here." });
    }
    await client.query(
      "UPDATE organization_memberships SET job_role = $1 WHERE organization_id = $2 AND user_id = $3",
      [parsed.data.jobRole, request.user.organization.id, request.params.memberId],
    );
    await client.query([
      "INSERT INTO audit_events (organization_id, actor_user_id, action, entity_type, entity_id, details)",
      "VALUES ($1, $2, 'TEAM_MEMBER_ROLE_UPDATED', 'user', $3, $4::jsonb)",
    ].join(" "), [request.user.organization.id, request.user.id, current.user_id, JSON.stringify({ fromRole: current.job_role, toRole: parsed.data.jobRole })]);
    await client.query("COMMIT");
    return response.json({ member: { id: current.user_id, jobRole: parsed.data.jobRole } });
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
});

router.delete("/team/invitations/:invitationId", requireAuth, requirePermission("team.manage"), async (request, response) => {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const result = await client.query([
      "UPDATE team_invitations SET revoked_at = NOW()",
      "WHERE id = $1 AND organization_id = $2 AND accepted_at IS NULL AND revoked_at IS NULL",
      "RETURNING id, email, job_role",
    ].join(" "), [request.params.invitationId, request.user.organization.id]);
    if (result.rowCount === 0) {
      await client.query("ROLLBACK");
      return response.status(404).json({ error: "That pending invitation was not found." });
    }
    const invitation = result.rows[0];
    await client.query([
      "INSERT INTO audit_events (organization_id, actor_user_id, action, entity_type, entity_id, details)",
      "VALUES ($1, $2, 'TEAM_INVITATION_REVOKED', 'team_invitation', $3, $4::jsonb)",
    ].join(" "), [request.user.organization.id, request.user.id, invitation.id, JSON.stringify({ email: invitation.email, jobRole: invitation.job_role })]);
    await client.query("COMMIT");
    return response.status(204).end();
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
});

router.get("/invitations/:token", invitationLimiter, async (request, response) => {
  const tokenHash = hashToken(request.params.token);
  const result = await pool.query([
    "SELECT i.email, i.job_role, i.expires_at, o.name AS organization_name, o.business_type",
    "FROM team_invitations i JOIN organizations o ON o.id = i.organization_id",
    "WHERE i.token_hash = $1 AND i.accepted_at IS NULL AND i.revoked_at IS NULL AND i.expires_at > NOW()",
  ].join(" "), [tokenHash]);
  if (!result.rows[0]) return response.status(404).json({ error: "This invitation is invalid, expired, or has already been used." });

  const invitation = result.rows[0];
  response.json({
    invitation: {
      email: invitation.email,
      jobRole: invitation.job_role,
      businessName: invitation.organization_name,
      businessType: invitation.business_type,
      expiresAt: invitation.expires_at,
    },
  });
});

router.post("/invitations/:token/accept", invitationLimiter, async (request, response) => {
  const parsed = acceptInvitationSchema.safeParse(request.body);
  if (!parsed.success) return response.status(400).json({ error: validationError(parsed) });

  const passwordHash = await bcrypt.hash(parsed.data.password, 12);
  const tokenHash = hashToken(request.params.token);
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const invitationResult = await client.query([
      "SELECT i.id, i.organization_id, i.email, i.job_role, o.business_type, o.name AS organization_name",
      "FROM team_invitations i JOIN organizations o ON o.id = i.organization_id",
      "WHERE i.token_hash = $1 AND i.accepted_at IS NULL AND i.revoked_at IS NULL AND i.expires_at > NOW()",
      "FOR UPDATE OF i",
    ].join(" "), [tokenHash]);
    const invitation = invitationResult.rows[0];
    if (!invitation) {
      await client.query("ROLLBACK");
      return response.status(404).json({ error: "This invitation is invalid, expired, or has already been used." });
    }

    const userResult = await client.query(
      "INSERT INTO users (full_name, email, password_hash) VALUES ($1, $2, $3) RETURNING id, full_name, email",
      [parsed.data.fullName, invitation.email, passwordHash],
    );
    const user = userResult.rows[0];
    await client.query(
      "INSERT INTO organization_memberships (organization_id, user_id, job_role) VALUES ($1, $2, $3)",
      [invitation.organization_id, user.id, invitation.job_role],
    );
    await client.query("UPDATE team_invitations SET accepted_at = NOW() WHERE id = $1", [invitation.id]);
    await client.query([
      "INSERT INTO audit_events (organization_id, actor_user_id, action, entity_type, entity_id, details)",
      "VALUES ($1, $2, 'TEAM_INVITATION_ACCEPTED', 'user', $2, $3::jsonb)",
    ].join(" "), [invitation.organization_id, user.id, JSON.stringify({ invitationId: invitation.id, jobRole: invitation.job_role })]);
    await client.query("COMMIT");

    setSessionCookie(response, user.id);
    return response.status(201).json({
      user: {
        id: user.id,
        fullName: user.full_name,
        email: user.email,
        organization: { id: invitation.organization_id, name: invitation.organization_name, businessType: invitation.business_type },
        businessType: invitation.business_type,
        jobRole: invitation.job_role,
      },
    });
  } catch (error) {
    await client.query("ROLLBACK");
    if (error.code === "23505" && error.constraint === "users_email_key") {
      return response.status(409).json({ error: "This email already has a SUPPLYMIND account. Ask the workspace owner to invite a different email." });
    }
    throw error;
  } finally {
    client.release();
  }
});

export default router;
