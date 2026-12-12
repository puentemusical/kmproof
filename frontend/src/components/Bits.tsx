"use client";

import { useState } from "react";

import { useT } from "@/i18n";
import { EXPLORER_ADDRESS, EXPLORER_TX } from "@/lib/chain";
import { shorten } from "@/lib/format";

/** A payment key hash, shortened, with "you" when it is the connected key. */
export function Key({ value, self }: { value: string; self?: string }) {
  const t = useT();
  return (
    <span className="mono" title={value}>
      {shorten(value, 6, 4)}
      {self === value && <span className="you"> ({t.wallet.you})</span>}
    </span>
  );
}

export function TxLink({ hash }: { hash: string }) {
  const t = useT();
  return (
    <a className="mono" href={`${EXPLORER_TX}${hash}`} target="_blank" rel="noreferrer" title={t.common.view}>
      {shorten(hash, 8, 6)}
    </a>
  );
}

export function AddressLink({ address, full }: { address: string; full?: boolean }) {
  return (
    <a className="mono" href={`${EXPLORER_ADDRESS}${address}`} target="_blank" rel="noreferrer" title={address}>
      {full ? address : shorten(address, 14, 8)}
    </a>
  );
}

export function CopyButton({ value }: { value: string }) {
  const t = useT();
  const [done, setDone] = useState(false);
  return (
    <button
      type="button"
      className="btn btn-ghost btn-small"
      onClick={() => {
        void navigator.clipboard?.writeText(value).then(() => {
          setDone(true);
          setTimeout(() => setDone(false), 1500);
        });
      }}
    >
      {done ? t.common.copied : t.common.copy}
    </button>
  );
}

export function Empty({ children }: { children: React.ReactNode }) {
  return <p className="empty">{children}</p>;
}
