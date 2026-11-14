import { useCallback, useEffect, useState } from "react";
import { Check, Clipboard, MailPlus, ShieldCheck, UserRound, Users, X } from "lucide-react";
import { api } from "../lib/api.js";
import { BUSINESS_TYPE_DETAILS } from "../lib/role-routing.js";

const roleNames = {
  OWNER: "Owner",
  MANAGER: "Operations manager",
  INVENTORY: "Inventory staff",
  DISPATCH: "Dispatch staff",
  PROCUREMENT: "Procurement staff",
  WAREHOUSE: "Warehouse staff",
  SALES: "Retail order staff",
  BUYER: "Buyer",
  STAFF: "Retail staff",
};

function formatDate(value) {
  return new Intl.DateTimeFormat(undefined, { dateStyle: "medium" }).format(new Date(value));
}

export default function TeamPage() {
  const [team, setTeam] = useState(null);
  const [loading, setLoading] = useState(true);
  const [email, setEmail] = useState("");
  const [jobRole, setJobRole] = useState("");
  const [inviteLink, setInviteLink] = useState("");
  const [copied, setCopied] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [revokingId, setRevokingId] = useState("");
  const [updatingRoleId, setUpdatingRoleId] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  const loadTeam = useCallback(async () => {
    setError("");
    try {
      const result = await api.team();
      setTeam(result);
      setJobRole((current) => current || result.roleOptions[0]?.value || "");
    } catch (requestError) {
      setError(requestError.message);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { loadTeam(); }, [loadTeam]);

  async function handleInvite(event) {
    event.preventDefault();
    setError("");
    setNotice("");
    setInviteLink("");
    setCopied(false);
    setSubmitting(true);
    try {
      const result = await api.createTeamInvitation({ email, jobRole });
      setInviteLink(result.invitation.inviteUrl);
      setEmail("");
      setNotice("Invitation created. Copy the link and share it with this team member.");
      await loadTeam();
    } catch (requestError) {
      setError(requestError.message);
    } finally {
      setSubmitting(false);
    }
  }

  async function handleCopy() {
    try {
      await navigator.clipboard.writeText(inviteLink);
      setCopied(true);
    } catch {
      setNotice("Select and copy the invitation link below.");
    }
  }

  async function handleRevoke(invitationId) {
    setError("");
    setNotice("");
    setRevokingId(invitationId);
    try {
      await api.revokeTeamInvitation(invitationId);
      setNotice("Invitation revoked. Its link can no longer be used.");
      if (inviteLink) setInviteLink("");
      await loadTeam();
    } catch (requestError) {
      setError(requestError.message);
    } finally {
      setRevokingId("");
    }
  }

  async function handleRoleChange(memberId, nextRole) {
    setError("");
    setNotice("");
    setUpdatingRoleId(memberId);
    try {
      await api.updateTeamMemberRole(memberId, nextRole);
      setNotice("Member access updated.");
      await loadTeam();
    } catch (requestError) {
      setError(requestError.message);
    } finally {
      setUpdatingRoleId("");
    }
  }

  const businessLabel = team ? BUSINESS_TYPE_DETAILS[team.businessType].label : "business";

  return (
    <div className="team-page">
      <div className="dashboard-heading-row">
        <div>
          <div className="eyebrow">WORKSPACE ADMINISTRATION</div>
          <h1>Team &amp; access</h1>
          <p>Manage who can work in this {businessLabel.toLowerCase()} workspace.</p>
        </div>
        <span className="phase-pill"><ShieldCheck size={13} /> ACCESS CONTROL</span>
      </div>

      {error && <div className="form-alert team-alert" role="alert">{error}</div>}
      {notice && <div className="team-notice" role="status">{notice}</div>}

      {loading ? (
        <div className="team-loading">Loading workspace access…</div>
      ) : team ? (
        <>
          {team.canManage && (
            <section className="team-panel invite-panel">
              <div className="team-panel-heading">
                <span className="team-panel-icon"><MailPlus size={19} /></span>
                <div>
                  <h2>Invite a team member</h2>
                  <p>They’ll join this existing workspace with access based on their job role.</p>
                </div>
              </div>
              <form className="team-invite-form" onSubmit={handleInvite}>
                <div className="form-field">
                  <label htmlFor="invite-email">Team member email</label>
                  <input
                    id="invite-email"
                    type="email"
                    autoComplete="off"
                    placeholder="name@company.com"
                    value={email}
                    onChange={(event) => setEmail(event.target.value)}
                    required
                  />
                </div>
                <div className="form-field">
                  <label htmlFor="invite-role">Workspace role</label>
                  <select id="invite-role" value={jobRole} onChange={(event) => setJobRole(event.target.value)} required>
                    {team.roleOptions.map((role) => <option value={role.value} key={role.value}>{role.label}</option>)}
                  </select>
                </div>
                <button className="button button-primary team-invite-button" type="submit" disabled={submitting || !jobRole}>
                  <MailPlus size={16} /> {submitting ? "Creating…" : "Create invitation"}
                </button>
              </form>

              {team.roleOptions.length > 0 && jobRole && (
                <p className="role-description">
                  {team.roleOptions.find((role) => role.value === jobRole)?.description}
                </p>
              )}

              {inviteLink && (
                <div className="invite-link-card">
                  <div className="invite-link-copy">
                    <strong>Share this one-time link</strong>
                    <span>It expires in 7 days and can only be accepted once. Save it now; it won’t be shown again.</span>
                  </div>
                  <div className="invite-link-row">
                    <input aria-label="Invitation link" readOnly value={inviteLink} onFocus={(event) => event.target.select()} />
                    <button className="button button-secondary" type="button" onClick={handleCopy}>
                      {copied ? <Check size={16} /> : <Clipboard size={16} />}{copied ? "Copied" : "Copy link"}
                    </button>
                  </div>
                </div>
              )}
            </section>
          )}

          <section className="team-panel">
            <div className="team-panel-heading team-list-heading">
              <span className="team-panel-icon"><Users size={19} /></span>
              <div>
                <h2>Workspace members <span className="member-count">{team.members.length}</span></h2>
                  <p>People with active access to this workspace.</p>
              </div>
            </div>
            <div className="team-table-wrap">
              <table className="team-table">
                <thead><tr><th>Member</th><th>Role</th><th>Joined</th></tr></thead>
                <tbody>
                  {team.members.map((member) => (
                    <tr key={member.id}>
                      <td>
                        <div className="team-member-cell">
                          <span className="team-avatar"><UserRound size={16} /></span>
                          <span><strong>{member.fullName}</strong><small>{member.email}</small></span>
                        </div>
                      </td>
                      <td>
                        {team.canManage && member.jobRole !== "OWNER" ? (
                          <select
                            className="team-role-select"
                            aria-label={"Role for " + member.fullName}
                            value={member.jobRole}
                            disabled={updatingRoleId === member.id}
                            onChange={(event) => handleRoleChange(member.id, event.target.value)}
                          >
                            {team.roleOptions.map((role) => <option value={role.value} key={role.value}>{role.label}</option>)}
                          </select>
                        ) : (
                          <span className={"role-badge" + (member.jobRole === "OWNER" ? " owner-role" : "")}>{roleNames[member.jobRole] || member.jobRole}</span>
                        )}
                      </td>
                      <td className="team-date">{formatDate(member.joinedAt)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>

          {team.canManage && (
            <section className="team-panel pending-panel">
              <div className="team-panel-heading team-list-heading">
                <span className="team-panel-icon"><MailPlus size={19} /></span>
                <div>
                  <h2>Pending invitations <span className="member-count">{team.invitations.length}</span></h2>
                  <p>Invitations awaiting account setup. Share each link directly with the invited email owner.</p>
                </div>
              </div>
              {team.invitations.length === 0 ? (
                <div className="team-empty">There are no pending invitations.</div>
              ) : (
                <div className="pending-list">
                  {team.invitations.map((invitation) => (
                    <div className="pending-invitation" key={invitation.id}>
                      <div className="pending-person"><strong>{invitation.email}</strong><span>{roleNames[invitation.jobRole] || invitation.jobRole}</span></div>
                      <div className="pending-meta"><span>Expires {formatDate(invitation.expiresAt)}</span>
                        <button className="revoke-button" type="button" disabled={revokingId === invitation.id} onClick={() => handleRevoke(invitation.id)}>
                          <X size={14} /> {revokingId === invitation.id ? "Revoking…" : "Revoke"}
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </section>
          )}
        </>
      ) : null}
    </div>
  );
}
