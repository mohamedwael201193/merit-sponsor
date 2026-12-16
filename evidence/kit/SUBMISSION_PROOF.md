# Submission Boundary & Fee Attribution Proof

- **Environment**: Pharos Atlantic Testnet (Chain ID `688689`)
- **Secret Scan**: Passed configured-key and assignment checks
- **Attribution Method**: Per-transaction `0x53` envelope, `receipt.gasUsed * effectiveGasPrice`, sender balance delta, and decoded Payer policy logs (independent of shared Vault balance noise).

## Confirmed On-Chain Transactions

| Step / Boundary | Type | Receipt Status | Sender | Actual Gas Fee | Fee Bearer | Explorer Link |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| `01-identity-and-call-isolation/cSpoofAttempt` | `0x53` | REVERTED (0x0) | `0xA4A5a089...` | `0.000029488 PROS` | Sender (0xA4A5a089cC9992694C6f635762fCa79243F7F29F) | [0xc801fe6abc...](https://atlantic.pharosscan.xyz/tx/0xc801fe6abcafeac2273dac7a9c40098c3f20566ea55016f21c27fbdcac829355) |
| `01-identity-and-call-isolation/aTamperAttempt` | `0x53` | REVERTED (0x0) | `0xaD0BDb1B...` | `0.000028491 PROS` | Sender (0xaD0BDb1B2bf010593eFd064b3530Ff09571a5cD9) | [0x77c24f0934...](https://atlantic.pharosscan.xyz/tx/0x77c24f09343b487bf83cd3f3784b626d405bfc957682e0b08b00f7627a42593a) |
| `01-identity-and-call-isolation/bControlAttempt` | `0x53` | SUCCESS (0x1) | `0x64BEB768...` | `0.000034266 PROS` | Payer (0xfa219F1493D5ee63cEbC266327E40F0A299D431B) via SponsorRegistry | [0xcb7a99fd6d...](https://atlantic.pharosscan.xyz/tx/0xcb7a99fd6da140f1e48903fe04ff5ae921365c87dae315e67a409d250d96cde4) |
| `02-revert-and-ledger-forensics/aRevertStep` | `0x53` | REVERTED (0x0) | `0xaD0BDb1B...` | `0.000034233 PROS` | Payer (0xfa219F1493D5ee63cEbC266327E40F0A299D431B) via SponsorRegistry | [0x20d429f34a...](https://atlantic.pharosscan.xyz/tx/0x20d429f34a8dc0c962211b43156a1730f1c345de766d734afb1984e82b477bcc) |
| `02-revert-and-ledger-forensics/aDirectWillPayStep` | `0x2` | SUCCESS (0x1) | `0xaD0BDb1B...` | `0.00002995 PROS` | Sender (0xaD0BDb1B2bf010593eFd064b3530Ff09571a5cD9) | [0x56e4a06143...](https://atlantic.pharosscan.xyz/tx/0x56e4a06143803a2da5e27f88c30533aa64ba53f8cc5783f62fe2e71d88c9aa14) |

## Reproduction Commands

```bash
cp .env.example .env   # Reviewer populates held-back A / B / C test keys
npm ci
./lab preflight
npm run challenge:01 -- --broadcast
npm run challenge:02 -- --broadcast
```
