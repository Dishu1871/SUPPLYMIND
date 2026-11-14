import { useCallback, useEffect, useState } from "react";
import { Check, Clipboard, Factory, Link2, Plus, ShieldCheck, Users, X } from "lucide-react";
import { useAuth } from "../auth/AuthProvider.jsx";
import { api } from "../lib/api.js";

function formatDate(value) {
  return new Intl.DateTimeFormat(undefined, { dateStyle: "medium" }).format(new Date(value));
}

export default function ManufacturerPartnersPage() {
  const { user } = useAuth();
  const canManage = ["OWNER", "MANAGER"].includes(user.jobRole);
  const [partners, setPartners] = useState([]);
  const [invitations, setInvitations] = useState([]);
  const [loading, setLoading] = useState(true);
  const [creating, setCreating] = useState(false);
  const [revokingId, setRevokingId] = useState("");
  const [inviteUrl, setInviteUrl] = useState("");
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  const loadConnections = useCallback(async () => {
    setError("");
    try {
      const [partnerResult, invitationResult] = await Promise.all([
        api.manufacturerPartners(),
        api.manufacturerPartnerInvitations(),
      ]);
      setPartners(partnerResult.partners);
      setInvitations(invitationResult.invitations);
    } catch (requestError) {
      setError(requestError.message);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { loadConnections(); }, [loadConnections]);

  async function createInvitation() {
    setCreating(true);
    setError("");
    setNotice("");
    setInviteUrl("");
    setCopied(false);
    try {
      const result = await api.createManufacturerPartnerInvitation();
      setInviteUrl(result.invitation.inviteUrl);
      setNotice("Invitation created. Share this one-time link directly with the Wholesale business.");
      await loadConnections();
    } catch (requestError) {
      setError(requestError.message);
    } finally {
      setCreating(false);
    }
  }

  async function copyInvite() {
    try {
      await navigator.clipboard.writeText(inviteUrl);
      setCopied(true);
    } catch {
      setNotice("Select and copy the invitation link below.");
    }
  }

  async function revokeInvitation(id) {
    setRevokingId(id);
    setError("");
    setNotice("");
    try {
      await api.revokeManufacturerPartnerInvitation(id);
      setInviteUrl("");
      setNotice("Invitation revoked. That link can no longer connect a business.");
      await loadConnections();
    } catch (requestError) {
      setError(requestError.message);
    } finally {
      setRevokingId("");
    }
  }

  return (
    <div className="partner-page">
      <div className="dashboard-heading-row">
        <div>
          <div className="eyebrow">BUSINESS CONNECTIONS</div>
          <h1>Wholesale partners</h1>
          <p>Connect a Wholesale business before sharing your active product catalog with it.</p>
        </div>
        {canManage && <button className="button button-primary partner-create-button" type="button" onClick={createInvitation} disabled={creating}><Plus size={16} />{creating ? "Creating link…" : "Create invitation link"}</button>}
      </div>

      {error && <div className="form-alert manufacturer-alert" role="alert">{error}</div>}
      {notice && <div className="team-notice" role="status">{notice}</div>}

      {inviteUrl && <section className="team-panel connection-invite-card">
        <div className="team-panel-heading"><span className="team-panel-icon"><Link2 size={19} /></span><div><h2>Share this one-time link</h2><p>It expires in 7 days and can be accepted once by a Wholesale owner or manager.</p></div></div>
        <div className="invite-link-row"><input aria-label="Wholesale connection invitation link" readOnly value={inviteUrl} onFocus={(event) => event.target.select()} /><button className="button button-secondary" type="button" onClick={copyInvite}>{copied ? <Check size={16} /> : <Clipboard size={16} />}{copied ? "Copied" : "Copy link"}</button></div>
      </section>}

      <section className="team-panel">
        <div className="team-panel-heading team-list-heading"><span className="team-panel-icon"><Factory size={19} /></span><div><h2>Connected Wholesale businesses <span className="member-count">{loading ? "—" : partners.length}</span></h2><p>Only these businesses can browse your active product catalog.</p></div></div>
        {loading ? <div className="team-loading">Loading business connections…</div> : partners.length === 0 ? <div className="connection-empty"><span className="empty-state-icon"><Users size={21} /></span><h3>No Wholesale partners connected</h3><p>Create an invitation link and share it with a Wholesale owner or manager. The connection starts after they accept it.</p></div> : (
          <div className="connection-list">{partners.map((partner) => <div className="connection-row" key={partner.id}><span className="connection-avatar"><Factory size={16} /></span><span className="connection-main"><strong>{partner.wholesaleName}</strong><small>Connected {formatDate(partner.connectedAt)}</small></span><span className="connection-state"><span /> Connected</span></div>)}</div>
        )}
      </section>

      {canManage && <section className="team-panel">
        <div className="team-panel-heading team-list-heading"><span className="team-panel-icon"><ShieldCheck size={19} /></span><div><h2>Pending invitations <span className="member-count">{invitations.length}</span></h2><p>Links that have not been accepted or revoked.</p></div></div>
        {invitations.length === 0 ? <div className="team-empty">There are no pending Wholesale invitations.</div> : <div className="pending-list">{invitations.map((invitation) => <div className="pending-invitation" key={invitation.id}><div className="pending-person"><strong>Wholesale business invitation</strong><span>Created {formatDate(invitation.createdAt)}</span></div><div className="pending-meta"><span>Expires {formatDate(invitation.expiresAt)}</span><button className="revoke-button" type="button" disabled={revokingId === invitation.id} onClick={() => revokeInvitation(invitation.id)}><X size={14} />{revokingId === invitation.id ? "Revoking…" : "Revoke"}</button></div></div>)}</div>}
      </section>}
    </div>
  );
}
