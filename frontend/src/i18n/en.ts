// Every user-facing text of the app. Components never hold literal UI text:
// they read it from here through useT(). To add a language, copy this file
// (e.g. es.ts), translate the values keeping the keys and the functions'
// parameters, and register it in ./index.tsx; the `Messages` type makes the
// compiler list anything missing.

export const en = {
  app: {
    product: "KmProof",
    tagline: "Field-work reimbursement ledger",
    demoBanner: "Preprod testnet · fictional demo data",
    demoDetail: "Test ADA only. Workers, sites and distances shown here are fictional.",
    footer: "KmProof runs on the Cardano preprod testnet. Amounts are test ADA (tADA) and have no value.",
    sourceLink: "Protocol specification",
  },

  status: {
    protocol: "Protocol",
    active: "Active",
    paused: "Paused",
    unknown: "Unknown",
    pausedNotice:
      "The protocol is paused by its administrator. Registering and approving visits are disabled; rejecting and reclaiming still work, so no funds are locked by a pause.",
    scheduled: (paused: boolean, at: string) =>
      `Scheduled change: ${paused ? "pause" : "resume"} from ${at}`,
    script: "Script address",
    network: "Network",
    networkName: "Cardano preprod",
    lastUpdated: (at: string) => `Updated ${at}`,
    refresh: "Refresh",
    refreshing: "Refreshing…",
  },

  setup: {
    providerTitle: "Chain provider not configured",
    providerBody:
      "Copy frontend/.env.example to frontend/.env.local, set DEMETER_API_KEY (or CHAIN_PROVIDER=blockfrost and BLOCKFROST_PROJECT_ID) for preprod, and restart with `just frontend`. The key stays on the server.",
    deploymentTitle: "Deployment not found",
    deploymentBody:
      "off-chain/settings.json is missing, so the app cannot tell which KmProof instance to use. It is committed in the repository; restore it and restart.",
    mismatchTitle: "Script address mismatch",
    mismatchBody: (computed: string, expected: string) =>
      `This build computes the script address ${computed}, but the deployed one is ${expected}. The validator was probably compiled with another Aiken version: lists will be empty and transactions would go to another script. Rebuild with the pinned toolchain (see README).`,
    loadError: "Could not read the chain",
  },

  wallet: {
    connectTitle: "Connect a wallet",
    connectBody:
      "Connect a CIP-30 wallet set to the preprod network. Your role is detected from the allowances and visits on chain that name your key.",
    noWallets:
      "No CIP-30 wallet found in this browser. Install Lace (lace.io), switch it to Preprod, and reload the page.",
    connect: (name: string) => `Connect ${name}`,
    connecting: "Waiting for the wallet…",
    disconnect: "Disconnect",
    account: "Connected account",
    key: "Payment key",
    roles: "Roles",
    noRoleYet: "No allowance or visit names this key yet. You can assign an allowance as a funder.",
    wrongNetwork:
      "The wallet is on mainnet. Switch it to the Preprod testnet and connect again.",
    accountChanged: "The wallet's account changed. Data reloaded for the new account.",
    declined: "The wallet did not grant access.",
    // Lace authorizes one account per site; the way around it depends on
    // where the app is served (lib/site.ts).
    oneAccountPerSite: {
      local:
        "Lace authorizes one account per site. To act in another role, open the app at the other address (http://localhost:3000 or http://127.0.0.1:3000), or revoke this site in Lace → Settings → Authorized DApps and connect again.",
      hosted:
        "Lace authorizes one account per site. To act in another role, revoke this site in Lace → Settings → Authorized DApps and connect again with the other account, or open the app in another browser profile with its own Lace.",
    },
    you: "you",
  },

  roles: {
    funder: "Funder",
    worker: "Worker",
    verifier: "Verifier",
    funderHint: "Locks allowances, defines destinations and verifiers, reclaims after the deadline.",
    workerHint: "Registers visits against an allowance; is paid when a visit is approved.",
    verifierHint: "Approves or rejects the visits to the destinations they verify.",
  },

  common: {
    worker: "Worker",
    funder: "Funder",
    verifier: "Verifier",
    destination: "Destination",
    destinations: "Destinations",
    km: "km",
    kmRoundTrip: "Round trip",
    kmAvailable: "km available",
    rate: "Rate",
    perKm: "per km",
    amount: "Amount",
    deposit: "Deposit",
    locked: "Locked",
    period: "Period",
    start: "Start",
    deadline: "Deadline",
    status: "Status",
    actions: "Actions",
    transaction: "Transaction",
    date: "Date",
    none: "None",
    cancel: "Cancel",
    close: "Close",
    view: "View on Cardanoscan",
    copy: "Copy",
    copied: "Copied",
    loading: "Loading…",
    of: "of",
    expired: "Past deadline",
    open: "Open",
  },

  badges: {
    awaiting: "Awaiting verifier",
    active: "Active",
    exhausted: "No km left",
    reclaimable: "Reclaimable",
    expired: "Expired",
  },

  funder: {
    title: "Funder",
    assignTitle: "Assign an allowance",
    assignHint:
      "Locks km × rate in the script for one worker. Each destination has a round-trip distance and the verifier who confirms visits there.",
    workerField: "Worker",
    workerPlaceholder: "addr_test1… or payment key hash",
    kmTotalField: "Total km",
    rateField: "Rate (tADA per km)",
    startField: "Period start",
    deadlineField: "Deadline",
    localTime: (zone: string) => `Local time (${zone})`,
    destinationsField: "Destinations",
    codeField: "Site code",
    codePlaceholder: "e.g. SITE-014",
    kmField: "Round trip (km)",
    verifierField: "Verifier",
    addDestination: "Add destination",
    removeDestination: "Remove",
    knownAccounts: "Accounts connected in this browser",
    fillDemo: "Fill fictional demo values",
    summary: (km: string, rate: string, total: string) =>
      `${km} km × ${rate} = ${total}, plus a min-ADA reserve that returns to you on reclaim.`,
    review: "Review transaction",
    allowancesTitle: "Allowances you fund",
    allowancesEmpty: "You fund no open allowance.",
    visitsTitle: "Visits awaiting verification",
    visitsEmpty: "No pending visit on your allowances.",
    reclaim: "Reclaim",
    reclaimAfter: (at: string) => `Reclaimable after ${at}`,
    errors: {
      worker: "Enter the worker's preprod address or 56-character key hash.",
      verifier: (row: number) => `Destination ${row}: enter the verifier's preprod address or key hash.`,
      code: (row: number) => `Destination ${row}: enter a site code (1–32 bytes).`,
      codeUnique: "Site codes must be unique.",
      km: (row: number) => `Destination ${row}: the round trip must be a whole number of km above 0.`,
      kmTotal: "Total km must be a whole number above 0.",
      rate: "The rate must be above 0 and have at most 6 decimals.",
      period: "The deadline must be after the start, and in the future.",
    },
  },

  worker: {
    title: "Worker",
    allowancesTitle: "Your allowances",
    allowancesEmpty: "No open allowance names you as worker.",
    registerTitle: "Register a visit",
    chooseDestination: "Destination",
    choosePlaceholder: "Choose a destination",
    option: (code: string, km: string, amount: string) => `${code} · ${km} km · ${amount}`,
    register: "Review registration",
    notStarted: (at: string) => `The period starts ${at}.`,
    notEnoughKm: "Not enough km left for this destination.",
    depositNote:
      "Registering reserves the trip's amount from the allowance and asks you for a small min-ADA deposit, returned to you whatever the outcome.",
    visitsTitle: "Your pending visits",
    visitsEmpty: "No visit awaiting verification.",
  },

  verifier: {
    title: "Verifier",
    pendingTitle: "Visits awaiting your decision",
    pendingEmpty: "No visit is waiting for you.",
    destinationsTitle: "Destinations you verify",
    destinationsEmpty: "No allowance names you as verifier.",
    approve: "Approve",
    reject: "Reject",
    decisionHint:
      "Approve pays the worker the trip's amount. Reject returns the amount to the funder. In both cases the worker gets the deposit back.",
  },

  activity: {
    title: "Recent activity",
    hint: "The latest transactions at the script address that involve you, read from the chain.",
    empty: "No recent activity involving this key.",
    loadError: "Could not load the activity.",
    kinds: {
      assigned: "Allowance assigned",
      registered: "Visit registered",
      approved: "Visit approved",
      rejected: "Visit rejected",
      reclaimedVisit: "Visit reclaimed",
      reclaimedAllowance: "Allowance reclaimed",
    },
  },

  review: {
    title: "Review transaction",
    building: "Building the transaction…",
    fee: "Network fee",
    effects: "What happens",
    validity:
      "The transaction is valid for about 3 minutes. If the wallet takes longer, build it again.",
    sign: "Sign with wallet",
    assign: (total: string, worker: string) => `You lock ${total} for worker ${worker}.`,
    assignTerms: (km: string, rate: string, deadline: string) =>
      `${km} km in total at ${rate} per km, until ${deadline}.`,
    destinationsTitle: "Destinations",
    destinationLine: (code: string, km: string, verifier: string) =>
      `${code} · ${km} km round trip · verifier ${verifier}`,
    register: (code: string, amount: string, deposit: string) =>
      `A visit to ${code} reserves ${amount} from the allowance. You add a ${deposit} deposit, returned whatever the outcome.`,
    approve: (worker: string, total: string, address: string) =>
      `Worker ${worker} receives ${total} (amount and deposit) at ${address}.`,
    reject: (funder: string, amount: string, funderAddress: string, worker: string, deposit: string, workerAddress: string) =>
      `Funder ${funder} receives ${amount} back at ${funderAddress}; worker ${worker} receives the ${deposit} deposit back at ${workerAddress}.`,
    reclaimAllowance: (total: string) => `You recover the ${total} left in the allowance.`,
    reclaimVisit: (amount: string, deposit: string, workerAddress: string) =>
      `You recover ${amount}; the worker receives the ${deposit} deposit back at ${workerAddress}.`,
    payoutNote:
      "Payments go to the address each party used on chain (stake key included), so their wallet shows them.",
  },

  tx: {
    title: "Transactions",
    building: "Building",
    signing: "Waiting for signature",
    submitting: "Submitting",
    confirming: "Waiting for confirmation",
    confirmed: "Confirmed",
    failed: "Failed",
    cancelled: "Cancelled",
    cancelledNote: "Cancelled in the wallet; nothing was submitted.",
    hash: "Transaction hash",
    busy: "Another transaction is in progress.",
    labels: {
      assign: "Assign allowance",
      register: "Register visit",
      approve: "Approve visit",
      reject: "Reject visit",
      reclaim: "Reclaim",
    },
  },

  errors: {
    declined: "Signing was cancelled in the wallet.",
    funds:
      "The wallet does not hold enough tADA for this transaction (amount, fee and change). Fund this account from the preprod faucet or another account.",
    collateral:
      "The transaction's collateral could not be set up. The app needs a UTxO of this account holding only ADA, at least 2 tADA: send one to this account and try again.",
    expired: "The transaction expired before it was submitted. Build it again.",
    paused: "The protocol is paused: this action is disabled until it resumes.",
    generic: (message: string) => `The transaction failed: ${message}`,
  },

  collateral: {
    label: "Collateral",
    checking: "Checking…",
    ready: (amount: string, source: string) => `${amount} UTxO, ${source}`,
    fromWallet: "set in the wallet",
    chosen: "chosen from this account",
    missing: "None available",
    missingTitle: "No collateral available for script transactions",
    missingBody:
      "Registering, approving, rejecting and reclaiming run the script, so they need collateral: a UTxO of this account holding only ADA, at least 2 tADA. Send 2 tADA or more to this account (from another account or the preprod faucet), then press Refresh. The wallet's own collateral setting is not needed.",
    review: (atStake: string, utxo: string) =>
      `${atStake} at stake from a ${utxo} UTxO; the rest comes back in a collateral return. Forfeited only if a script fails, and the scripts were evaluated before signing.`,
  },

  origin: {
    hidden: (count: number) =>
      `${count} UTxO${count === 1 ? "" : "s"} at the script address ${count === 1 ? "is" : "are"} hidden: not created through the protocol (see the spec, "Unchecked creation").`,
  },
};

export type Messages = typeof en;
