"use client";

import { useT } from "@/i18n";
import { addressFor } from "@/lib/accounts";
import { destinationLabel, formatAda } from "@/lib/format";
import type { RoleData, VisitUtxo } from "@/lib/roles";

import { Empty, Key } from "./Bits";
import type { ViewContext } from "./shared";
import { VisitTable } from "./Tables";
import { useTxFlow } from "./TxFlow";

export function VerifierView({ ctx, data }: { ctx: ViewContext; data: RoleData["verifier"] }) {
  const t = useT();
  const flow = useTxFlow();

  const approve = (u: VisitUtxo) => {
    const d = u.datum;
    flow.run({
      label: "approve",
      subject: destinationLabel(d.destinationId),
      build: async () =>
        ctx.contract.approve(u.utxo, {
          workerAddress: addressFor(d.worker, ctx.accounts),
          collateral: await ctx.collateral(),
        }),
      effects: () => [t.review.approve(shortKey(d.worker), formatAda(d.amount + d.deposit))],
    });
  };

  const reject = (u: VisitUtxo) => {
    const d = u.datum;
    flow.run({
      label: "reject",
      subject: destinationLabel(d.destinationId),
      build: async () =>
        ctx.contract.reject(u.utxo, {
          workerAddress: addressFor(d.worker, ctx.accounts),
          funderAddress: addressFor(d.funder, ctx.accounts),
          collateral: await ctx.collateral(),
        }),
      effects: () => [
        t.review.reject(shortKey(d.funder), formatAda(d.amount), shortKey(d.worker), formatAda(d.deposit)),
      ],
    });
  };

  // Both decisions get the same button, side by side: the interface must not
  // nudge the verifier towards either.
  const decisions = (u: VisitUtxo) => {
    const expired = ctx.now > Number(u.datum.deadline);
    return (
      <div className="decision">
        <button
          type="button"
          className="btn btn-decision"
          disabled={flow.busy || ctx.paused || expired}
          title={ctx.paused ? t.errors.paused : undefined}
          onClick={() => approve(u)}
        >
          {t.verifier.approve}
        </button>
        <button
          type="button"
          className="btn btn-decision"
          disabled={flow.busy || expired}
          onClick={() => reject(u)}
        >
          {t.verifier.reject}
        </button>
      </div>
    );
  };

  const destinations = data.allowances.flatMap((u) =>
    u.datum.destinations
      .filter((x) => x.verifier === ctx.self)
      .map((x) => ({ key: `${u.utxo.txHash}#${u.utxo.outputIndex}:${x.id}`, x, u })),
  );

  return (
    <div className="stack">
      <section className="card">
        <div className="card-head">
          <div>
            <h2>{t.verifier.pendingTitle}</h2>
            <p className="hint">{t.verifier.decisionHint}</p>
          </div>
        </div>
        {ctx.paused && <p className="alert alert-warn">{t.errors.paused}</p>}
        {data.visits.length === 0 ? (
          <Empty>{t.verifier.pendingEmpty}</Empty>
        ) : (
          <VisitTable
            rows={data.visits}
            self={ctx.self}
            now={ctx.now}
            show={{ worker: true, status: false }}
            action={decisions}
          />
        )}
      </section>

      <section className="card">
        <div className="card-head">
          <h2>{t.verifier.destinationsTitle}</h2>
        </div>
        {destinations.length === 0 ? (
          <Empty>{t.verifier.destinationsEmpty}</Empty>
        ) : (
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr>
                  <th>{t.common.destination}</th>
                  <th className="num">{t.common.kmRoundTrip}</th>
                  <th>{t.common.worker}</th>
                  <th>{t.common.funder}</th>
                </tr>
              </thead>
              <tbody>
                {destinations.map(({ key, x, u }) => (
                  <tr key={key}>
                    <td className="code">{destinationLabel(x.id)}</td>
                    <td className="num">
                      {x.kmRoundTrip.toString()} {t.common.km}
                    </td>
                    <td>
                      <Key value={u.datum.worker} self={ctx.self} />
                    </td>
                    <td>
                      <Key value={u.datum.funder} self={ctx.self} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}

function shortKey(key: string): string {
  return `${key.slice(0, 6)}…${key.slice(-4)}`;
}
