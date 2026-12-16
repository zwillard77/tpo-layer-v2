"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import type { DocFolder, Loan, LoanDoc } from "@/lib/los/types";
import type { FileMeta, LoanAction } from "@/lib/domain/actions";
import { fmt, toDate } from "@/lib/domain/calendar";
import { ALLOWED_DOC, FOLDERS, MAX_FILE_MB, PREVIEWABLE, authorLabel, baseName, current, fmtSize, folderCounts, guessFolder, isNewFor, newWhy, reviewStatus, seenKey, sortedDocs, type ReviewStatus } from "@/lib/domain/docs";
import type { useViewer } from "./viewer";
type Viewer = ReturnType<typeof useViewer>;
import { forgetFile, loadVersion, saveFile } from "@/lib/los/docStore";

type Act = (a: LoanAction) => boolean;
export const ACCEPT = ".pdf,.jpg,.jpeg,.png,.tif,.tiff";

const when = (iso: string) => {
  const [d, t] = iso.split("T"), [h, m] = (t ?? "0:0").split(":").map(Number);
  return `${fmt(toDate(d))}${t ? `, ${h % 12 || 12}:${String(m).padStart(2, "0")} ${h < 12 ? "AM" : "PM"}` : ""}`;
};
export const fileProblem = (f: File) => (!ALLOWED_DOC.test(f.name) ? "Not a PDF, JPG, PNG or TIFF" : f.size > MAX_FILE_MB * 1024 * 1024 ? `Over ${MAX_FILE_MB} MB` : !f.size ? "Empty file" : "");

/** Save the bytes in this browser, then record the action. If the action is refused, the saved bytes are dropped. */
export async function uploadWith(loanId: string, f: File, act: Act, make: (meta?: FileMeta) => LoanAction): Promise<boolean> {
  if (fileProblem(f)) return act(make()); // let the rules explain what's wrong
  let meta: FileMeta | undefined;
  try { meta = await saveFile(loanId, f); } catch { meta = undefined; }
  const ok = act(make(meta));
  if (!ok && meta) forgetFile(meta.key);
  return ok;
}

interface Pending { file: File; name: string; folder: DocFolder; docId: string; problem: string }

