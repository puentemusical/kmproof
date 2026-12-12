"use client";

import type { ReactNode } from "react";

import { useT } from "@/i18n";
import { destinationLabel, formatAda, formatTime } from "@/lib/format";
import type { AllowanceUtxo, VisitUtxo } from "@/lib/roles";

import { Key, TxLink } from "./Bits";

/** Allowances, one row each; `action` renders the last column. */
export function AllowanceTable({
  rows,
  self,
  now,
  action,
  show,
}: {
  rows: AllowanceUtxo[];
  self: string;
  now: number;
  action?: (u: AllowanceUtxo) => ReactNode;
  show: { funder?: boolean; worker?: boolean };
}) {
  const t = useT();
  return (
    <div className="table-wrap">
      <table className="table">
        <thead>
          <tr>
            {show.funder && <th>{t.common.funder}</th>}
            {show.worker && <th>{t.common.worker}</th>}
            <th>{t.common.destinations}</th>
            <th className="num">{t.common.kmAvailable}</th>
            <th className="num">{t.common.rate}</th>
            <th className="num">{t.common.locked}</th>
            <th>{t.common.deadline}</th>
            <th>{t.common.status}</th>
            {action && <th className="actions-col">{t.common.actions}</th>}
          </tr>
        </thead>
        <tbody>
          {rows.map((u) => {
            const d = u.datum;
            const expired = now > Number(d.deadline);
            return (
              <tr key={`${u.utxo.txHash}#${u.utxo.outputIndex}`}>
                {show.funder && (
                  <td>
                    <Key value={d.funder} self={self} />
                  </td>
                )}
                {show.worker && (
                  <td>
                    <Key value={d.worker} self={self} />
                  </td>
                )}
                <td>
                  <ul className="plain">
                    {d.destinations.map((x) => (
                      <li key={x.id}>
                        <span className="code">{destinationLabel(x.id)}</span>{" "}
                        <span className="muted">
                          {x.kmRoundTrip.toString()} {t.common.km} · {t.common.verifier.toLowerCase()}{" "}
                          <Key value={x.verifier} self={self} />
                        </span>
                      </li>
                    ))}
                  </ul>
                </td>
                <td className="num">
                  {d.kmAvailable.toString()} <span className="muted">/ {d.kmTotal.toString()}</span>
                </td>
                <td className="num">
                  {formatAda(d.rate)} <span className="muted">{t.common.perKm}</span>
                </td>
                <td className="num">{formatAda(u.utxo.value.lovelace)}</td>
                <td className="nowrap">{formatTime(d.deadline)}</td>
                <td>
                  {expired ? (
                    <span className="badge badge-warn">{t.badges.expired}</span>
                  ) : d.kmAvailable === 0n ? (
                    <span className="badge badge-muted">{t.badges.exhausted}</span>
                  ) : (
                    <span className="badge badge-ok">{t.badges.active}</span>
                  )}
                </td>
                {action && <td className="actions-col">{action(u)}</td>}
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

/** Pending visits, one row each; `action` renders the last column. */
export function VisitTable({
  rows,
  self,
  now,
  action,
  show,
}: {
  rows: VisitUtxo[];
  self: string;
  now: number;
  action?: (u: VisitUtxo) => ReactNode;
  show: { funder?: boolean; worker?: boolean; verifier?: boolean; status?: boolean };
}) {
  const t = useT();
  return (
    <div className="table-wrap">
      <table className="table">
        <thead>
          <tr>
            <th>{t.common.destination}</th>
            {show.worker && <th>{t.common.worker}</th>}
            {show.funder && <th>{t.common.funder}</th>}
            {show.verifier && <th>{t.common.verifier}</th>}
            <th className="num">{t.common.kmRoundTrip}</th>
            <th className="num">{t.common.amount}</th>
            <th className="num">{t.common.deposit}</th>
            <th>{t.common.transaction}</th>
            <th>{t.common.deadline}</th>
            {show.status !== false && <th>{t.common.status}</th>}
            {action && <th className="actions-col">{t.common.actions}</th>}
          </tr>
        </thead>
        <tbody>
          {rows.map((u) => {
            const d = u.datum;
            const expired = now > Number(d.deadline);
            return (
              <tr key={`${u.utxo.txHash}#${u.utxo.outputIndex}`}>
                <td className="code">{destinationLabel(d.destinationId)}</td>
                {show.worker && (
                  <td>
                    <Key value={d.worker} self={self} />
                  </td>
                )}
                {show.funder && (
                  <td>
                    <Key value={d.funder} self={self} />
                  </td>
                )}
                {show.verifier && (
                  <td>
                    <Key value={d.verifier} self={self} />
                  </td>
                )}
                <td className="num">
                  {d.km.toString()} {t.common.km}
                </td>
                <td className="num">{formatAda(d.amount)}</td>
                <td className="num">{formatAda(d.deposit)}</td>
                <td>
                  <TxLink hash={u.utxo.txHash} />
                </td>
                <td className="nowrap">{formatTime(d.deadline)}</td>
                {show.status !== false && (
                  <td>
                    {expired ? (
                      <span className="badge badge-warn">{t.badges.expired}</span>
                    ) : (
                      <span className="badge badge-info">{t.badges.awaiting}</span>
                    )}
                  </td>
                )}
                {action && <td className="actions-col">{action(u)}</td>}
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
