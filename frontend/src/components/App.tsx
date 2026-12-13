"use client";

import type { SettingsState } from "kmproof-off-chain";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import { I18nProvider, useT } from "@/i18n";
import { type KnownAccount, knownAccounts, rememberAccount } from "@/lib/accounts";
import { recentActivity, trustedUtxos } from "@/lib/activity";
import { type Chain, connectChain, contractFor, readSettings, walletAddress, walletUtxos } from "@/lib/chain";
import { type Collateral, NoCollateralError, resolveCollateral } from "@/lib/collateral";
import { errorText } from "@/lib/errors";
import { formatAda, formatTime } from "@/lib/format";
import { keyHashOf } from "@/lib/keys";
import { isLocalSite } from "@/lib/site";
import { dataFor, type Role, rolesOf, visibleRoles } from "@/lib/roles";
import { involves, type ActivityEvent } from "@/lib/txview";
import {
  availableWallets,
  type Cip30Api,
  enableWallet,
  lastWallet,
  type WalletInfo,
  wasEnabled,
  WrongNetworkError,
} from "@/lib/wallet";
import type { PublicConfig } from "@/server/deployment";

import { Activity } from "./Activity";
import { AddressLink, CopyButton, Key } from "./Bits";
import { FunderView } from "./FunderView";
import type { ViewContext } from "./shared";
import { TxFlowProvider } from "./TxFlow";
import { VerifierView } from "./VerifierView";
import { WorkerView } from "./WorkerView";

export function App({ config }: { config: PublicConfig }) {
  return (
    <I18nProvider>
      <Shell config={config} />
    </I18nProvider>
  );
}

function Shell({ config }: { config: PublicConfig }) {
  const t = useT();
  const chain = useMemo(
    () => (config.deployment && config.providerConfigured ? connectChain(config.deployment) : null),
    [config.deployment, config.providerConfigured],
  );
  const mismatch = chain && config.expectedAddress && chain.scriptAddress !== config.expectedAddress;

  return (
    <div className="page">
      <div className="demo-banner" role="note">
        <strong>{t.app.demoBanner}</strong>
        <span>{t.app.demoDetail}</span>
      </div>
      <header className="header">
        <div className="container header-inner">
          <div className="brand">
            <span className="brand-mark" aria-hidden>
              KP
            </span>
            <div>
              <div className="brand-name">{t.app.product}</div>
              <div className="brand-tagline">{t.app.tagline}</div>
            </div>
          </div>
          <div className="header-meta">
            <span className="chip">{t.status.networkName}</span>
          </div>
        </div>
      </header>

      <main className="container main">
        {!config.providerConfigured && (
          <Notice kind="error" title={t.setup.providerTitle}>
            {t.setup.providerBody}
          </Notice>
        )}
        {config.providerConfigured && !config.deployment && (
          <Notice kind="error" title={t.setup.deploymentTitle}>
            {t.setup.deploymentBody}
          </Notice>
        )}
        {mismatch && (
          <Notice kind="error" title={t.setup.mismatchTitle}>
            {t.setup.mismatchBody(chain.scriptAddress, config.expectedAddress!)}
          </Notice>
        )}
        {chain && <Ledger chain={chain} />}
      </main>

      <footer className="footer">
        <div className="container">
          <p>{t.app.footer}</p>
        </div>
      </footer>
    </div>
  );
}

type Wallet = { id: string; name: string; api: Cip30Api; address: string; key: string };

