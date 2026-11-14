import { useState } from "react";
import { ArrowLeft, ArrowRight, Boxes, Factory, Store, Warehouse } from "lucide-react";
import { Link, useLocation, useNavigate } from "react-router-dom";
import { useAuth } from "../auth/AuthProvider.jsx";
import { BUSINESS_TYPE_DETAILS } from "../lib/role-routing.js";
import { routeForBusinessType } from "../lib/role-routing.js";
import { getConnectionInvitationReturnTo } from "../lib/auth-navigation.js";

const businessChoices = [
  { value: "MANUFACTURER", icon: Factory, label: "Manufacturer", detail: "Produce and supply products" },
  { value: "WHOLESALE", icon: Warehouse, label: "Wholesale", detail: "Source stock and supply retailers" },
  { value: "RETAILER", icon: Store, label: "Retailer", detail: "Browse products and place orders" },
];

export default function SignupPage() {
  const { signUp } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const [businessType, setBusinessType] = useState("");
  const [businessName, setBusinessName] = useState("");
  const [fullName, setFullName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [error, setError] = useState("");
  const [submitting, setSubmitting] = useState(false);

  async function handleSubmit(event) {
    event.preventDefault();
    setError("");
    if (!businessType) {
      setError("Choose the business type for this account.");
      return;
    }
    if (password !== confirmPassword) {
      setError("The passwords do not match.");
      return;
    }
    setSubmitting(true);
    try {
      const user = await signUp({ businessType, businessName, fullName, email, password });
      navigate(getConnectionInvitationReturnTo(location.state?.returnTo) || routeForBusinessType(user.businessType), { replace: true });
    } catch (requestError) {
      setError(requestError.message);
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <main className="signup-page">
      <header className="signup-header">
        <Link to="/" className="brand-lockup" aria-label="SUPPLYMIND home">
          <span className="brand-mark"><Boxes size={20} strokeWidth={2.2} /></span>
          <span>SUPPLY<span className="brand-light">MIND</span></span>
        </Link>
        <Link to="/login" state={{ returnTo: getConnectionInvitationReturnTo(location.state?.returnTo) }} className="header-signin">Already have an account? <strong>Sign in</strong></Link>
      </header>

      <section className="signup-shell">
        <Link to="/login" className="back-link"><ArrowLeft size={16} /> Back to sign in</Link>
        <div className="signup-title">
          <span className="eyebrow">GET STARTED</span>
          <h1>Create your workspace</h1>
          <p>Choose how your business operates on SUPPLYMIND.</p>
        </div>

        <form onSubmit={handleSubmit} className="signup-form">
          <fieldset className="business-picker">
            <legend>Choose one business type</legend>
            <div className="business-choice-grid">
              {businessChoices.map(({ value, icon: Icon, label, detail }) => (
                <button
                  className={"business-choice" + (businessType === value ? " selected" : "")}
                  key={value}
                  type="button"
                  aria-pressed={businessType === value}
                  onClick={() => setBusinessType(value)}
                >
                  <span className="business-choice-icon"><Icon size={20} /></span>
                  <span className="business-choice-copy"><strong>{label}</strong><small>{detail}</small></span>
                  <span className="choice-radio" aria-hidden="true" />
                </button>
              ))}
            </div>
            {businessType && (
              <p className="choice-note">
                This account will open the {BUSINESS_TYPE_DETAILS[businessType].label.toLowerCase()} workspace.
              </p>
            )}
          </fieldset>

          <div className="signup-field-grid">
            <div className="form-field form-field-wide">
              <label htmlFor="business-name">Business name</label>
              <input
                id="business-name"
                autoComplete="organization"
                placeholder="Your registered or trading name"
                value={businessName}
                onChange={(event) => setBusinessName(event.target.value)}
                minLength={2}
                maxLength={160}
                required
              />
            </div>
            <div className="form-field">
              <label htmlFor="full-name">Your name</label>
              <input
                id="full-name"
                autoComplete="name"
                placeholder="Full name"
                value={fullName}
                onChange={(event) => setFullName(event.target.value)}
                minLength={2}
                maxLength={100}
                required
              />
            </div>
            <div className="form-field">
              <label htmlFor="signup-email">Email address</label>
              <input
                id="signup-email"
                type="email"
                autoComplete="email"
                placeholder="you@company.com"
                value={email}
                onChange={(event) => setEmail(event.target.value)}
                required
              />
            </div>
            <div className="form-field">
              <label htmlFor="signup-password">Password</label>
              <input
                id="signup-password"
                type="password"
                autoComplete="new-password"
                placeholder="At least 12 characters"
                value={password}
                onChange={(event) => setPassword(event.target.value)}
                minLength={12}
                maxLength={128}
                required
              />
            </div>
            <div className="form-field">
              <label htmlFor="confirm-password">Confirm password</label>
              <input
                id="confirm-password"
                type="password"
                autoComplete="new-password"
                placeholder="Enter it again"
                value={confirmPassword}
                onChange={(event) => setConfirmPassword(event.target.value)}
                minLength={12}
                maxLength={128}
                required
              />
            </div>
          </div>

          {error && <div className="form-alert" role="alert">{error}</div>}
          <button className="button button-primary button-full" type="submit" disabled={submitting}>
            {submitting ? "Creating workspace…" : "Create account"}
            {!submitting && <ArrowRight size={17} />}
          </button>
          <p className="signup-footnote">
            Your first account becomes the owner of this business workspace. One email can register one business type.
            Create a password for SUPPLYMIND only; never enter your email provider password.
          </p>
        </form>
      </section>
    </main>
  );
}
