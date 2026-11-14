import { useEffect, useState } from "react";
import { ArrowRight, Boxes, ShieldCheck } from "lucide-react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { useAuth } from "../auth/AuthProvider.jsx";
import { api } from "../lib/api.js";
import { routeForBusinessType, BUSINESS_TYPE_DETAILS } from "../lib/role-routing.js";

const roleNames = {
  MANAGER: "Operations manager",
  INVENTORY: "Inventory staff",
  DISPATCH: "Dispatch staff",
  PROCUREMENT: "Procurement staff",
  WAREHOUSE: "Warehouse staff",
  SALES: "Retail order staff",
  BUYER: "Buyer",
  STAFF: "Retail staff",
};

export default function InvitationPage() {
  const { token } = useParams();
  const navigate = useNavigate();
  const { acceptInvitation } = useAuth();
  const [invitation, setInvitation] = useState(null);
  const [loading, setLoading] = useState(true);
  const [fullName, setFullName] = useState("");
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [error, setError] = useState("");
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    let active = true;
    api.getInvitation(token)
      .then((result) => { if (active) setInvitation(result.invitation); })
      .catch((requestError) => { if (active) setError(requestError.message); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [token]);

  async function handleSubmit(event) {
    event.preventDefault();
    setError("");
    if (password !== confirmPassword) {
      setError("The passwords do not match.");
      return;
    }
    setSubmitting(true);
    try {
      const user = await acceptInvitation(token, { fullName, password });
      navigate(routeForBusinessType(user.businessType), { replace: true });
    } catch (requestError) {
      setError(requestError.message);
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <main className="signup-page invite-accept-page">
      <header className="signup-header">
        <Link to="/login" className="brand-lockup" aria-label="SUPPLYMIND sign in">
          <span className="brand-mark"><Boxes size={20} strokeWidth={2.2} /></span>
          <span>SUPPLY<span className="brand-light">MIND</span></span>
        </Link>
      </header>
      <section className="invite-accept-card">
        <span className="invite-shield"><ShieldCheck size={23} /></span>
        <span className="eyebrow">TEAM WORKSPACE INVITATION</span>
        {loading ? (
          <><h1>Checking your invitation</h1><p className="invite-intro">Please wait while SUPPLYMIND confirms the invitation details.</p></>
        ) : invitation ? (
          <>
            <h1>Join {invitation.businessName}</h1>
            <p className="invite-intro">You’ve been invited to join the {BUSINESS_TYPE_DETAILS[invitation.businessType].label.toLowerCase()} workspace.</p>
            <div className="invite-details">
              <span><small>INVITED EMAIL</small><strong>{invitation.email}</strong></span>
              <span><small>WORKSPACE ROLE</small><strong>{roleNames[invitation.jobRole] || invitation.jobRole}</strong></span>
            </div>
            <form className="invite-accept-form" onSubmit={handleSubmit}>
              <div className="form-field">
                <label htmlFor="invite-full-name">Your name</label>
                <input id="invite-full-name" autoComplete="name" value={fullName} onChange={(event) => setFullName(event.target.value)} minLength={2} maxLength={100} required />
              </div>
              <div className="form-field">
                <label htmlFor="invite-password">Create a SUPPLYMIND password</label>
                <input id="invite-password" type="password" autoComplete="new-password" placeholder="At least 12 characters" value={password} onChange={(event) => setPassword(event.target.value)} minLength={12} maxLength={128} required />
              </div>
              <div className="form-field">
                <label htmlFor="invite-confirm-password">Confirm password</label>
                <input id="invite-confirm-password" type="password" autoComplete="new-password" value={confirmPassword} onChange={(event) => setConfirmPassword(event.target.value)} minLength={12} maxLength={128} required />
              </div>
              {error && <div className="form-alert" role="alert">{error}</div>}
              <button className="button button-primary button-full" type="submit" disabled={submitting}>
                {submitting ? "Joining workspace…" : "Accept invitation"}{!submitting && <ArrowRight size={17} />}
              </button>
              <p className="signup-footnote">This link is single-use. Your account will join the existing workspace; it will not create another business.</p>
            </form>
          </>
        ) : (
          <>
            <h1>Invitation unavailable</h1>
            <p className="invite-intro">{error || "This invitation is invalid, expired, or has already been used."}</p>
            <Link className="button button-primary invite-back-button" to="/login">Go to sign in</Link>
          </>
        )}
      </section>
    </main>
  );
}
