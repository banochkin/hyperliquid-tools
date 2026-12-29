// HYPE from the HyperCore spot balance to the same address on HyperEVM.
const HYPE_SYSTEM_ADDRESS = '0x2222222222222222222222222222222222222222';
const HYPE_TOKEN = 'HYPE:0x0d01dc56dcaaca66ad901c959b4011ec';

// The SDK's SEND_ASSET_SIGN_TYPES.
const SEND_ASSET = [
  { name: 'hyperliquidChain', type: 'string' },
  { name: 'destination', type: 'string' },
  { name: 'sourceDex', type: 'string' },
  { name: 'destinationDex', type: 'string' },
  { name: 'token', type: 'string' },
  { name: 'amount', type: 'string' },
  { name: 'fromSubAccount', type: 'string' },
  { name: 'nonce', type: 'uint64' },
];

let available = null;
$('dest').textContent = HYPE_SYSTEM_ADDRESS;

async function refresh() {
  const spot = await info({ type: 'spotClearinghouseState', user: account });
  const hype = (spot.balances || []).find(b => b.coin === 'HYPE');
  // Under portfolio margin a hold can be negative (room to borrow) and a total can be a debt:
  // only the account's own HYPE is offered.
  const held = hype ? balanceUnits(hype.hold.replace('-', ''), 8) : 0n;
  const hold = hype && !hype.hold.startsWith('-') ? held : 0n;
  const free = hype && !hype.total.startsWith('-') ? balanceUnits(hype.total, 8) - hold : 0n;
  available = fromUnits(free > 0n ? free : 0n, 8);
  $('core').textContent = hype ? hype.total + (hold ? ' (hold ' + hype.hold + ')' : '') : '0';
  $('evm').textContent = fromUnits(BigInt(await rpc('eth_getBalance', [account, 'latest'])), 18);
}

$('max').onclick = () => { if (available !== null) $('amount').value = available; };

on('send', async () => {
  const amount = readAmount('amount');
  if (toUnits(amount, 8) > toUnits(available, 8)) throw new Error(M.tooMuch);
  log(M.check + '\n' + amount + ' HYPE -> ' + HYPE_SYSTEM_ADDRESS);
  // sendAsset spot -> spot works in every account mode; spotSend is refused on unified accounts.
  const out = await signAndSend('HyperliquidTransaction:SendAsset', SEND_ASSET, {
    type: 'sendAsset',
    destination: HYPE_SYSTEM_ADDRESS,
    sourceDex: 'spot',
    destinationDex: 'spot',
    token: HYPE_TOKEN,
    amount,
    fromSubAccount: '',
    nonce: Date.now(),
  });
  if (out.status === 'ok') { await new Promise(r => setTimeout(r, 2500)); await refresh(); }
});
