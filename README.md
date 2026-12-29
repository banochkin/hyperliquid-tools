# Hyperliquid tools

English | [Русский](docs/README.ru.md)

Seven one-file web pages that let a wallet act on Hyperliquid directly: move tokens between HyperCore and HyperEVM, withdraw USDC, send tokens, unstake HYPE. They are for the case when app.hyperliquid.xyz refuses an address or a region. The balance still belongs to the address, and the network accepts the same action signed by the wallet.

- The private key and the seed phrase stay in the wallet. A page sees the public address and the signatures or transaction hashes the wallet returns.
- Each page is one HTML file: no script files, no stylesheets, no counters.
- A Content-Security-Policy names the page's script and style by SHA-256 and lists the hosts the page may call: `api.hyperliquid.xyz`, `rpc.hyperliquid.xyz` or both.

## Tools

| Tool | What it does |
|---|---|
| [HYPE: Core to EVM](https://banochkin.com/tools/hype-core-to-evm/) | Moves HYPE from the HyperCore spot balance to the same address on HyperEVM |
| [Hyperliquid: Core to EVM](https://banochkin.com/tools/hyperliquid-core-to-evm/) | Moves USDC, USDT0, HYPE, UBTC or any other linked token from HyperCore to HyperEVM |
| [HyperEVM to HyperCore](https://banochkin.com/tools/hyperevm-to-hypercore/) | Moves HYPE, USDC or any linked token from HyperEVM to the HyperCore spot balance |
| [Hyperliquid: withdraw USDC](https://banochkin.com/tools/hyperliquid-withdraw-usdc/) | Withdraws USDC from Hyperliquid to an Arbitrum address |
| [Hyperliquid: send tokens](https://banochkin.com/tools/hyperliquid-send/) | Sends a spot token to another Hyperliquid address |
| [Hyperliquid: unstake HYPE](https://banochkin.com/tools/hyperliquid-unstake/) | Unstakes HYPE from a validator, moves it to spot and shows the unstake queue |
| [WHYPE to HYPE](https://banochkin.com/tools/whype-unwrap/) | Unwraps WHYPE to HYPE and wraps HYPE to WHYPE on HyperEVM |

## How to check that the page runs this code

The script of a page is `src/hyperliquid.js`, an empty line and `src/<tool>.js`. Its hash is the only entry in `script-src` of the page's CSP, so the browser runs a script with this hash and refuses any other. The same hash is in [`hashes.json`](hashes.json).

Recompute it from the source:

```
{ cat src/hyperliquid.js; echo; cat src/hype-core-to-evm.js; } | openssl dgst -sha256 -binary | openssl base64
```

```
7+nG1Sip7UDg4/E7LaeW9VjokKl9kAxCBeVMA9Bm0GY=
```

Then read it from the live page:

```
curl -s https://banochkin.com/tools/hype-core-to-evm/ | grep -o "script-src '[^']*'"
```

```
script-src 'sha256-7+nG1Sip7UDg4/E7LaeW9VjokKl9kAxCBeVMA9Bm0GY='
```

In a browser, open the page source: the CSP is the first `<meta>` tag. For another tool, change the name in both commands. The English and Russian pages run the same script, so a tool has one hash.

## Run it yourself

The files in `pages/` are standalone (`pages/ru/` has them in Russian). Put one on any host with https and open it in the browser where the wallet lives; on a phone that is the wallet's built-in browser. Opening the file from disk does not work: wallets do not connect to `file://` pages.

## How it works

**HyperCore actions.** Transfers from HyperCore, withdrawals and unstaking are what Hyperliquid calls user-signed actions. The page builds the action, asks the wallet for an EIP-712 signature (`eth_signTypedData_v4`) and posts both to `https://api.hyperliquid.xyz/exchange`. The structures are the ones the official [Python SDK](https://github.com/hyperliquid-dex/hyperliquid-python-sdk) signs. The SDK has no `cWithdraw`, the second step of unstaking: its fields come from the API docs.

| Tool | Action |
|---|---|
| `hype-core-to-evm`, `hyperliquid-core-to-evm` | `sendAsset` to the token's system address |
| `hyperliquid-send` | `sendAsset` to the recipient |
| `hyperliquid-withdraw-usdc` | `withdraw3`; `sendAsset` to move USDC from spot to perps on a standard account |
| `hyperliquid-unstake` | `tokenDelegate` with `isUndelegate: true`, then `cWithdraw` |

Transfers use `sendAsset` and not `spotSend`, because unified accounts reject `spotSend`.

**HyperEVM transactions.** `hyperevm-to-hypercore` and `whype-unwrap` send ordinary HyperEVM transactions through the wallet (`eth_sendTransaction`): a transfer to the token's system address, `approve` and `deposit` for USDC, `withdraw` and `deposit` on the WHYPE contract. Gas is paid in HYPE.

`src/hyperliquid.js` holds what the tools share: API calls, amounts, signing, transactions. Amounts are counted in integers of the smallest unit, not in floats.

## Tests

`test/` opens a page in Chromium with a mock wallet that signs with a throwaway key, and sends the signed action to the live API. The API answers with the address it recovered from the signature. When that is the address of the throwaway key, the page has built the action the way the network reads it. Setup and commands are in [`test/README.md`](test/README.md).

## License

[MIT](LICENSE)

Made by banochkin.com DAO. All the tools are at [banochkin.com/tools](https://banochkin.com/tools/).
