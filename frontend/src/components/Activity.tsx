"use client";

import { useT } from "@/i18n";
import { destinationLabel, formatAda, formatTime } from "@/lib/format";
import type { ActivityEvent } from "@/lib/txview";

import { Empty, Key, TxLink } from "./Bits";

const KIND_BADGE: Record<ActivityEvent["kind"], string> = {
  assigned: "badge-muted",
  registered: "badge-info",
  approved: "badge-ok",
  rejected: "badge-danger",
  reclaimedVisit: "badge-muted",
  reclaimedAllowance: "badge-muted",
};

export function Activity({
  events,
  self,
  error,
  loading,
}: {
  events: ActivityEvent[] | null;
  self: string;
  error: boolean;
  loading: boolean;
}) {
  const t = useT();
  return (
    <section className="card">
      <div className="card-head">
        <div>
          <h2>{t.activity.title}</h2>
          <p className="hint">{t.activity.hint}</p>
        </div>
      </div>
      {error ? (
        <p className="alert alert-warn">{t.activity.loadError}</p>
      ) : events === null || (loading && events.length === 0) ? (
        <Empty>{t.common.loading}</Empty>
      ) : events.length === 0 ? (
        <Empty>{t.activity.empty}</Empty>
      ) : (
        <div className="table-wrap">
          <table className="table">
            <thead>
              <tr>
                <th>{t.common.date}</th>
                <th>{t.common.status}</th>
                <th>{t.common.destination}</th>
                <th className="num">{t.common.amount}</th>
                <th>{t.common.funder}</th>
                <th>{t.common.worker}</th>
                <th>{t.common.verifier}</th>
                <th>{t.common.transaction}</th>
              </tr>
            </thead>
            <tbody>
              {events.map((e, i) => (
                <tr key={`${e.txHash}:${i}`}>
                  <td className="nowrap">{formatTime(e.time)}</td>
                  <td>
                    <span className={`badge ${KIND_BADGE[e.kind]}`}>{t.activity.kinds[e.kind]}</span>
                  </td>
                  <td className="code">{e.destinationId ? destinationLabel(e.destinationId) : "—"}</td>
                  <td className="num">{formatAda(e.lovelace)}</td>
                  <td>
                    <Key value={e.funder} self={self} />
                  </td>
                  <td>
                    <Key value={e.worker} self={self} />
                  </td>
                  <td>{e.verifier ? <Key value={e.verifier} self={self} /> : "—"}</td>
                  <td>
                    <TxLink hash={e.txHash} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
