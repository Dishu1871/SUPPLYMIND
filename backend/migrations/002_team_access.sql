ALTER TABLE organization_memberships
  DROP CONSTRAINT organization_memberships_job_role_check;

ALTER TABLE organization_memberships
  ADD CONSTRAINT organization_memberships_job_role_check
  CHECK (job_role IN (
    'OWNER', 'MANAGER', 'INVENTORY', 'DISPATCH',
    'PROCUREMENT', 'WAREHOUSE', 'SALES', 'BUYER', 'STAFF'
  ));

CREATE TABLE team_invitations (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  email TEXT NOT NULL CHECK (email = lower(email)),
  job_role TEXT NOT NULL CHECK (job_role IN (
    'MANAGER', 'INVENTORY', 'DISPATCH',
    'PROCUREMENT', 'WAREHOUSE', 'SALES', 'BUYER', 'STAFF'
  )),
  token_hash TEXT NOT NULL UNIQUE,
  invited_by UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  expires_at TIMESTAMPTZ NOT NULL,
  accepted_at TIMESTAMPTZ,
  revoked_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CHECK (accepted_at IS NULL OR revoked_at IS NULL)
);

CREATE INDEX team_invitations_organization_created_idx
  ON team_invitations (organization_id, created_at DESC);

CREATE UNIQUE INDEX team_invitations_pending_email_idx
  ON team_invitations (organization_id, email)
  WHERE accepted_at IS NULL AND revoked_at IS NULL;
