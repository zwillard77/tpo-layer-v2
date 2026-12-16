/**
 * Preview stand-in for next/link. The preview is one page, so each app address becomes a #name
 * (the only kind of link an artifact page can follow): "/pricing" → "#quick-pricer".
 */
import type { AnchorHTMLAttributes, ReactNode } from "react";

export const ROUTES: Record<string, string> = { "/": "pipeline", "/pricing": "quick-pricer", "/admin/pricing": "lender-pricing", "/admin/partners": "partner-setup" };

export default function Link({ href, children, ...rest }: AnchorHTMLAttributes<HTMLAnchorElement> & { href: string; children?: ReactNode; prefetch?: boolean }) {
  const { prefetch: _p, ...a } = rest as typeof rest & { prefetch?: boolean };
  void _p;
  return <a href={`#${ROUTES[href] ?? "pipeline"}`} {...a}>{children}</a>;
}
