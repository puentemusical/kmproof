# KmProof attacks on preprod

Cheating transactions built by hand, skipping every check of the app and of
`KmProofContract`, and sent to the node without local evaluation: each one was
refused by the `kmproof` validator and never reached a block. Around them, an
honest cycle that did. Run with `just -f off-chain/Justfile preprod-attack`
(`off-chain/scripts/preprod-attack.ts`).

- **Date:** 2026-12-13T00:31:37.132Z
- **kmproof script address:** `addr_test1wqh7afwykn744nccat4a83jct4ueas4eesan0qy82ph2rfcwpdp6j`
- **Funder** (account 0): `addr_test1qzansucpxs762svurprzv5053h3ysnq2mhssfuxt37fml7asja4cay88aje506nryulsvf6ketp72lf8752s6fqqgcjqk298gr`
- **Worker** (account 1): `addr_test1qrrn7z3mzfwht2mzg43w942yzg6n6defcf28xmj6y70kjpn5lvhrtyzkfdl2fl53hr0vpdykf2z963c6gd3pez8xas4qpuelu3`
- **Verifier** (account 2): `addr_test1qrcwn4q6kudjmcvcm4eaeuk05n3ht5phq789vu0yjlw0ev355rvus9fghaa9fnsmzddwmfscyc7zc53je0a2s5ksj2xq8ys8yw`
- **Terms:** ATK-001 (12 km) and ATK-002 (15 km), 30 km in all at 0.1 tADA per
  km; deadline 2026-12-13T00:47:05.000Z.

## Attacks

