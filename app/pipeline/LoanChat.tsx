"use client";
/**
 * The loan chat: a text-message style conversation between the partner (broker, processor) and the lender
 * (underwriter, account executive, lender ops, lock desk). Rules: lib/domain/chat.ts. Spec: specs/loan-chat.md.
 * Your side's messages are on the right, the other side's on the left. Messages about a condition carry its name.
 */
import { useEffect, useRef, useState } from "react";
import type { Loan } from "@/lib/los/types";
import type { LoanAction } from "@/lib/domain/actions";
import { CHAT_ROLES, MAX_CHAT, chatClosedReason, chatKey, chatOpenThrough, chatThread, type ChatRole, type ChatSide } from "@/lib/domain/chat";
import { fmt, toDate } from "@/lib/domain/calendar";
import type { useViewer } from "./viewer";

type Act = (a: LoanAction) => boolean;
type Viewer = ReturnType<typeof useViewer>;

/** Sandbox people for each role (synthetic). Sign-in replaces these later. The broker is the loan's LO. */
const SANDBOX_PEOPLE: Record<Exclude<ChatRole, "Broker">, string> = {
  Processor: "Jordan Lee", Underwriter: "Dana Whitfield", "Account executive": "Chris Avery", "Lender ops": "Taylor Brooks", "Lock desk": "Morgan Reyes",
};
export const viewerSide = (v: Viewer): ChatSide => (v.role === "uw" ? "lender" : "partner");

function when(iso: string) {
  const d = new Date(iso.length === 16 ? iso + ":00" : iso);
  return isNaN(+d) ? iso : d.toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
}

export default function LoanChat({ loan: l, viewer, act, go, today }: { loan: Loan; viewer: Viewer; act: Act; go: (tab: string) => void; today: Date }) {
  const side = viewerSide(viewer);
  const roles = CHAT_ROLES[side];
  const [role, setRole] = useState<ChatRole>(roles[0]);
  const [about, setAbout] = useState("");
  const [draft, setDraft] = useState("");
  const thread = chatThread(l);
  const end = useRef<HTMLDivElement>(null);
  const readOnly = chatClosedReason(l, today);          // closed-out loan past its 30 days
  const openThrough = chatOpenThrough(l);                // closed-out loan still within them
  const postAs = roles.includes(role as never) ? role : roles[0];

  // Opening the chat marks everything in it as seen for this viewer, and keeps the newest message in view.
  const keys = thread.map((m) => chatKey(l.id, m)).join("|");
  useEffect(() => {
    viewer.markSeen(keys ? keys.split("|") : []);
    end.current?.scrollIntoView({ block: "end" });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [keys]);

  const send = () => {
    const who = { role: postAs, name: postAs === "Broker" ? l.loanOfficer : SANDBOX_PEOPLE[postAs] };
    if (act({ type: "chat", text: draft, condId: about || undefined, who })) setDraft("");
  };

  return (
    <div className="chatbox">
      <div className="chathead">
        <h3>Chat</h3>
        <span className="muted">Brokers and processors ask; underwriting, your AE, lender ops and the lock desk answer. Stays open while underwriting has the file.</span>
      </div>
      <ol className="chat" aria-label="Loan chat" aria-live="polite">
        {thread.length === 0 && <li className="chatempty muted">No messages yet. Ask a question below.</li>}
        {thread.map((m) => (
          <li key={m.key} className={`bubble ${m.side === side ? "mine" : "theirs"} ${m.side}`}>
            <div className="bmeta"><b>{m.from}</b>{m.from !== m.role && <span>{m.role}</span>}<time dateTime={m.at}>{when(m.at)}</time></div>
            {m.condText && <button type="button" className="ctag" onClick={() => go("conditions")} title="Open conditions">Re: {m.condText}</button>}
            <div className="btext">{m.text}</div>
          </li>
        ))}
        <div ref={end} />
      </ol>
      {!readOnly && openThrough && (
        <p className="muted chatclosed">This loan was {l.side!.type.toLowerCase()} on {fmt(toDate(l.side!.date))}. The chat stays open through {fmt(toDate(openThrough))}, then becomes read-only.</p>
      )}
      {readOnly ? (
        <p className="muted chatclosed">{readOnly}</p>
      ) : (
        <form className="chatform" onSubmit={(e) => { e.preventDefault(); send(); }}>
          <div className="chatopts">
            <label>Posting as
              <select value={postAs} onChange={(e) => setRole(e.target.value as ChatRole)} aria-label="Posting as">
                {roles.map((r) => <option key={r} value={r}>{r === "Broker" ? `${l.loanOfficer} (Broker)` : `${SANDBOX_PEOPLE[r as Exclude<ChatRole, "Broker">]} (${r})`}</option>)}
              </select>
            </label>
            <label>About
              <select value={about} onChange={(e) => setAbout(e.target.value)} aria-label="About">
                <option value="">The whole loan</option>
                {l.conditions.map((c) => <option key={c.id} value={c.id}>Condition: {c.text.length > 60 ? c.text.slice(0, 60) + "…" : c.text}</option>)}
              </select>
            </label>
          </div>
          <div className="chatsend">
            <textarea value={draft} onChange={(e) => setDraft(e.target.value)} maxLength={MAX_CHAT} rows={2} aria-label="Message"
              placeholder={side === "partner" ? "Ask underwriting or your AE a question…" : "Reply to the broker…"}
              onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); send(); } }} />
            <button className="btn primary" type="submit" disabled={!draft.trim()}>Send</button>
          </div>
          <small className="muted">Enter sends · Shift+Enter for a new line · Never type a full SSN or account number (last 4 only).</small>
        </form>
      )}
    </div>
  );
}
