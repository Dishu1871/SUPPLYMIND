import { useEffect, useState } from "react";
import { ArrowLeft, Check, Link2, LogOut, ShieldCheck, Warehouse } from "lucide-react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { useAuth } from "../auth/AuthProvider.jsx";
import { api } from "../lib/api.js";

export default function RetailerConnectionPage() {
  const { token } = useParams();
  const navigate = useNavigate();
  const returnTo = "/retailer-invitations/" + token;
  const { user, signOut } = useAuth();
  const [invitation, setInvitation] = useState(null);
  const [loading, setLoading] = useState(true);
  const [accepting, setAccepting] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    let active = true;
    api.getRetailerConnectionInvitation(token)
      .then((result) => { if (active) setInvitation(result.invitation); })
      .catch((requestError) => { if (active) setError(requestError.message); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [token]);

  async function acceptConnection() {
    setAccepting(true);
    setError("");
    try {
      const result = await api.acceptRetailerConnectionInvitation(token);
      navigate("/app/retailer/catalog", { replace: true, state: { connectionNotice: "Connected to " + result.connection.wholesaleName + ". You can now browse its products." } });
    } catch (requestError) {
      setError(requestError.message);
    } finally {
      setAccepting(false);
    }
  }

  async function switchAccount() {
    await signOut();
    navigate("/login", { replace: true, state: { returnTo } });
  }

  const canAccept = user?.businessType === "RETAILER" && ["OWNER", "BUYER"].includes(user.jobRole);

  return (
    <main className="invite-accept-page supplier-connect-page">
      <header className="signup-header"><Link to="/" className="brand-lockup"><span className="brand-mark"><Link2 size={18} /></span><span>SUPPLY<span className="brand-light">MIND</span></span></Link></header>
      <section className="invite-accept-card supplier-connect-card">
        <span className="invite-shield"><Warehouse size={21} /></span>
        <span className="eyebrow">WHOLESALE CONNECTION</span>
        <h1>Connect to a wholesaler</h1>
        {loading ? <p className="invite-intro">Checking this invitation…</p> : invitation ? <>
          <p className="invite-intro">The following Wholesale business invited your Retailer organization to connect.</p>
          <div className="invite-details"><span><small>WHOLESALER</small><strong>{invitation.wholesaleName}</strong></span><span><small>ACCESS AFTER ACCEPTING</small><strong>Browse its stock, submit orders, and follow deliveries</strong></span></div>
        </> : <p className="invite-intro">This invitation could not be used. It may have expired, been revoked, or already been accepted.</p>}

        {error && <div className="form-alert" role="alert">{error}</div>}
        {invitation && !user && <div className="connection-auth-note"><p>Sign in to your Retailer account. You’ll return to this invitation automatically after sign-in.</p><Link className="button button-primary invite-back-button" to="/login" state={{ returnTo }}>Go to sign in</Link></div>}
        {invitation && user && user.businessType !== "RETAILER" && <div className="connection-auth-note"><p>You’re signed in as a {user.businessType.toLowerCase()} user. Accept this invitation from a Retailer owner or buyer account.</p><button className="button button-secondary invite-back-button" type="button" onClick={switchAccount}><LogOut size={15} /> Sign out and switch account</button></div>}
        {invitation && user?.businessType === "RETAILER" && !canAccept && <div className="connection-auth-note"><p>Your Retailer role cannot connect a wholesaler. Ask the workspace owner or buyer to open this link.</p></div>}
        {invitation && canAccept && <button className="button button-primary invite-back-button" type="button" onClick={acceptConnection} disabled={accepting}><Check size={16} />{accepting ? "Connecting…" : "Accept connection"}</button>}
        {!invitation && <Link className="button button-secondary invite-back-button" to={user ? "/app/" + user.businessType.toLowerCase() : "/login"}><ArrowLeft size={15} />Back to SUPPLYMIND</Link>}
        <p className="signup-footnote">The connection shares the wholesaler’s available product and stock details, plus orders and shipment updates between the two businesses.</p>
      </section>
    </main>
  );
}