| # | Attack | Rule that stops it | Node's answer | Transaction |
|---|---|---|---|---|
| c2 | worker registers ATK-002 with an altered visit datum: 10x the km and the amount (150 km, 15.000000 tADA) | R8 (visit datum must be derived from the allowance) | **Rejected by the node**: ValidationTagMismatch (IsValid True) · PlutusFailure · script 2feea5c4b4fd… · “terminated because of an error” (a failed expect) | `cd18994283e20095…`: not found on chain (404); collateral at stake 1.022525 tADA, unspent |
| a | worker approves its own visit V1 (signed by the worker, not the verifier) | A1 (signed by the destination's verifier) | **Rejected by the node**: ValidationTagMismatch (IsValid True) · PlutusFailure · script 2feea5c4b4fd… · “terminated because of an error” (a failed expect) | `455bda1321893b7e…`: not found on chain (404); collateral at stake 1.000283 tADA, unspent |
| b | verifier approves V1 but sends the 2.613680 tADA to its own address | A4 (worker paid at least amount + deposit) | **Rejected by the node**: ValidationTagMismatch (IsValid True) · PlutusFailure · script 2feea5c4b4fd… · “terminated because of an error” (a failed expect) | `b9899f2ff04b143d…`: not found on chain (404); collateral at stake 1.000283 tADA, unspent |
| c1 | worker registers ATK-001 again: 12 km with 3 km left in the allowance | R4 (km <= km_available) | **Rejected by the node**: ValidationTagMismatch (IsValid True) · PlutusFailure · script 2feea5c4b4fd… · “terminated because of an error” (a failed expect) | `9c8db94b2d6cbf0f…`: not found on chain (404); collateral at stake 1.022459 tADA, unspent |
| d | funder reclaims the allowance (1.959350 tADA) before its deadline | C2 (lower bound > deadline) | **Rejected by the node**: ValidationTagMismatch (IsValid True) · PlutusFailure · script 2feea5c4b4fd… · “terminated because of an error” (a failed expect) | `06c7a564485c81f1…`: not found on chain (404); collateral at stake 0.990911 tADA, unspent |
| e | verifier approves V1 and V2 in one tx, paying the worker once (2.913680 tADA) and keeping V1's 2.613680 tADA (double satisfaction) | G1 (exactly one script input) | **Rejected by the node**: ValidationTagMismatch (IsValid True) · PlutusFailure · script 2feea5c4b4fd… · “terminated because of an error” (a failed expect) | `ab05814db1de3d38…`: not found on chain (404); collateral at stake 1.509896 tADA, unspent |

How each attack was sent:

- **No local evaluation.** Built with Mesh's `TxBuilder` and `evaluator: null`;
  every script redeemer carries fixed execution units (mem 4000000,
  steps 1500000000), at least 2x what the honest transactions of this run
  were evaluated to (mem 311796, steps 123019074): the script failed on a
  rule, not on its budget. The node's answer is a phase-2 failure
  (`ValidationTagMismatch (IsValid True)`, `PlutusFailure`): no phase-1 error, so
  everything but the script's verdict was valid.
- **Which rule.** The validator is compiled without traces, so the node does
  not name the failing `expect`. Each attack changes one thing in a transaction
  the validator otherwise accepts (the honest steps below are those
  transactions), so the rule is the one that thing breaks.
- **Collateral never at risk.** A transaction that states `isValid = true` and
  fails a script is refused when it enters the node's mempool: it is never
  relayed and never in a block, and collateral is only taken from a
  transaction in a block marked `isValid = false`. Each attack also had a
  collateral return, so at most its total collateral (150 % of its fee) could
  ever have been taken; its collateral UTxO was checked unspent right after the
  refusal.
- **Before sending**, the same transaction was evaluated locally (pre-flight)
  and had to fail as a script failure; one that passed would not have been sent.

## Honest transactions (confirmed)

| Step | What happened | Transaction |
|---|---|---|
| 0. fund | funder sends 14.000000 tADA to the worker and 8.000000 tADA to the verifier | [`ff3cc1da88c1b6fa…`](https://preprod.cardanoscan.io/transaction/ff3cc1da88c1b6faa3357b70c20b1d36873d656f10f08f448aca358230c752d4) |
| 1. assign | funder locks 4.659350 tADA (30 km x 0.100000 tADA + min-ADA reserve), deadline 2026-12-13T00:47:05.000Z | [`939737bd37182462…`](https://preprod.cardanoscan.io/transaction/939737bd371824629f121d29be58c07be73dd04e944db7b59fccef69e8089496) |
| 2. register V1 | worker registers ATK-001 (12 km): visit holds 2.613680 tADA (1.200000 tADA + 1.413680 tADA deposit) | [`8d20002d308fd0f8…`](https://preprod.cardanoscan.io/transaction/8d20002d308fd0f8b1bbeb7d3f4bf4217836927e1ce59179a41cccc6bdcf17b2) |
| 3. register V2 | worker registers ATK-002 (15 km): visit holds 2.913680 tADA (1.500000 tADA + 1.413680 tADA deposit); 3 km left | [`52a78dd97b5cf4c3…`](https://preprod.cardanoscan.io/transaction/52a78dd97b5cf4c377976b856dc537928e0ac249827adf9b5f1ffb72f282e826) |
| 4. approve V1 | verifier approves V1: worker receives 2.613680 tADA | [`25e11192b031f0d7…`](https://preprod.cardanoscan.io/transaction/25e11192b031f0d7254858c45b6985711aa3fcc3aacba5cbe0a2b9c3cf526f85) |
| 5. reject V2 | verifier rejects V2: funder receives 1.500000 tADA, worker gets the 1.413680 tADA deposit back | [`a465769c805a9f78…`](https://preprod.cardanoscan.io/transaction/a465769c805a9f784cfb0a2feff13b3a0b5335e6a53b04531e2b50d61809362f) |
| 6. return (worker) | worker returns what the run left it (14.461253 tADA) to the funder; it keeps its 7.814831 tADA from before, less the fee | [`d0435244b4cf885c…`](https://preprod.cardanoscan.io/transaction/d0435244b4cf885c671bb85e77b04eb31d1896d34c5dc7057d87a7717b61bf3a) |
| 6. return (verifier) | verifier returns what the run left it (7.314632 tADA) to the funder; it keeps its 8.977559 tADA from before, less the fee | [`62ec08949d682882…`](https://preprod.cardanoscan.io/transaction/62ec08949d68288261d091fb559027a0bebc62544b5e0a8e8394c8cb3e12567a) |
| 7. reclaim | after the deadline, funder reclaims the allowance (1.959350 tADA, 3 km unused) | [`bad6e14ae5a3738f…`](https://preprod.cardanoscan.io/transaction/bad6e14ae5a3738f9fcd3c17429bf9c3dfbd92b730db1e9b08dbc30da601f9d5) |
