"use client";

import type { BuiltTx } from "@meshsdk/core";
import { createContext, type ReactNode, useCallback, useContext, useEffect, useRef, useState } from "react";

import { useT } from "@/i18n";
import type { Messages } from "@/i18n";
import { type Chain, EXPLORER_TX, waitForTx } from "@/lib/chain";
import { describeError, isDeclined } from "@/lib/errors";
import { formatAda } from "@/lib/format";

// Every action goes through the same steps: build (no signature yet), review
// the exact effects and fee, sign in the wallet, submit, wait until the chain
// has it. The receipts list keeps each transaction's hash and explorer link.

export type TxLabel = keyof Messages["tx"]["labels"];
type Phase =
  | "building"
  | "review"
  | "signing"
  | "submitting"
  | "confirming"
  | "confirmed"
  | "cancelled"
  | "failed";

type Receipt = { id: number; label: TxLabel; subject: string; phase: Phase; txHash?: string; error?: string };

type Request = {
  label: TxLabel;
  /** What it acts on, e.g. a site code; shown in the receipt. */
  subject: string;
  build: () => Promise<BuiltTx>;
  /** The effects to review, from the built transaction. */
  effects: (built: BuiltTx) => string[];
  /** Called once the chain has the transaction (e.g. to clear a form). */
  onConfirmed?: () => void;
};

type Flow = { busy: boolean; run: (request: Request) => void };

const FlowContext = createContext<Flow>({ busy: false, run: () => {} });

export function useTxFlow(): Flow {
  return useContext(FlowContext);
}

export function TxFlowProvider({
  chain,
  onConfirmed,
  children,
}: {
  chain: Chain;
  onConfirmed: () => void;
  children: ReactNode;
}) {
  const t = useT();
  const [receipts, setReceipts] = useState<Receipt[]>([]);
  const [review, setReview] = useState<{ id: number; request: Request; built?: BuiltTx; error?: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const nextId = useRef(1);

  const update = useCallback((id: number, patch: Partial<Receipt>) => {
    setReceipts((list) => list.map((r) => (r.id === id ? { ...r, ...patch } : r)));
  }, []);

  const run = useCallback(
    (request: Request) => {
      if (busy) return;
      const id = nextId.current++;
      setBusy(true);
      setReview({ id, request });
      request
        .build()
        .then((built) => setReview((r) => (r && r.id === id ? { ...r, built } : r)))
        .catch((err) => setReview((r) => (r && r.id === id ? { ...r, error: describeError(err, t) } : r)));
    },
    [busy, t],
  );

  const cancel = () => {
    setReview(null);
    setBusy(false);
  };

  const sign = async () => {
    if (!review?.built) return;
    const { id, request, built } = review;
    setReview(null);
    setReceipts((list) => [{ id, label: request.label, subject: request.subject, phase: "signing" }, ...list]);
    try {
      await built.sign();
      update(id, { phase: "submitting" });
      await built.submit();
      update(id, { phase: "confirming", txHash: built.txHash });
      await waitForTx(chain, built.txHash);
      update(id, { phase: "confirmed" });
      request.onConfirmed?.();
      onConfirmed();
    } catch (err) {
      // Cancelling in the wallet is a choice, not a failure.
      if (isDeclined(err)) update(id, { phase: "cancelled" });
      else update(id, { phase: "failed", error: describeError(err, t) });
    } finally {
      setBusy(false);
    }
  };

  return (
    <FlowContext.Provider value={{ busy, run }}>
      {receipts.length > 0 && <Receipts receipts={receipts} />}
      {children}
      {review && (
        <ReviewDialog
          title={t.tx.labels[review.request.label]}
          subject={review.request.subject}
          built={review.built}
          error={review.error}
          effects={review.built ? review.request.effects(review.built) : []}
          payoutNote={
            review.request.label === "approve" ||
            review.request.label === "reject" ||
            review.request.label === "reclaim"
          }
          onCancel={cancel}
          onSign={sign}
        />
      )}
    </FlowContext.Provider>
  );
}

function ReviewDialog(props: {
  title: string;
  subject: string;
  built?: BuiltTx;
  error?: string;
  effects: string[];
  payoutNote: boolean;
  onCancel: () => void;
  onSign: () => void;
}) {
  const t = useT();
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const dialog = ref.current;
    if (dialog && !dialog.open) dialog.showModal();
  }, []);
  return (
    <dialog ref={ref} className="dialog" onCancel={props.onCancel} aria-labelledby="review-title">
      <div className="dialog-head">
        <h2 id="review-title">{t.review.title}</h2>
        <p className="muted">
          {props.title} · {props.subject}
        </p>
      </div>
      <div className="dialog-body">
        {!props.built && !props.error && <p className="muted">{t.review.building}</p>}
        {props.error && <p className="alert alert-error">{props.error}</p>}
        {props.built && (
          <>
            <h3 className="label">{t.review.effects}</h3>
            <ul className="effects">
              {props.effects.map((e) => (
                <li key={e}>{e}</li>
              ))}
            </ul>
            <dl className="kv">
              <dt>{t.review.fee}</dt>
              <dd className="num">{formatAda(props.built.fee)}</dd>
            </dl>
            {props.built.collateral && props.built.collateral.inputs.length > 0 && (
              <dl className="kv">
                <dt>{t.collateral.label}</dt>
                <dd className="collateral-note">
                  {t.collateral.review(
                    formatAda(props.built.collateral.total),
                    formatAda(props.built.collateral.inputs.reduce((sum, u) => sum + u.value.lovelace, 0n)),
                  )}
                </dd>
              </dl>
            )}
            <p className="hint">{t.review.validity}</p>
            {props.payoutNote && <p className="hint">{t.review.payoutNote}</p>}
          </>
        )}
      </div>
      <div className="dialog-actions">
        <button type="button" className="btn btn-secondary" onClick={props.onCancel}>
          {props.error ? t.common.close : t.common.cancel}
        </button>
        {!props.error && (
          <button type="button" className="btn btn-primary" disabled={!props.built} onClick={props.onSign}>
            {t.review.sign}
          </button>
        )}
      </div>
    </dialog>
  );
}