export default function LoanDocuments({ loan: l, act, viewer, go }: { loan: Loan; act: Act; viewer: Viewer; go: (tab: string) => void }) {
  const [folder, setFolder] = useState<DocFolder | "all">("all");
  const [q, setQ] = useState("");
  const [show, setShow] = useState<"all" | "new" | ReviewStatus>("all");
  const [selId, setSelId] = useState<string | null>(null);
  const [verN, setVerN] = useState<number | null>(null);
  const [pending, setPending] = useState<Pending[]>([]);
  const [drag, setDrag] = useState(false);
  const pick = useRef<HTMLInputElement>(null);

  const counts = folderCounts(l);
  const words = q.toLowerCase().split(/\s+/).filter(Boolean);
  const isNew = (d: LoanDoc) => isNewFor(viewer.role, l.id, d, viewer.seen);
  const nNew = l.docs.filter(isNew).length, nAwait = l.docs.filter((d) => reviewStatus(d) === "Awaiting review").length, nRej = l.docs.filter((d) => reviewStatus(d) === "Rejected").length;
  const shown = sortedDocs(l.docs).filter((d) => (folder === "all" || d.folder === folder)
    && (show === "all" || (show === "new" ? isNew(d) : reviewStatus(d) === show))
    && words.every((w) => `${d.name} ${d.folder} ${d.description ?? ""} ${d.versions.map((v) => v.fileName).join(" ")}`.toLowerCase().includes(w)));
  const sel = l.docs.find((d) => d.id === selId) ?? null;
  const open = (d: LoanDoc) => { setSelId(d.id); setVerN(null); viewer.markSeen([seenKey(viewer.role, l.id, d)]); };

  const stage = (files: FileList | File[]) => {
    const add = [...files].map((file): Pending => {
      const folderGuess = guessFolder(file.name, folder === "all" ? "Other" : folder);
      return { file, name: baseName(file.name), folder: folder === "all" ? folderGuess : folder, docId: "", problem: fileProblem(file) };
    });
    setPending((p) => [...p, ...add].slice(0, 20));
  };
  const saveAll = async () => {
    const left: Pending[] = [];
    let lastFolder: DocFolder | null = null;
    for (const p of pending) {
      if (p.problem) { left.push(p); continue; }
      const ok = await uploadWith(l.id, p.file, act, (meta) => ({ type: "addDoc", folder: p.folder, name: p.name, file: meta ?? { fileName: p.file.name, size: 0, mime: "", key: "" }, docId: p.docId || undefined }));
      if (ok) lastFolder = p.folder; else left.push(p);
    }
    setPending(left);
    if (lastFolder) { setFolder(lastFolder); setSelId(null); setVerN(null); }
  };

  return (
    <>
      <div className="sectitle">Documents <span>Loan file</span></div>
      <p className="savenote">Every file uploaded for this loan, from conditions, ICD items or straight here, sorted into folders. <b>Sandbox:</b> files stay in this browser only. Use sample documents, never real borrower files.</p>

      <div className={`dropzone${drag ? " on" : ""}`}
        onDragOver={(e) => { e.preventDefault(); setDrag(true); }} onDragLeave={() => setDrag(false)}
        onDrop={(e) => { e.preventDefault(); setDrag(false); if (e.dataTransfer.files.length) stage(e.dataTransfer.files); }}>
        <span>Drag files here to add them to the loan file</span>
        <button className="btn" onClick={() => pick.current?.click()}>Choose files</button>
        <input ref={pick} type="file" multiple accept={ACCEPT} hidden aria-label="Choose files to upload" onChange={(e) => { if (e.target.files?.length) stage(e.target.files); e.target.value = ""; }} />
        <em>PDF, JPG, PNG or TIFF, up to {MAX_FILE_MB} MB each</em>
      </div>

      {pending.length > 0 && (
        <div className="fadd">
          <div className="fadd-h"><b>Ready to upload ({pending.length})</b><button className="btn sm" onClick={() => setPending([])}>Cancel</button></div>
          <div className="tw"><table className="dtable edit"><thead><tr><th>File</th><th>Document name</th><th>Folder</th><th>Save as</th><th /></tr></thead><tbody>
            {pending.map((p, i) => {
              const set = (x: Partial<Pending>) => setPending((all) => all.map((y, j) => (j === i ? { ...y, ...x } : y)));
              const same = l.docs.filter((d) => d.folder === p.folder);
              return (
                <tr key={i}>
                  <td className="small">{p.file.name}<span className="fnote">{fmtSize(p.file.size)}</span>{p.problem && <span className="fnote warnt">{p.problem}: can&apos;t upload</span>}</td>
                  <td><input className="cellin bordered" value={p.name} aria-label={`Document name for ${p.file.name}`} disabled={!!p.docId} onChange={(e) => set({ name: e.target.value })} /></td>
                  <td><select className="cellin bordered" value={p.folder} aria-label={`Folder for ${p.file.name}`} onChange={(e) => set({ folder: e.target.value as DocFolder, docId: "" })}>{FOLDERS.map((f) => <option key={f}>{f}</option>)}</select></td>
                  <td><select className="cellin bordered" value={p.docId} aria-label={`Save ${p.file.name} as`} onChange={(e) => set({ docId: e.target.value })}>
                    <option value="">New document</option>{same.map((d) => <option key={d.id} value={d.id}>New version of: {d.name}</option>)}</select></td>
                  <td className="r"><button className="xbtn" aria-label={`Don't upload ${p.file.name}`} onClick={() => setPending((all) => all.filter((_, j) => j !== i))}>✕</button></td>
                </tr>
              );
            })}
          </tbody></table></div>
          <div className="fadd-f"><span>Folders are a best guess from the file name. Check them before saving.</span>
            <button className="btn primary" disabled={!pending.some((p) => !p.problem)} onClick={saveAll}>Upload {pending.filter((p) => !p.problem).length === 1 ? "file" : `${pending.filter((p) => !p.problem).length} files`}</button></div>
        </div>
      )}

      <div className="docgrid">
        <nav className="dfolders" aria-label="Document folders">
          <button className={folder === "all" ? "on" : ""} onClick={() => { setFolder("all"); setSelId(null); setVerN(null); }}><span>All documents</span><span className="nb">{l.docs.length}</span></button>
          {FOLDERS.map((f) => (
            <button key={f} className={`${folder === f ? "on" : ""}${counts[f] ? "" : " empty"}`} onClick={() => { setFolder(f); setSelId(null); setVerN(null); }}
              onDragOver={(e) => e.preventDefault()} onDrop={(e) => { e.preventDefault(); const id = e.dataTransfer.getData("text/x-doc"); if (id) act({ type: "moveDoc", docId: id, folder: f }); else if (e.dataTransfer.files.length) { setFolder(f); stage(e.dataTransfer.files); } }}>
              <span>{f}</span>{counts[f] > 0 && <span className="nb">{counts[f]}</span>}</button>
          ))}
        </nav>

        <div className="dlist">
          <input className="fsearch" type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search documents" aria-label="Search documents" />
          <div className="dchips" role="group" aria-label="Show">
            {([["all", "All", 0], ["new", "New", nNew], ["Awaiting review", "Awaiting review", nAwait], ["Rejected", "Rejected", nRej]] as const).map(([k, label, n]) => (
              <button key={k} aria-pressed={show === k} className={k === "new" && n ? "hasnew" : ""} onClick={() => setShow(k)}>{label}{k !== "all" ? ` ${n}` : ""}</button>))}
            {nNew > 0 && <button className="lnk" onClick={() => viewer.markSeen(l.docs.filter(isNew).map((d) => seenKey(viewer.role, l.id, d)))}>Mark all as seen</button>}
          </div>
          {shown.length ? shown.map((d) => {
            const v = current(d), on = sel?.id === d.id, cond = d.condId ? l.conditions.find((c) => c.id === d.condId) : undefined, nw = isNew(d), rs = reviewStatus(d);
            return (
              <button key={d.id} className={`drow${on ? " on" : ""}${nw ? " new" : ""}`} draggable onDragStart={(e) => e.dataTransfer.setData("text/x-doc", d.id)} onClick={() => open(d)}>
                <span className="dicon">{/pdf/i.test(v.mime) || /\.pdf$/i.test(v.fileName) ? "PDF" : /\.tiff?$/i.test(v.fileName) ? "TIF" : "IMG"}</span>
                <span className="dmain"><b>{nw && <span className="newpill">{newWhy(viewer.role, d)}</span>}{d.name}</b>
                  <span>{folder === "all" ? `${d.folder} · ` : ""}{when(v.at)}{d.versions.length > 1 ? ` · v${d.versions.length}` : ""}</span>
                  <span className="dtags">{rs !== "Not for review" && <ReviewChip s={rs} />}{cond && <span className="dtag">Condition: {cond.status}</span>}{d.comments?.length ? <span className="dtag">{d.comments.length} comment{d.comments.length > 1 ? "s" : ""}</span> : null}</span></span>
              </button>
            );
          }) : <p className="muted small" style={{ padding: 10 }}>{l.docs.length ? "No documents match." : "No documents yet."}</p>}
        </div>

        {sel ? <DocView key={sel.id} l={l} d={sel} verN={verN} setVerN={setVerN} act={act} go={go} viewer={viewer} /> : <div className="dview empty"><p className="muted">Pick a document to view it.{nNew ? ` ${nNew} new since you last looked.` : ""}</p></div>}
      </div>
    </>
  );
}

