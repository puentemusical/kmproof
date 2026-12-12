# KmProof on preprod

A real KmProof cycle on the Cardano **preprod** testnet, run with
`just -f off-chain/Justfile preprod-smoke` (`off-chain/scripts/preprod-smoke.ts`).

- **Date:** 2026-12-11T19:46:46.032Z
- **kmproof script address:** [`addr_test1wqh7afwykn744nccat4a83jct4ueas4eesan0qy82ph2rfcwpdp6j`](https://preprod.cardanoscan.io/address/addr_test1wqh7afwykn744nccat4a83jct4ueas4eesan0qy82ph2rfcwpdp6j)
- **Funder:** `addr_test1qzansucpxs762svurprzv5053h3ysnq2mhssfuxt37fml7asja4cay88aje506nryulsvf6ketp72lf8752s6fqqgcjqk298gr`
- **Worker and verifier:** accounts 1 and 2 of the funder's seed (three distinct
  keys), funded for this run and emptied back to the funder at the end (step 4).
- **Terms:** two destinations, PRE-001 (12 km) and PRE-002 (15 km), at 0.1 tADA
  per km; deadline 2 hours after the run.

| Step | What happened | Transaction |
|---|---|---|
| 0. fund | funder sends 6.000000 tADA to the worker and 5.000000 tADA to the verifier | [`50a393501d83192c…`](https://preprod.cardanoscan.io/transaction/50a393501d83192c36ca050be716b559ba6333cc1ee0b86f1bc19a74baf3487c) |
| 1. assign allowance | funder locks 4.359350 tADA (27 km x 0.100000 tADA + min-ADA reserve) | [`11bca38dcfe701bd…`](https://preprod.cardanoscan.io/transaction/11bca38dcfe701bdf32a7cff630bd953311e8d3e83e17e5910e038ea840d3261) |
| 2a. cycle A: register visit | worker registers PRE-001 (12 km): visit holds 2.613680 tADA (1.200000 tADA + 1.413680 tADA deposit) | [`67b78f9a55cce466…`](https://preprod.cardanoscan.io/transaction/67b78f9a55cce466877a68b4dce0829e4798b9c36535cbf9dc18b4d5da97fc64) |
| 2b. cycle A: approve | verifier approves: worker receives 2.613680 tADA | [`069568ea71d9335e…`](https://preprod.cardanoscan.io/transaction/069568ea71d9335ee7f7c6d6e270d812aebf66eff5e01a9bc37bbb416422456b) |
| 3a. cycle B: register visit | worker registers PRE-002 (15 km): visit holds 2.913680 tADA (1.500000 tADA + 1.413680 tADA deposit) | [`9dfdc9dfaf20d52c…`](https://preprod.cardanoscan.io/transaction/9dfdc9dfaf20d52c787741154eaad22afef6f592e589645b5768170448054f72) |
| 3b. cycle B: reject | verifier rejects: funder receives 1.500000 tADA, worker gets the 1.413680 tADA deposit back | [`c034c706b9b318bc…`](https://preprod.cardanoscan.io/transaction/c034c706b9b318bcf17f84d73bafac0f6a0ac03a52f911069d77474ad0860981) |
| 4. return (worker) | worker returns everything it holds (6.460104 tADA minus the fee) to the funder | [`d16633e404096fc7…`](https://preprod.cardanoscan.io/transaction/d16633e404096fc766ddd7e6996b3d256a40d612a99316b76b33682a397d2682) |
| 4. return (verifier) | verifier returns everything it holds (4.314201 tADA minus the fee) to the funder | [`62fbd53590785107…`](https://preprod.cardanoscan.io/transaction/62fbd53590785107a29c15a90fbfc5a5b276b43c7500b790c4007735a472c0d5) |

The allowance keeps its min-ADA reserve at the script address until its
deadline, when the funder reclaims it with
`just -f off-chain/Justfile preprod-smoke --reclaim` (appended below).

**Note: an earlier, failed run.** A first attempt funded the worker too little
for its first script transaction and stopped after assigning its allowance:
[`0a611d3d62cb607f…`](https://preprod.cardanoscan.io/transaction/0a611d3d62cb607fe1b7974590c682382c4d8eedfe2db2804aa0238bee991efe)
(4.359350 tADA). That allowance stays at the script address until its deadline
and is recovered by the same `--reclaim`.

## Reclaim after the deadline

- **Date:** 2026-12-12T01:27:28.431Z (`just -f off-chain/Justfile preprod-smoke --reclaim`)

| Step | What happened | Transaction |
|---|---|---|
| 5. reclaim | funder reclaims an allowance (4.359350 tADA, 27 km unused) | [`43e7fa6d22836a5b…`](https://preprod.cardanoscan.io/transaction/43e7fa6d22836a5bb3ce5181ebfdcd9a24eccd9777f0e08ca027f86ad6d73552) |
| 5. reclaim | funder reclaims an allowance (1.659350 tADA, 0 km unused) | [`922c888e259c4740…`](https://preprod.cardanoscan.io/transaction/922c888e259c474085965e95d3a9ff4d3be767b4dfb7b2b034eac4f94f8b3d54) |
