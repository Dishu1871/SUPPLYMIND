import { useState } from "react";
import { ArrowRight, Boxes, LockKeyhole, Mail, ShieldCheck } from "lucide-react";
import { Link, useLocation, useNavigate } from "react-router-dom";
import { useAuth } from "../auth/AuthProvider.jsx";
import { routeForBusinessType } from "../lib/role-routing.js";
import { getConnectionInvitationReturnTo } from "../lib/auth-navigation.js";

export default function LoginPage() {
  const { signIn } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [submitting, setSubmitting] = useState(false);

  async function handleSubmit(event) {
    event.preventDefault();
    setError("");
    setSubmitting(true);
    try {
      const user = await signIn({ email, password });
      navigate(getConnectionInvitationReturnTo(location.state?.returnTo) || routeForBusinessType(user.businessType), { replace: true });
    } catch (requestError) {
      setError(requestError.message);
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <main className="auth-page">
      <section className="auth-intro">
        <Link to="/" className="brand-lockup" aria-label="SUPPLYMIND home">
          <span className="brand-mark"><Boxes size={21} strokeWidth={2.2} /></span>
          <span>SUPPLY<span className="brand-light">MIND</span></span>
        </Link>

        <div className="intro-copy">
          <span className="eyebrow"><span className="eyebrow-dot" /> SUPPLY CHAIN WORKSPACE</span>
          <h1>Keep every<br />business move<br /><span>connected.</span></h1>
          <p>
            One clear place to manage products, orders, stock, and deliveries across
            your supply chain.
          </p>
          <div className="intro-points">
            <div><span className="point-icon"><ShieldCheck size={16} /></span><span>Separate workspaces by business type</span></div>
            <div><span className="point-icon"><Boxes size={16} /></span><span>One shared flow from maker to retailer</span></div>
          </div>
        </div>
        <div className="intro-footer">SUPPLYMIND <span>·</span> Connected operations</div>
      </section>

      <section className="auth-content">
        <div className="auth-form-wrap">
          <div className="mobile-brand brand-lockup">
            <span className="brand-mark"><Boxes size={20} /></span>
            <span>SUPPLY<span className="brand-light">MIND</span></span>
          </div>
          <div className="form-heading">
            <span className="eyebrow">WELCOME BACK</span>
            <h2>Sign in to your account</h2>
            <p>Your business workspace is ready when you are.</p>
          </div>

          <form className="auth-form" onSubmit={handleSubmit}>
            <label className="field-label" htmlFor="login-email">Email address</label>
            <div className="input-wrap">
              <Mail size={18} aria-hidden="true" />
              <input
                id="login-email"
                type="email"
                autoComplete="email"
                placeholder="you@company.com"
                value={email}
                onChange={(event) => setEmail(event.target.value)}
                required
              />
            </div>

            <label className="field-label field-label-spaced" htmlFor="login-password">Password</label>
            <div className="input-wrap">
              <LockKeyhole size={18} aria-hidden="true" />
              <input
                id="login-password"
                type="password"
                autoComplete="current-password"
                placeholder="Enter your password"
                value={password}
                onChange={(event) => setPassword(event.target.value)}
                required
              />
            </div>

            {error && <div className="form-alert" role="alert">{error}</div>}
            <button className="button button-primary button-full" type="submit" disabled={submitting}>
              {submitting ? "Signing in…" : "Sign in"}
              {!submitting && <ArrowRight size={17} />}
            </button>
          </form>

          <div className="auth-switch">
            <span>New to SUPPLYMIND?</span>
            <Link to="/signup" state={{ returnTo: getConnectionInvitationReturnTo(location.state?.returnTo) }}>Create an account <ArrowRight size={15} /></Link>
          </div>

          <div className="secure-note"><LockKeyhole size={14} /> Your sign-in is protected</div>
        </div>
      </section>
    </main>
  );
}
