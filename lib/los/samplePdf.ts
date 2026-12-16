/** Builds a one-page "SAMPLE" PDF for a synthetic document, so the viewer has something to show. No real data. */
const esc = (t: string) => t.replace(/[\\()]/g, (m) => "\\" + m).replace(/[^\x20-\x7e]/g, "-");

export function samplePdf(lines: { text: string; size?: number; gap?: number }[]): Blob {
  let y = 720, body = "BT /F1 1 Tf\n";
  for (const ln of lines) {
    const sz = ln.size ?? 12;
    y -= ln.gap ?? sz + 8;
    body += `/F1 ${sz} Tf 1 0 0 1 72 ${y} Tm (${esc(ln.text)}) Tj\n`;
  }
  body += "ET\n0.85 0.2 0.2 RG 3 w 60 60 492 680 re S\n";
  const objs = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 5 0 R >> >> /Contents 4 0 R >>",
    `<< /Length ${body.length} >>\nstream\n${body}endstream`,
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
  ];
  let out = "%PDF-1.4\n";
  const offs: number[] = [];
  objs.forEach((o, i) => { offs.push(out.length); out += `${i + 1} 0 obj\n${o}\nendobj\n`; });
  const xref = out.length;
  out += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n${offs.map((o) => String(o).padStart(10, "0") + " 00000 n \n").join("")}`;
  out += `trailer\n<< /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF`;
  return new Blob([out], { type: "application/pdf" });
}
