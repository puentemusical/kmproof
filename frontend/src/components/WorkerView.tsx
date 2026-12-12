"use client";

import { useState } from "react";

import { useT } from "@/i18n";
import { destinationLabel, formatAda, formatTime } from "@/lib/format";
import type { AllowanceUtxo, RoleData } from "@/lib/roles";

import { Empty, Key } from "./Bits";
import type { ViewContext } from "./shared";
import { VisitTable } from "./Tables";
import { useTxFlow } from "./TxFlow";

export function WorkerView({ ctx, data }: { ctx: ViewContext; data: RoleData["worker"] }) {
  const t = useT();
  return (
    <div className="stack">
      <section className="card">
        <div className="card-head">
          <div>
            <h2>{t.worker.allowancesTitle}</h2>
            <p className="hint">{t.worker.depositNote}</p>
          </div>
        </div>
        {data.allowances.length === 0 ? (
          <Empty>{t.worker.allowancesEmpty}</Empty>
        ) : (
          <div className="allowance-list">
            {data.allowances.map((u) => (
              <AllowanceCard key={`${u.utxo.txHash}#${u.utxo.outputIndex}`} ctx={ctx} allowance={u} />
            ))}
          </div>
        )}
      </section>

      <section className="card">
        <div className="card-head">
          <h2>{t.worker.visitsTitle}</h2>
        </div>
        {data.visits.length === 0 ? (
          <Empty>{t.worker.visitsEmpty}</Empty>
        ) : (
          <VisitTable rows={data.visits} self={ctx.self} now={ctx.now} show={{ verifier: true }} />
        )}
      </section>
    </div>
  );
}

function AllowanceCard({ ctx, allowance }: { ctx: ViewContext; allowance: AllowanceUtxo }) {
  const t = useT();
  const flow = useTxFlow();
  const d = allowance.datum;
  const [choice, setChoice] = useState("");

  const chosen = d.destinations.find((x) => x.id === choice);
  const notStarted = ctx.now < Number(d.start);
  const expired = ctx.now > Number(d.deadline);
  const tooFar = chosen ? chosen.kmRoundTrip > d.kmAvailable : false;
  const blocked = ctx.paused || notStarted || expired || !chosen || tooFar || flow.busy;

  function register() {
    if (!chosen) return;
    const code = destinationLabel(chosen.id);
    const amount = chosen.kmRoundTrip * d.rate;
    flow.run({
      label: "register",
      subject: code,
      build: async () =>
        ctx.contract.registerVisit(allowance.utxo, chosen.id, { collateral: await ctx.collateral() }),
      effects: (built) => {
        const visit = built.outputs.find((o) => o.label === "visit")?.value.lovelace ?? amount;
        return [t.review.register(code, formatAda(amount), formatAda(visit - amount))];
      },
    });
  }

  return (
    <article className="allowance">
      <dl className="kv kv-inline">
        <div>
          <dt>{t.common.funder}</dt>
          <dd>
            <Key value={d.funder} self={ctx.self} />
          </dd>
        </div>
        <div>
          <dt>{t.common.kmAvailable}</dt>
          <dd className="num">
            {d.kmAvailable.toString()} <span className="muted">{t.common.of} {d.kmTotal.toString()}</span>
          </dd>
        </div>
        <div>
          <dt>{t.common.rate}</dt>
          <dd className="num">
            {formatAda(d.rate)} <span className="muted">{t.common.perKm}</span>
          </dd>
        </div>
        <div>
          <dt>{t.common.period}</dt>
          <dd>
            {formatTime(d.start)} – {formatTime(d.deadline)}
          </dd>
        </div>
      </dl>

      <div className="register">
        <label className="field grow">
          <span className="label">{t.worker.chooseDestination}</span>
          <select className="input" value={choice} onChange={(e) => setChoice(e.target.value)}>
            <option value="">{t.worker.choosePlaceholder}</option>
            {d.destinations.map((x) => (
              <option key={x.id} value={x.id} disabled={x.kmRoundTrip > d.kmAvailable}>
                {t.worker.option(destinationLabel(x.id), x.kmRoundTrip.toString(), formatAda(x.kmRoundTrip * d.rate))}
              </option>
            ))}
          </select>
        </label>
        <button type="button" className="btn btn-primary" disabled={blocked} onClick={register}>
          {t.worker.register}
        </button>
      </div>
      {ctx.paused && <p className="small warn-text">{t.errors.paused}</p>}
      {notStarted && <p className="small muted">{t.worker.notStarted(formatTime(d.start))}</p>}
      {expired && <p className="small muted">{t.common.expired}</p>}
      {tooFar && <p className="small warn-text">{t.worker.notEnoughKm}</p>}
    </article>
  );
}
