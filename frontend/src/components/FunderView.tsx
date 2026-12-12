"use client";

import { type FormEvent, useMemo, useState } from "react";

import { useT } from "@/i18n";
import {
  destinationId,
  formatAda,
  formatTime,
  fromLocalInput,
  localZone,
  parseAda,
  parsePositiveInt,
  shorten,
  toLocalInput,
} from "@/lib/format";
import { keyHashOf } from "@/lib/keys";
import type { RoleData } from "@/lib/roles";

import { Empty } from "./Bits";
import { payee, type ViewContext } from "./shared";
import { AllowanceTable, VisitTable } from "./Tables";
import { useTxFlow } from "./TxFlow";

const HOUR = 3_600_000;

type Row = { code: string; km: string; verifier: string };

export function FunderView({ ctx, data }: { ctx: ViewContext; data: RoleData["funder"] }) {
  const t = useT();
  const flow = useTxFlow();

  const reclaimButton = (u: { utxo: unknown; datum: { deadline: bigint } }, run: () => void) =>
    ctx.now > Number(u.datum.deadline) ? (
      <button type="button" className="btn btn-secondary btn-small" disabled={flow.busy} onClick={run}>
        {t.funder.reclaim}
      </button>
    ) : (
      <span className="muted small">{t.funder.reclaimAfter(formatTime(u.datum.deadline))}</span>
    );

  return (
    <div className="stack">
      <AssignForm ctx={ctx} />

      <section className="card">
        <div className="card-head">
          <h2>{t.funder.allowancesTitle}</h2>
        </div>
        {data.allowances.length === 0 ? (
          <Empty>{t.funder.allowancesEmpty}</Empty>
        ) : (
          <AllowanceTable
            rows={data.allowances}
            self={ctx.self}
            now={ctx.now}
            show={{ worker: true }}
            action={(u) =>
              reclaimButton(u, () =>
                flow.run({
                  label: "reclaim",
                  subject: shorten(u.utxo.txHash, 8, 6),
                  build: async () => ctx.contract.reclaim(u.utxo, { collateral: await ctx.collateral() }),
                  effects: () => [t.review.reclaimAllowance(formatAda(u.utxo.value.lovelace))],
                }),
              )
            }
          />
        )}
      </section>

      <section className="card">
        <div className="card-head">
          <h2>{t.funder.visitsTitle}</h2>
        </div>
        {data.visits.length === 0 ? (
          <Empty>{t.funder.visitsEmpty}</Empty>
        ) : (
          <VisitTable
            rows={data.visits}
            self={ctx.self}
            now={ctx.now}
            show={{ worker: true, verifier: true }}
            action={(u) =>
              reclaimButton(u, () =>
                flow.run({
                  label: "reclaim",
                  subject: shorten(u.utxo.txHash, 8, 6),
                  build: async () => ctx.contract.reclaim(u.utxo, { collateral: await ctx.collateral() }),
                  effects: (built) => [
                    t.review.reclaimVisit(
                      formatAda(u.utxo.value.lovelace - u.datum.deposit),
                      formatAda(u.datum.deposit),
                      payee(built, "worker"),
                    ),
                  ],
                }),
              )
            }
          />
        )}
      </section>
    </div>
  );
}

