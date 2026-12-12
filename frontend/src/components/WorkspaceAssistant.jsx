import { useEffect, useRef, useState } from "react";
import { ArrowUpRight, LoaderCircle, RotateCcw, Send, Sparkles, X } from "lucide-react";
import { Link } from "react-router-dom";
import { api } from "../lib/api.js";

const suggestedQuestions = {
  MANUFACTURER: [
    "Which products may need replenishment?",
    "Show my shipment exceptions.",
    "Give me a 30-day operations digest.",
  ],
  WHOLESALE: [
    "Which products may need replenishment?",
    "Show my shipment exceptions.",
    "Give me a 30-day operations digest.",
  ],
  RETAILER: [
    "Which products may need replenishment?",
    "Show my shipment exceptions.",
    "Give me a 30-day operations digest.",
  ],
};

function formatDate(value) {
  if (!value) return "";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  return new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" }).format(date);
}

export default function WorkspaceAssistant({ businessType }) {
  const [open, setOpen] = useState(false);
  const [status, setStatus] = useState(null);
  const [statusError, setStatusError] = useState("");
  const [messages, setMessages] = useState([]);
  const [question, setQuestion] = useState("");
  const [sending, setSending] = useState(false);
  const [error, setError] = useState("");
  const endRef = useRef(null);
  const inputRef = useRef(null);

  useEffect(() => {
    if (!open) return undefined;
    let active = true;
    setStatusError("");
    api.aiStatus()
      .then((result) => { if (active) setStatus(result); })
      .catch((requestError) => { if (active) setStatusError(requestError.message); });
    const focusTimer = window.setTimeout(() => inputRef.current?.focus(), 80);
    return () => {
      active = false;
      window.clearTimeout(focusTimer);
    };
  }, [open]);

  useEffect(() => {
    if (open && status?.enabled) inputRef.current?.focus();
  }, [open, status]);

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: "smooth", block: "end" });
  }, [messages, sending]);

  async function submitQuestion(value = question) {
    const cleanQuestion = value.trim();
    if (!cleanQuestion || sending || status?.enabled !== true) return;
    const history = messages.slice(-6).map(({ role, text }) => ({ role, text }));
    setMessages((current) => [...current, { role: "user", text: cleanQuestion }]);
    setQuestion("");
    setError("");
    setSending(true);
    try {
      const result = await api.askAssistant({ question: cleanQuestion, history });
      setMessages((current) => [...current, {
        role: "assistant",
        text: result.answer,
        sources: result.sources || [],
        contextUpdatedAt: result.contextUpdatedAt,
      }]);
    } catch (requestError) {
      setError(requestError.message);
    } finally {
      setSending(false);
      inputRef.current?.focus();
    }
  }

  function startNewChat() {
    setMessages([]);
    setQuestion("");
    setError("");
  }

  return (
    <div className="workspace-assistant-root">
      {open && <section className="assistant-panel" role="dialog" aria-modal="false" aria-labelledby="assistant-title">
        <header className="assistant-header">
          <span className="assistant-mark"><Sparkles size={17} /></span>
          <div className="assistant-heading">
            <strong id="assistant-title">Ask SupplyMind</strong>
            <small>Workspace assistant</small>
          </div>
          <div className="assistant-header-actions">
            <button className="assistant-icon-button" type="button" aria-label="Start a new chat" title="New chat" onClick={startNewChat} disabled={!messages.length && !question}>
              <RotateCcw size={16} />
            </button>
            <button className="assistant-icon-button" type="button" aria-label="Close assistant" onClick={() => setOpen(false)}>
              <X size={18} />
            </button>
          </div>
        </header>

        <div className="assistant-disclosure">
          Your question and limited workspace data are sent to Google Gemini. Replenishment insights use recent order or dispatch quantities; shipment exceptions use estimated dates and recorded updates; the digest uses up to 30 days of recent records and may include counterpart business names. Addresses, phone numbers, user identities, tracking references, free-text notes, and event locations are excluded. Avoid passwords or sensitive personal details, and verify important facts in the linked records.
        </div>

        <div className="assistant-conversation" aria-live="polite">
          {!messages.length && <div className="assistant-welcome">
            <span className="assistant-welcome-icon"><Sparkles size={20} /></span>
            <h3>What would you like to know?</h3>
            <p>I can explain stock demand, flag late or stalled shipments, and summarize your recent operations.</p>
            <div className="assistant-suggestions">
              {(suggestedQuestions[businessType] || []).map((suggestion) => (
                <button type="button" key={suggestion} onClick={() => submitQuestion(suggestion)} disabled={status?.enabled !== true || sending}>
                  {suggestion}<ArrowUpRight size={14} />
                </button>
              ))}
            </div>
          </div>}

          {messages.map((message, index) => <article className={`assistant-message assistant-message-${message.role}`} key={`${message.role}-${index}`}>
            <div className="assistant-message-label">{message.role === "user" ? "You" : "SupplyMind"}</div>
            <p>{message.text}</p>
            {message.sources?.length > 0 && <div className="assistant-sources">
              <small>Workspace records</small>
              <div>{message.sources.map((source) => (
                <Link key={source.id} to={source.href} onClick={() => setOpen(false)}>
                  {source.reference}<span>{source.status?.replaceAll("_", " ")}</span><ArrowUpRight size={12} />
                </Link>
              ))}</div>
            </div>}
            {message.contextUpdatedAt && <div className="assistant-timestamp">Workspace data checked {formatDate(message.contextUpdatedAt)}</div>}
          </article>)}

          {sending && <div className="assistant-thinking"><LoaderCircle size={15} /> Checking your workspace data…</div>}
          {error && <div className="assistant-error" role="alert">{error}</div>}
          <div ref={endRef} />
        </div>

        {status === null && !statusError && <div className="assistant-status-note"><LoaderCircle size={14} /> Connecting to the assistant…</div>}
        {statusError && <div className="assistant-status-note assistant-status-error" role="status">{statusError}</div>}
        {status?.enabled === false && <div className="assistant-status-note" role="status">
          The assistant has not been enabled for this SUPPLYMIND installation yet.
        </div>}

        <form className="assistant-composer" onSubmit={(event) => { event.preventDefault(); submitQuestion(); }}>
          <label className="sr-only" htmlFor="assistant-question">Ask about your workspace</label>
          <textarea
            id="assistant-question"
            ref={inputRef}
            value={question}
            onChange={(event) => setQuestion(event.target.value.slice(0, 800))}
            onKeyDown={(event) => {
              if (event.key === "Enter" && !event.shiftKey) {
                event.preventDefault();
                submitQuestion();
              }
            }}
            placeholder={status?.enabled ? "Ask about your workspace…" : "Assistant unavailable"}
            maxLength={800}
            rows={2}
            disabled={status?.enabled !== true || sending}
          />
          <button type="submit" aria-label="Send question" disabled={!question.trim() || status?.enabled !== true || sending}>
            {sending ? <LoaderCircle className="assistant-loading-icon" size={17} /> : <Send size={17} />}
          </button>
        </form>
        <div className="assistant-footer">Read-only answers · No orders or stock are changed</div>
      </section>}

      <button className={`assistant-launcher${open ? " assistant-launcher-open" : ""}`} type="button" onClick={() => setOpen((value) => !value)} aria-expanded={open} aria-label={open ? "Close SupplyMind assistant" : "Open SupplyMind assistant"}>
        {open ? <X size={19} /> : <><Sparkles size={18} /><span>Ask SupplyMind</span></>}
      </button>
    </div>
  );
}
