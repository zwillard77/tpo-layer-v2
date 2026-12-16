import type { Channel, Partner } from "@/lib/los/types";
import { CHANNEL_NAME, permissionSummary } from "@/lib/domain/partner";

/** Plain-English outline of what the partner may do in a channel, and what the lender does. */
export default function PartnerPermissions({ partner, channel, title }: { partner: Partner; channel: Channel; title?: string }) {
  const s = permissionSummary(partner, channel);
  return (
    <div className="panel pperm"><h3>{title ?? CHANNEL_NAME[channel]}</h3>
      <b>{partner.name} can</b>
      <ul>{s.can.length ? s.can.map((x) => <li key={x}>{x}</li>) : <li className="muted">Nothing on its own: the lender handles disclosures and fee quotes.</li>}</ul>
      <b>The lender</b>
      <ul>{s.lender.map((x) => <li key={x}>{x}</li>)}</ul>
    </div>
  );
}