function Ledger({ chain }: { chain: Chain }) {
  const t = useT();
  // The app renders in the browser only (ClientApp), so `window` is there.
  const onePerSite = isLocalSite(window.location.hostname)
    ? t.wallet.oneAccountPerSite.local
    : t.wallet.oneAccountPerSite.hosted;

  // --- Chain state -----------------------------------------------------------
  const [settings, setSettings] = useState<SettingsState | null | undefined>(undefined);
  const [utxos, setUtxos] = useState<Awaited<ReturnType<typeof trustedUtxos>> | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [updatedAt, setUpdatedAt] = useState<number | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const [events, setEvents] = useState<ActivityEvent[] | null>(null);
  const [eventsError, setEventsError] = useState(false);

  const refresh = useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    try {
      const [state, listed] = await Promise.all([readSettings(chain), chain.reader.listUtxos()]);
      setSettings(state);
      setUtxos(await trustedUtxos(chain, listed));
      setUpdatedAt(Date.now());
    } catch (err) {
      setLoadError(errorText(err));
    } finally {
      setLoading(false);
    }
    try {
      setEvents(await recentActivity(chain));
      setEventsError(false);
    } catch {
      setEventsError(true);
    }
  }, [chain]);

  useEffect(() => {
    void refresh();
    const tick = setInterval(() => setNow(Date.now()), 15_000);
    const poll = setInterval(() => {
      if (document.visibilityState === "visible") void refresh();
    }, 60_000);
    return () => {
      clearInterval(tick);
      clearInterval(poll);
    };
  }, [refresh]);

  // --- Wallet ----------------------------------------------------------------
  const [wallets, setWallets] = useState<WalletInfo[]>([]);
  const [wallet, setWallet] = useState<Wallet | null>(null);
  const [walletError, setWalletError] = useState<string | null>(null);
  const [connecting, setConnecting] = useState<string | null>(null);
  const [accounts, setAccounts] = useState<KnownAccount[]>([]);
  const [notice, setNotice] = useState<string | null>(null);
  const lastHex = useRef<string | null>(null);

  const adopt = useCallback(
    async (id: string, name: string, api: Cip30Api) => {
      const address = await walletAddress(chain, api);
      const key = keyHashOf(address);
      if (!key) throw new Error("The wallet's address has no payment key");
      lastHex.current = await api.getChangeAddress();
      setAccounts(rememberAccount(address, key));
      setWallet({ id, name, api, address, key });
    },
    [chain],
  );

  const connect = useCallback(
    async (info: WalletInfo) => {
      setConnecting(info.id);
      setWalletError(null);
      try {
        await adopt(info.id, info.name, await enableWallet(info.id));
        lastWallet.set(info.id);
      } catch (err) {
        setWalletError(err instanceof WrongNetworkError ? t.wallet.wrongNetwork : `${t.wallet.declined} ${errorText(err)}`);
      } finally {
        setConnecting(null);
      }
    },
    [adopt, t],
  );

  useEffect(() => {
    // Wallets inject themselves shortly after load.
    setAccounts(knownAccounts());
    const found = () => setWallets(availableWallets());
    found();
    const timer = setTimeout(found, 800);
    const previous = lastWallet.get();
    if (previous) {
      void (async () => {
        await new Promise((r) => setTimeout(r, 900));
        const info = availableWallets().find((w) => w.id === previous);
        if (info && (await wasEnabled(info.id))) await connect(info);
      })();
    }
    return () => clearTimeout(timer);
  }, [connect]);

  // CIP-30 has no account-change event: check the address every few seconds.
  useEffect(() => {
    if (!wallet) return;
    const check = async () => {
      if (document.visibilityState !== "visible") return;
      try {
        const hex = await wallet.api.getChangeAddress();
        if (hex !== lastHex.current) {
          await adopt(wallet.id, wallet.name, wallet.api);
          setNotice(t.wallet.accountChanged);
          void refresh();
        }
      } catch {
        // The wallet revoked access (e.g. after an account switch): reconnect.
        setWallet(null);
      }
    };
    const timer = setInterval(check, 4_000);
    window.addEventListener("focus", check);
    return () => {
      clearInterval(timer);
      window.removeEventListener("focus", check);
    };
  }, [wallet, adopt, refresh, t]);

  // --- Collateral: the wallet's own, or a lovelace-only UTxO of >= 5 ADA -----
  // Checked on connect and on every refresh, so a missing one shows before any
  // action; each script transaction reads it again when it is built.
  const [collateral, setCollateral] = useState<Collateral | "missing" | null>(null);
  const findCollateral = useCallback(
    (api: Cip30Api) => resolveCollateral(api as never, () => walletUtxos(chain, api)),
    [chain],
  );
  useEffect(() => {
    if (!wallet) return;
    let live = true;
    setCollateral(null);
    findCollateral(wallet.api)
      .then((c) => live && setCollateral(c))
      .catch((err) => live && setCollateral(err instanceof NoCollateralError ? "missing" : null));
    return () => {
      live = false;
    };
  }, [wallet, updatedAt, findCollateral]);

  const disconnect = () => {
    lastWallet.set(null);
    setWallet(null);
  };

  // --- Roles -------------------------------------------------------------------
  const shown = useMemo(() => utxos?.shown ?? [], [utxos]);
  const roles = useMemo(() => (wallet ? rolesOf(wallet.key, shown) : []), [wallet, shown]);
  const tabs = visibleRoles(roles);
  const [tab, setTab] = useState<Role | null>(null);
  const active: Role = tab && tabs.includes(tab) ? tab : (roles[0] ?? "funder");
  useEffect(() => setTab(null), [wallet?.key]);

  const data = useMemo(() => (wallet ? dataFor(wallet.key, shown) : null), [wallet, shown]);
  const contract = useMemo(() => (wallet ? contractFor(chain, wallet.api) : null), [chain, wallet]);
  const myEvents = useMemo(
    () => (events && wallet ? events.filter((e) => involves(e, wallet.key)) : null),
    [events, wallet],
  );

  const paused = settings?.paused ?? true;
  const ctx: ViewContext | null =
    wallet && contract
      ? {
          self: wallet.key,
          contract,
          paused,
          now,
          accounts,
          collateral: async () => (await findCollateral(wallet.api)).utxo,
        }
      : null;

  return (
    <TxFlowProvider chain={chain} onConfirmed={() => void refresh()}>
      <section className="statusbar card">
        <dl className="kv kv-inline">
          <div>
            <dt>{t.status.protocol}</dt>
            <dd>
              {settings === undefined ? (
                <span className="badge badge-muted">{t.common.loading}</span>
              ) : settings === null ? (
                <span className="badge badge-muted">{t.status.unknown}</span>
              ) : settings.paused ? (
                <span className="badge badge-warn">{t.status.paused}</span>
              ) : (
                <span className="badge badge-ok">{t.status.active}</span>
              )}
              {settings?.pending && (
                <span className="small muted">
                  {" "}
                  {t.status.scheduled(settings.pending.paused, formatTime(settings.pending.applyAfter))}
                </span>
              )}
            </dd>
          </div>
          <div>
            <dt>{t.status.script}</dt>
            <dd>
              <AddressLink address={chain.scriptAddress} />
            </dd>
          </div>
          <div>
            <dt>{t.status.network}</dt>
            <dd>{t.status.networkName}</dd>
          </div>
        </dl>
        <div className="statusbar-actions">
          {updatedAt && <span className="small muted">{t.status.lastUpdated(formatTime(updatedAt))}</span>}
          <button type="button" className="btn btn-secondary btn-small" disabled={loading} onClick={() => void refresh()}>
            {loading ? t.status.refreshing : t.status.refresh}
          </button>
        </div>
      </section>

      {settings?.paused && <Notice kind="warn">{t.status.pausedNotice}</Notice>}
      {loadError && (
        <Notice kind="error" title={t.setup.loadError}>
          {loadError}
        </Notice>
      )}
      {utxos && utxos.hidden > 0 && <Notice kind="info">{t.origin.hidden(utxos.hidden)}</Notice>}
      {notice && (
        <Notice kind="info" onClose={() => setNotice(null)}>
          {notice}
        </Notice>
      )}

      {!wallet ? (
        <section className="card">
          <div className="card-head">
            <div>
              <h2>{t.wallet.connectTitle}</h2>
              <p className="hint">{t.wallet.connectBody}</p>
              <p className="hint">{onePerSite}</p>
            </div>
          </div>
          {wallets.length === 0 ? (
            <p className="alert alert-info">{t.wallet.noWallets}</p>
          ) : (
            <div className="wallets">
              {wallets.map((w) => (
                <button
                  key={w.id}
                  type="button"
                  className="btn btn-secondary wallet-btn"
                  disabled={connecting !== null}
                  onClick={() => void connect(w)}
                >
                  {w.icon && <img src={w.icon} alt="" width={20} height={20} />}
                  {connecting === w.id ? t.wallet.connecting : t.wallet.connect(w.name)}
                </button>
              ))}
            </div>
          )}
          {walletError && <p className="alert alert-error">{walletError}</p>}
        </section>
      ) : (
        <section className="card account">
          <dl className="kv kv-inline">
            <div>
              <dt>{t.wallet.account}</dt>
              <dd>
                <AddressLink address={wallet.address} /> <CopyButton value={wallet.address} />
              </dd>
            </div>
            <div>
              <dt>{t.wallet.key}</dt>
              <dd>
                <Key value={wallet.key} />
              </dd>
            </div>
            <div>
              <dt>{t.collateral.label}</dt>
              <dd>
                {collateral === null ? (
                  <span className="muted small">{t.collateral.checking}</span>
                ) : collateral === "missing" ? (
                  <span className="badge badge-warn">{t.collateral.missing}</span>
                ) : (
                  <span className="small">
                    {t.collateral.ready(
                      formatAda(collateral.utxo.value.lovelace),
                      collateral.source === "wallet" ? t.collateral.fromWallet : t.collateral.chosen,
                    )}
                  </span>
                )}
              </dd>
            </div>
            <div>
              <dt>{t.wallet.roles}</dt>
              <dd className="role-badges">
                {roles.length === 0 ? (
                  <span className="muted small">{t.wallet.noRoleYet}</span>
                ) : (
                  roles.map((r) => (
                    <span key={r} className="badge badge-role">
                      {t.roles[r]}
                    </span>
                  ))
                )}
              </dd>
            </div>
          </dl>
          <button type="button" className="btn btn-ghost btn-small" onClick={disconnect}>
            {t.wallet.disconnect}
          </button>
          <p className="hint account-hint">{onePerSite}</p>
        </section>
      )}

      {wallet && collateral === "missing" && (
        <Notice kind="warn" title={t.collateral.missingTitle}>
          {t.collateral.missingBody}
        </Notice>
      )}

      {ctx && data && (
        <>
          <nav className="tabs" role="tablist" aria-label={t.wallet.roles}>
            {tabs.map((r) => (
              <button
                key={r}
                type="button"
                role="tab"
                aria-selected={active === r}
                className={`tab${active === r ? " tab-active" : ""}`}
                onClick={() => setTab(r)}
              >
                <span className="tab-title">{t.roles[r]}</span>
                <span className="tab-hint">{t.roles[`${r}Hint`]}</span>
              </button>
            ))}
          </nav>
          {active === "funder" && <FunderView ctx={ctx} data={data.funder} />}
          {active === "worker" && <WorkerView ctx={ctx} data={data.worker} />}
          {active === "verifier" && <VerifierView ctx={ctx} data={data.verifier} />}
          <Activity events={myEvents} self={wallet!.key} error={eventsError} loading={loading} />
        </>
      )}
    </TxFlowProvider>
  );
}

function Notice({
  kind,
  title,
  children,
  onClose,
}: {
  kind: "info" | "warn" | "error";
  title?: string;
  children: React.ReactNode;
  onClose?: () => void;
}) {
  const t = useT();
  return (
    <div className={`alert alert-${kind} notice`} role={kind === "error" ? "alert" : "status"}>
      <div>
        {title && <strong className="notice-title">{title}</strong>}
        <p>{children}</p>
      </div>
      {onClose && (
        <button type="button" className="btn btn-ghost btn-small" onClick={onClose}>
          {t.common.close}
        </button>
      )}
    </div>
  );
}