function AssignForm({ ctx }: { ctx: ViewContext }) {
  const t = useT();
  const flow = useTxFlow();
  const [worker, setWorker] = useState("");
  const [rows, setRows] = useState<Row[]>([{ code: "", km: "", verifier: "" }]);
  const [kmTotal, setKmTotal] = useState("");
  const [rate, setRate] = useState("0.1");
  const [start, setStart] = useState(() => toLocalInput(Date.now() - 5 * 60_000));
  const [deadline, setDeadline] = useState(() => toLocalInput(Date.now() + 48 * HOUR));
  const [errors, setErrors] = useState<string[]>([]);

  function reset() {
    setWorker("");
    setRows([{ code: "", km: "", verifier: "" }]);
    setKmTotal("");
    setRate("0.1");
    setStart(toLocalInput(Date.now() - 5 * 60_000));
    setDeadline(toLocalInput(Date.now() + 48 * HOUR));
    setErrors([]);
  }

  const others = ctx.accounts.filter((a) => a.key !== ctx.self);

  const setRow = (i: number, patch: Partial<Row>) =>
    setRows((list) => list.map((r, j) => (j === i ? { ...r, ...patch } : r)));

  const preview = useMemo(() => {
    const km = parsePositiveInt(kmTotal);
    const lovelace = parseAda(rate);
    return km && lovelace ? t.funder.summary(km.toString(), formatAda(lovelace), formatAda(km * lovelace)) : null;
  }, [kmTotal, rate, t]);

  function fillDemo() {
    // Fictional sites and distances; worker and verifiers from the accounts
    // connected in this browser, when there are any.
    const [first, second] = others;
    setWorker(first?.address ?? "");
    setRows([
      { code: "SITE-NORTH-014", km: "12", verifier: second?.address ?? "" },
      { code: "SITE-RIVER-022", km: "18", verifier: second?.address ?? "" },
    ]);
    setKmTotal("60");
    setRate("0.1");
    setStart(toLocalInput(Date.now() - 5 * 60_000));
    setDeadline(toLocalInput(Date.now() + 48 * HOUR));
    setErrors([]);
  }

  function submit(event: FormEvent) {
    event.preventDefault();
    const problems: string[] = [];
    const workerKey = keyHashOf(worker);
    if (!workerKey) problems.push(t.funder.errors.worker);
    const destinations = rows.map((r, i) => {
      const id = destinationId(r.code);
      if (!r.code.trim() || id.length > 64) problems.push(t.funder.errors.code(i + 1));
      const km = parsePositiveInt(r.km);
      if (!km) problems.push(t.funder.errors.km(i + 1));
      const verifier = keyHashOf(r.verifier);
      if (!verifier) problems.push(t.funder.errors.verifier(i + 1));
      return { id, kmRoundTrip: km ?? 0n, verifier: verifier ?? "" };
    });
    if (new Set(destinations.map((d) => d.id)).size !== destinations.length) problems.push(t.funder.errors.codeUnique);
    const km = parsePositiveInt(kmTotal);
    if (!km) problems.push(t.funder.errors.kmTotal);
    const lovelacePerKm = parseAda(rate);
    if (!lovelacePerKm) problems.push(t.funder.errors.rate);
    const startMs = fromLocalInput(start);
    const deadlineMs = fromLocalInput(deadline);
    if (startMs === null || deadlineMs === null || deadlineMs <= startMs || deadlineMs <= Date.now()) {
      problems.push(t.funder.errors.period);
    }
    setErrors(problems);
    if (problems.length > 0) return;

    const terms = {
      worker: workerKey!,
      destinations,
      kmTotal: km!,
      rate: lovelacePerKm!,
      start: BigInt(startMs!),
      deadline: BigInt(deadlineMs!),
    };
    flow.run({
      label: "assign",
      subject: shorten(workerKey!, 6, 4),
      build: () => ctx.contract.assignAllowance(terms),
      effects: (built) => {
        const locked = built.outputs.find((o) => o.label === "allowance")?.value.lovelace ?? 0n;
        return [
          t.review.assign(formatAda(locked), shorten(workerKey!, 6, 4)),
          t.review.assignTerms(terms.kmTotal.toString(), formatAda(terms.rate), formatTime(terms.deadline)),
          ...terms.destinations.map((d, i) =>
            t.review.destinationLine(rows[i]!.code.trim(), d.kmRoundTrip.toString(), shorten(d.verifier, 6, 4)),
          ),
        ];
      },
      onConfirmed: reset,
    });
  }

  return (
    <section className="card">
      <div className="card-head">
        <div>
          <h2>{t.funder.assignTitle}</h2>
          <p className="hint">{t.funder.assignHint}</p>
        </div>
        <button type="button" className="btn btn-ghost btn-small" onClick={fillDemo}>
          {t.funder.fillDemo}
        </button>
      </div>

      <form className="form" onSubmit={submit} noValidate>
        <datalist id="known-accounts">
          {others.map((a) => (
            <option key={a.key} value={a.address} label={`${t.funder.knownAccounts}: ${shorten(a.key, 6, 4)}`} />
          ))}
        </datalist>

        <div className="grid grid-2">
          <label className="field">
            <span className="label">{t.funder.workerField}</span>
            <input
              className="input mono"
              list="known-accounts"
              value={worker}
              placeholder={t.funder.workerPlaceholder}
              onChange={(e) => setWorker(e.target.value)}
              spellCheck={false}
            />
          </label>
          <div className="grid grid-2">
            <label className="field">
              <span className="label">{t.funder.kmTotalField}</span>
              <input className="input num" inputMode="numeric" value={kmTotal} onChange={(e) => setKmTotal(e.target.value)} />
            </label>
            <label className="field">
              <span className="label">{t.funder.rateField}</span>
              <input className="input num" inputMode="decimal" value={rate} onChange={(e) => setRate(e.target.value)} />
            </label>
          </div>
        </div>

        <div className="grid grid-2">
          <label className="field">
            <span className="label">{t.funder.startField}</span>
            <input className="input" type="datetime-local" value={start} onChange={(e) => setStart(e.target.value)} />
          </label>
          <label className="field">
            <span className="label">{t.funder.deadlineField}</span>
            <input className="input" type="datetime-local" value={deadline} onChange={(e) => setDeadline(e.target.value)} />
            <span className="hint">{t.funder.localTime(localZone())}</span>
          </label>
        </div>

        <fieldset className="fieldset">
          <legend className="label">{t.funder.destinationsField}</legend>
          <div className="dest-head" aria-hidden>
            <span>{t.funder.codeField}</span>
            <span>{t.funder.kmField}</span>
            <span>{t.funder.verifierField}</span>
            <span />
          </div>
          {rows.map((r, i) => (
            <div className="dest-row" key={i}>
              <input
                className="input"
                aria-label={`${t.funder.codeField} ${i + 1}`}
                placeholder={t.funder.codePlaceholder}
                value={r.code}
                maxLength={32}
                onChange={(e) => setRow(i, { code: e.target.value })}
              />
              <input
                className="input num"
                aria-label={`${t.funder.kmField} ${i + 1}`}
                inputMode="numeric"
                value={r.km}
                onChange={(e) => setRow(i, { km: e.target.value })}
              />
              <input
                className="input mono"
                aria-label={`${t.funder.verifierField} ${i + 1}`}
                list="known-accounts"
                placeholder={t.funder.workerPlaceholder}
                value={r.verifier}
                spellCheck={false}
                onChange={(e) => setRow(i, { verifier: e.target.value })}
              />
              <button
                type="button"
                className="btn btn-ghost btn-small"
                disabled={rows.length === 1}
                onClick={() => setRows((list) => list.filter((_, j) => j !== i))}
              >
                {t.funder.removeDestination}
              </button>
            </div>
          ))}
          <button
            type="button"
            className="btn btn-ghost btn-small"
            onClick={() => setRows((list) => [...list, { code: "", km: "", verifier: "" }])}
          >
            + {t.funder.addDestination}
          </button>
        </fieldset>

        {errors.length > 0 && (
          <ul className="alert alert-error" role="alert">
            {errors.map((e) => (
              <li key={e}>{e}</li>
            ))}
          </ul>
        )}

        <div className="form-foot">
          <p className="muted">{preview}</p>
          <button type="submit" className="btn btn-primary" disabled={flow.busy}>
            {t.funder.review}
          </button>
        </div>
      </form>
    </section>
  );
}
