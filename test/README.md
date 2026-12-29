# Tests

`wallet-test.js` opens a tool page in Chromium and gives it a mock wallet as `window.ethereum`. `sign.py` signs what the page asks to sign. Its key is made on the first run, stays in `test/key.txt` (git-ignored) and holds no funds.

Signed actions go to the live Hyperliquid API. Transactions of the HyperEVM tools are recorded and never sent.

## Setup

Python 3 and Node.js are needed. In `test/`:

```
python3 -m venv venv
venv/bin/pip install eth-account
npm install --no-save playwright
npx playwright install chromium
```

## Run

Against the pages of this repository, from `test/`:

```
node wallet-test.js .. /pages/hype-core-to-evm.html '[["click","#connect"],["wait",5000],["fill","#amount","0.01"],["click","#send"],["wait",5000]]' 0x2222222222222222222222222222222222222222
```

Against the live site:

```
node wallet-test.js https://banochkin.com /tools/hype-core-to-evm/ '[["click","#connect"],["wait",5000],["fill","#amount","0.01"],["click","#send"],["wait",5000]]' 0x2222222222222222222222222222222222222222
```

The last argument is the address the wallet reports. A page does not ask for a signature when the amount is above the balance, and the throwaway address is empty, so the test shows the page an address with a balance. `0x2222…2222` is the HYPE system address. The signature still comes from the throwaway key, so nothing on the shown address can move.

The steps are `click`, `fill`, `select`, `wait` (milliseconds), `text` (prints an element) and `shot` (saves a screenshot).

## A passing answer

`log` in the output is an error that names the address in `signer`:

```
"signer": "0x17Ff0d9d7aE11CB207A8798E3E347567DB0b12eC",
...
"log": "Response:\n{\n  \"status\": \"err\",\n  \"response\": \"Must deposit before performing actions. User: 0x17ff0d9d7ae11cb207a8798e3e347567db0b12ec\"\n}"
```

The API recovers the signer from the signature and the action. If a field, a type or their order is wrong, it recovers some other address, and the one in the answer differs from `signer`.

`console` should be empty: a script or a request blocked by the page's CSP shows up there. `hosts` lists every host the page called.

For the HyperEVM tools look at `transactions`: `to`, `value` and `data` are what the wallet would have sent. Their log ends with `test wallet: transaction not sent`. For example:

```
node wallet-test.js .. /pages/whype-unwrap.html '[["click","#connect"],["wait",5000],["fill","#wrap-amount","0.01"],["click","#wrap"],["wait",6000]]' 0x2222222222222222222222222222222222222222
```
