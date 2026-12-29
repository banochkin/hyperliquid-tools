// WHYPE to HYPE and back on HyperEVM, through the canonical WHYPE contract.
// The address is in the Hyperliquid docs: for-developers/hyperevm/wrapped-hype
const WHYPE = '0x5555555555555555555555555555555555555555';
const DECIMALS = 18; // both HYPE on HyperEVM and WHYPE

// The first four bytes of keccak256 of each function's signature.
const BALANCE_OF = '0x70a08231'; // balanceOf(address)
const WITHDRAW = '0x2e1a7d4d';   // withdraw(uint256)
const DEPOSIT = '0xd0e30db0';    // deposit()

// Room for the fee: the wallet sets the final price itself and may bid above the current
// one, so count twice the price plus a 5 gwei tip.
const TIP = 5000000000n;

const hex = n => '0x' + n.toString(16);
const fill = (text, values) => text.replace(/\{(\w+)\}/g, (_, key) => values[key]);

const unwrapTx = units => ({ to: WHYPE, value: '0x0', data: WITHDRAW + units.toString(16).padStart(64, '0') });
const wrapTx = units => ({ to: WHYPE, value: hex(units), data: DEPOSIT });

const hypeBalance = async () => BigInt(await rpc('eth_getBalance', [account, 'latest']));
const whypeBalance = async () => BigInt(await rpc('eth_call', [
  { to: WHYPE, data: BALANCE_OF + account.slice(2).padStart(64, '0') }, 'latest']));
const estimate = async tx => BigInt(await rpc('eth_estimateGas', [{ from: account, ...tx }]));
const gasPrice = async () => BigInt(await rpc('eth_gasPrice', []));

$('contract').textContent = WHYPE;

async function refresh() {
  const [whype, hype] = await Promise.all([whypeBalance(), hypeBalance()]);
  $('whype').textContent = fromUnits(whype, DECIMALS);
  $('hype').textContent = fromUnits(hype, DECIMALS);
}

// Unwrapping can take the whole balance: its gas is paid from HYPE, not from WHYPE.
on('unwrap-max', async () => { $('unwrap-amount').value = fromUnits(await whypeBalance(), DECIMALS); });

// Wrapping cannot: gas comes out of the same HYPE. An unwrap uses about a third more gas
// than a wrap, so three times the gas of a wrap pays for this one and for the way back.
on('wrap-max', async () => {
  const hype = await hypeBalance();
  if (hype === 0n) throw new Error(UI.no_hype);
  const [gas, price] = await Promise.all([estimate(wrapTx(1n)), gasPrice()]);
  const reserve = 3n * gas * (2n * price + TIP);
  if (hype <= reserve) throw new Error(fill(UI.no_gas, { gas: fromUnits(reserve, DECIMALS) }));
  $('wrap-amount').value = fromUnits(hype - reserve, DECIMALS);
  log(fill(UI.reserved, { gas: fromUnits(reserve, DECIMALS) }));
});

// Checks that the wallet can pay for the call, shows it in the log and sends it.
async function submit(tx, title, call) {
  const hype = await hypeBalance();
  const value = BigInt(tx.value);
  if (value > hype) throw new Error(M.tooMuch);
  // A wrap costs the same gas at any amount, and the node refuses to estimate one that
  // carries almost the whole balance, so it is estimated with the smallest amount.
  const [gas, price] = await Promise.all([estimate(value ? wrapTx(1n) : tx), gasPrice()]);
  const cost = gas * price;
  if (hype < value + cost) throw new Error(fill(UI.no_gas, { gas: fromUnits(cost, DECIMALS) }));
  log(M.check + '\n' + title + '\n' + call + '\n' + UI.contract + ': ' + WHYPE
    + '\n' + fill(UI.fee, { gas: fromUnits(cost, DECIMALS) }));
  if (await sendTx(tx)) await refresh();
}

on('unwrap', async () => {
  const amount = readAmount('unwrap-amount');
  const units = toUnits(amount, DECIMALS);
  if (units > await whypeBalance()) throw new Error(M.tooMuch);
  await submit(unwrapTx(units), amount + ' WHYPE -> ' + amount + ' HYPE', 'withdraw(' + units + ')');
});

on('wrap', async () => {
  const amount = readAmount('wrap-amount');
  const units = toUnits(amount, DECIMALS);
  await submit(wrapTx(units), amount + ' HYPE -> ' + amount + ' WHYPE', 'deposit(), value ' + amount + ' HYPE');
});