export const ReviewChip = ({ s }: { s: ReviewStatus }) => <span className={`rvchip ${s === "Cleared" ? "ok" : s === "Rejected" ? "bad" : "wait"}`}>{s === "Cleared" ? "✓ Cleared" : s === "Rejected" ? "✕ Rejected" : "Awaiting review"}</span>;

function DocView({ l, d, verN, setVerN, act, go, viewer }: { l: Loan; d: LoanDoc; verN: number | null; setVerN: (n: number | null) => void; act: Act; go: (t: string) => void; viewer: Viewer }) {
  const v = d.versions.find((x) => x.v === verN) ?? current(d), latest = v.v === d.versions.length;
  const [blob, setBlob] = useState<{ key: string; url: string | null } | null>(null);
  const verKey = `${d.id}:${v.v}`;
  const upNew = useRef<HTMLInputElement>(null);
  const cond = d.condId ? l.conditions.find((c) => c.id === d.condId) : undefined;
  const rs = reviewStatus(d), uw = viewer.role === "uw";
  const sk = seenKey(viewer.role, l.id, d);
  useEffect(() => { viewer.markSeen([sk]); }, [sk]); // eslint-disable-line react-hooks/exhaustive-deps
  const [rejecting, setRejecting] = useState(false), [reason, setReason] = useState(""), [comment, setComment] = useState("");

  useEffect(() => {
    let url: string | null = null, live = true;
    loadVersion(l, d, v).then((b) => {
      if (!live) return;
      url = b ? URL.createObjectURL(b) : null;
      setBlob({ key: verKey, url });
    });
    return () => { live = false; if (url) URL.revokeObjectURL(url); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [verKey]);
  const url = blob?.key === verKey ? blob.url : undefined; // undefined = loading, null = not in this browser
  const canPreview = PREVIEWABLE(v.mime, v.fileName);
  const isPdf = /pdf/i.test(v.mime) || /\.pdf$/i.test(v.fileName);
  const dl = useMemo(() => v.fileName, [v.fileName]);

  return (
    <div className="dview">
      <div className="dvh">
        <input className="cellin dname" key={d.name} defaultValue={d.name} aria-label="Document name"
          onBlur={(e) => { if (e.target.value.trim() && e.target.value.trim() !== d.name) { if (!act({ type: "renameDoc", docId: d.id, name: e.target.value })) e.target.value = d.name; } else e.target.value = d.name; }}
          onKeyDown={(e) => { if (e.key === "Enter") (e.target as HTMLInputElement).blur(); }} />
        <div className="dvmeta">
          <label>Folder <select className="cellin bordered" value={d.folder} aria-label="Move to folder" onChange={(e) => act({ type: "moveDoc", docId: d.id, folder: e.target.value as DocFolder })}>{FOLDERS.map((f) => <option key={f}>{f}</option>)}</select></label>
          <span>{d.source}{cond ? <> · <button className="lnk" onClick={() => go("conditions")}>Condition</button> ({cond.status})</> : null}</span>
        </div>
        <div className="dvact">
          <button className="btn sm" onClick={() => upNew.current?.click()}>Upload new version</button>
          <input ref={upNew} type="file" accept={ACCEPT} hidden aria-label={`Upload a new version of ${d.name}`}
            onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ""; if (f) uploadWith(l.id, f, act, (meta) => ({ type: "addDoc", folder: d.folder, name: d.name, docId: d.id, file: meta ?? { fileName: f.name, size: 0, mime: "", key: "" } })).then((ok) => ok && setVerN(null)); }} />
          {url && <a className="btn sm" href={url} download={dl}>Download</a>}
          {url && <a className="btn sm" href={url} target="_blank" rel="noreferrer">Open in new tab</a>}
        </div>
      </div>

      <div className={`dreview ${rs === "Cleared" ? "ok" : rs === "Rejected" ? "bad" : ""}`}>
        <div className="drv-h"><span className="muted small">Underwriter review</span>
          {rs === "Not for review" ? <span className="muted small">Lender document: no review needed</span> : <ReviewChip s={rs} />}
          {d.review && rs !== "Awaiting review" && <span className="muted small">v{d.review.v} · {when(d.review.at)}</span>}
          {d.review && d.review.v !== current(d).v && <span className="muted small">(v{d.review.v} was {d.review.status.toLowerCase()}; v{current(d).v} is new)</span>}</div>
        {rs === "Rejected" && d.review?.reason && <p className="drv-reason"><b>Reason:</b> {d.review.reason}{!uw && " Upload a new version to send it back for review."}</p>}
        {uw && rs !== "Not for review" && (
          <div className="drv-act">
            <div className="segs" role="group" aria-label="Review decision">
              <button className="segb ok" aria-pressed={rs === "Cleared"} onClick={() => { setRejecting(false); act({ type: "reviewDoc", docId: d.id, status: "Cleared" }); }}>✓ Clear</button>
              <button className="segb bad" aria-pressed={rs === "Rejected" || rejecting} onClick={() => { setReason(d.review?.status === "Rejected" ? d.review.reason ?? "" : ""); setRejecting(true); }}>✕ Reject</button>
            </div>
            {rs !== "Awaiting review" && !rejecting && <button className="lnk" onClick={() => act({ type: "reviewDoc", docId: d.id, status: "Awaiting review" })}>Undo decision</button>}
          </div>
        )}
        {uw && rejecting && (
          <div className="drv-rej">
            <textarea value={reason} onChange={(e) => setReason(e.target.value)} rows={2} maxLength={500} placeholder="What's wrong or missing? The broker sees this." aria-label="Reason for rejecting" autoFocus />
            <div className="actions"><button className="btn sm" onClick={() => setRejecting(false)}>Cancel</button>
              <button className="btn sm danger" onClick={() => { if (act({ type: "reviewDoc", docId: d.id, status: "Rejected", reason })) setRejecting(false); }}>Reject document</button></div>
          </div>
        )}
      </div>

      {d.versions.length > 1 && (
        <div className="dvers" role="group" aria-label="Versions">
          {[...d.versions].reverse().map((x) => (
            <button key={x.v} className={x.v === v.v ? "on" : ""} onClick={() => setVerN(x.v === d.versions.length ? null : x.v)}>
              <b>v{x.v}{x.v === d.versions.length ? " (current)" : ""}</b><span>{x.fileName} · {when(x.at)} · {x.by}</span></button>
          ))}
        </div>
      )}
      {!latest && <div className="tolbar warn" style={{ margin: "8px 0" }}><span className="dot no">!</span><div><b>You&apos;re viewing version {v.v} of {d.versions.length}</b><span>The current version is v{d.versions.length}.</span></div></div>}

      <div className="dframe">
        {url === undefined ? <p className="muted">Loading…</p>
          : url === null ? <p className="muted">{v.key ? "This file was uploaded in a different browser, so it can't be shown here." : "This file was uploaded before the file manager existed, so only its name was saved."}</p>
          : !canPreview ? <p className="muted">TIFF files can&apos;t be previewed in the browser. Use Download to open it.</p>
          : isPdf ? <iframe src={url} title={`${d.name}, version ${v.v}`} />
          : // eslint-disable-next-line @next/next/no-img-element
            <img src={url} alt={`${d.name}, version ${v.v}`} />}
      </div>
      <p className="dfoot">{v.fileName} · {v.size ? fmtSize(v.size) : "size unknown"} · uploaded {when(v.at)} by {authorLabel(v.by)}</p>

      <div className="dsec"><h4>Description</h4>
        <textarea className="ddesc" key={d.description ?? ""} defaultValue={d.description ?? ""} rows={2} maxLength={1000} placeholder="Add a description: what this is, which pages, anything the reader should know" aria-label="Document description"
          onBlur={(e) => { if (e.target.value.trim() !== (d.description ?? "")) act({ type: "describeDoc", docId: d.id, text: e.target.value }); }} />
      </div>

      <div className="dsec"><h4>Comments{d.comments?.length ? ` (${d.comments.length})` : ""}</h4>
        {d.comments?.length ? <ul className="dcomments">{d.comments.map((c, i) => (
          <li key={i} className={c.by === "Underwriter" ? "uw" : ""}><div><b>{authorLabel(c.by)}</b><span>{when(c.at)}</span></div><p>{c.text}</p></li>))}</ul>
          : <p className="muted small">No comments yet.</p>}
        <form className="dcform" onSubmit={(e) => { e.preventDefault(); if (act({ type: "commentDoc", docId: d.id, text: comment })) setComment(""); }}>
          <textarea value={comment} onChange={(e) => setComment(e.target.value)} rows={2} maxLength={2000} placeholder={`Comment as ${uw ? "the underwriter" : "the broker"}`} aria-label="New comment"
            onKeyDown={(e) => { if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) (e.currentTarget.form as HTMLFormElement).requestSubmit(); }} />
          <button className="btn sm primary" type="submit" disabled={!comment.trim()}>Add comment</button>
        </form>
      </div>
    </div>
  );
}