const PHASE_BADGE: Record<Phase, string> = {
  building: "badge-muted",
  review: "badge-muted",
  signing: "badge-info",
  submitting: "badge-info",
  confirming: "badge-info",
  confirmed: "badge-ok",
  cancelled: "badge-muted",
  failed: "badge-danger",
};

function Receipts({ receipts }: { receipts: Receipt[] }) {
  const t = useT();
  const phaseText: Record<Phase, string> = {
    building: t.tx.building,
    review: t.tx.building,
    signing: t.tx.signing,
    submitting: t.tx.submitting,
    confirming: t.tx.confirming,
    confirmed: t.tx.confirmed,
    cancelled: t.tx.cancelled,
    failed: t.tx.failed,
  };
  return (
    <section className="card" aria-live="polite">
      <div className="card-head">
        <h2>{t.tx.title}</h2>
      </div>
      <ul className="receipts">
        {receipts.map((r) => (
          <li key={r.id} className="receipt">
            <div className="receipt-main">
              <span className={`badge ${PHASE_BADGE[r.phase]}`}>{phaseText[r.phase]}</span>
              <strong>{t.tx.labels[r.label]}</strong>
              <span className="muted">{r.subject}</span>
            </div>
            {r.txHash && (
              <div className="receipt-hash">
                <span className="label">{t.tx.hash}</span>
                <a className="mono" href={`${EXPLORER_TX}${r.txHash}`} target="_blank" rel="noreferrer">
                  {r.txHash}
                </a>
              </div>
            )}
            {r.phase === "cancelled" && <p className="small muted">{t.tx.cancelledNote}</p>}
            {r.error && <p className="alert alert-error">{r.error}</p>}
          </li>
        ))}
      </ul>
    </section>
  );
}
