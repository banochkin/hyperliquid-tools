// USDC from Hyperliquid to an Arbitrum address: the SDK's withdraw_from_bridge.
const USDC_TOKEN = 'USDC:0x6d1e7cde53ba9467b783cb7c530ce054';
const DECIMALS = 6;
const FEE = toUnits('1', DECIMALS); // the bridge keeps 1 USDC out of the amount signed

// The SDK's WITHDRAW_SIGN_TYPES.
const WITHDRAW = [
  { name: 'hyperliquidChain', type: 'string' },
  { name: 'destination', type: 'string' },
  { name: 'amount', type: 'string' },
  { name: 'time', type: 'uint64' },
];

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

let available = 0n; // what withdraw3 can take, in units of 0.000001 USDC
let spotOnly = 0n;  // USDC a standard account has to move to perps first
let filled = '';    // the address the page itself put into the destination

// Spot USDC that is not on hold. A portfolio margin account can have a negative
// total (a loan) or a negative hold (room to borrow): only its own USDC counts here.
function freeSpot(spot) {
  const usdc = (spot.balances || []).find(b => b.coin === 'USDC');
  if (!usdc) return 0n;
  const total = balanceUnits(usdc.total, DECIMALS);
  const hold = balanceUnits(usdc.hold, DECIMALS);
  const free = hold > 0n ? total - hold : total;
  return free > 0n ? free : 0n;
}

async function refresh() {
  const [mode, perps, spot] = await Promise.all([
    info({ type: 'userAbstraction', user: account }),
    info({ type: 'clearinghouseState', user: account }),
    info({ type: 'spotClearinghouseState', user: account }),
  ]);
  // Unified and portfolio margin accounts have one USDC balance and the API reports it
  // as spot. In the other modes withdraw3 takes from perps, and spot is a separate pocket.
  const single = mode === 'unifiedAccount' || mode === 'portfolioMargin';
  const free = freeSpot(spot);
  available = single ? free : balanceUnits(perps.withdrawable, DECIMALS);
  spotOnly = single ? 0n : free;
  $('mode').textContent = { unifiedAccount: UI.unified, portfolioMargin: UI.portfolio }[mode] || UI.standard;
  $('available').textContent = fromUnits(available, DECIMALS) + ' USDC';
  $('spot').textContent = fromUnits(spotOnly, DECIMALS) + ' USDC';
  $('spot-box').hidden = spotOnly === 0n;
  // Follow a change of account in the wallet, but never overwrite what the user typed.
  if (['', filled].includes($('dest').value.trim())) $('dest').value = filled = account;
}

// The exchange accepted the action: say what happens next, then show the new balances.
async function accepted(out, text) {
  if (out.status !== 'ok') return;
  $('log').textContent += '\n\n' + text;
  await new Promise(r => setTimeout(r, 2500));
  await refresh();
}

$('max').onclick = () => { $('amount').value = fromUnits(available, DECIMALS); };

on('move', async () => {
  await refresh();
  if (spotOnly === 0n) throw new Error(UI.nothing);
  const amount = fromUnits(spotOnly, DECIMALS);
  log(M.check + '\n' + amount + ' USDC, spot -> perps\n' + account);
  await accepted(await signAndSend('HyperliquidTransaction:SendAsset', SEND_ASSET, {
    type: 'sendAsset',
    destination: account,
    sourceDex: 'spot',
    destinationDex: '',
    token: USDC_TOKEN,
    amount,
    fromSubAccount: '',
    nonce: Date.now(),
  }), UI.moved);
});

on('send', async () => {
  const units = toUnits(readAmount('amount'), DECIMALS);
  const destination = readAddress('dest');
  if (units <= FEE) throw new Error(UI.small);
  if (units > available) throw new Error(M.tooMuch);
  const amount = fromUnits(units, DECIMALS);
  log(M.check + '\n' + amount + ' USDC -> ' + destination + ' (Arbitrum)\n'
    + UI.arrives + ' ' + fromUnits(units - FEE, DECIMALS) + ' USDC');
  await accepted(await signAndSend('HyperliquidTransaction:Withdraw', WITHDRAW, {
    type: 'withdraw3',
    destination,
    amount,
    time: Date.now(),
  }), UI.accepted);
});
