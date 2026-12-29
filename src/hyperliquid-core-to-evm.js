// Any token linked to HyperEVM, from the HyperCore spot balance to the same address on HyperEVM.

// HYPE has no ERC-20 contract: it is HyperEVM's native coin and has its own system address.
const HYPE = 150;
const HYPE_SYSTEM_ADDRESS = '0x2222222222222222222222222222222222222222';

// For USDC spotMeta names Circle's CoreDepositWallet. That contract holds the native USDC
// and pays it out, so the balance is read from the USDC contract itself.
const USDC = 0;
const NATIVE_USDC = '0xb88339cb7199b77e23db6e890353e22632ba630f';

// The fee of a transfer is taken in HYPE. Without HYPE on the balance it is taken in the token
// being sent if that is USDC, USDE or USDT0, so Max leaves 0.01 of it.
const PAYS_ITS_OWN_FEE = [USDC, 235, 268];
const ENOUGH_HYPE = 100000n; // 0.001 HYPE in units of 8 decimals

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

let meta = null;
let tokens = []; // linked tokens the account holds

// 0x20, zeros, then the token index in big-endian: token 268 is 0x2000…010c.
function systemAddress(index) {
  return index === HYPE ? HYPE_SYSTEM_ADDRESS : '0x20' + index.toString(16).padStart(38, '0');
}

function describe(token, balance) {
  // Under portfolio margin a hold can be negative: the amount the account could borrow.
  // Only the account's own tokens are offered, so such a hold counts as none.
  const hold = balance.hold.startsWith('-') ? '0' : balance.hold;
  const native = token.index === HYPE;
  const evmDecimals = native ? 18 : token.weiDecimals + token.evmContract.evm_extra_wei_decimals;
  // Core can keep more digits than the contract (USDC: 8 and 6). Only digits both sides have are sent.
  const decimals = Math.min(token.weiDecimals, evmDecimals);
  const available = balanceUnits(balance.total, decimals) - holdUnits(hold, decimals);
  const system = systemAddress(token.index);
  return {
    name: token.name,
    index: token.index,
    id: token.name + ':' + token.tokenId,
    total: balance.total,
    hold,
    available,
    decimals,
    evmDecimals,
    system,
    contract: native ? null : token.index === USDC ? NATIVE_USDC : token.evmContract.address,
    // Who pays the token out on HyperEVM.
    payer: token.index === USDC ? token.evmContract.address : system,
  };
}

// A hold is rounded up where the balance is rounded down: the difference is always free to send.
function holdUnits(text, decimals) {
  const units = balanceUnits(text, decimals);
  const dropped = (text.split('.')[1] || '').slice(decimals);
  return /[1-9]/.test(dropped) ? units + 1n : units;
}

async function evmBalance(token, address) {
  if (!token.contract) return BigInt(await rpc('eth_getBalance', [address, 'latest']));
  const data = '0x70a08231' + address.slice(2).padStart(64, '0'); // balanceOf(address)
  const out = await rpc('eth_call', [{ to: token.contract, data }, 'latest']);
  if (!/^0x[0-9a-fA-F]{64}$/.test(out)) throw new Error(UI.no_contract + ' ' + token.contract);
  return BigInt(out);
}

const picked = () => tokens.find(t => String(t.index) === $('token').value);

async function showToken() {
  const token = picked();
  for (const id of ['core', 'evm', 'dest', 'contract']) $(id).textContent = '–';
  $('unit').textContent = token ? ', ' + token.name : '';
  if (!token) return;
  $('core').textContent = token.total + (/[1-9]/.test(token.hold) ? ' (hold ' + token.hold + ')' : '');
  $('dest').textContent = token.system;
  $('contract').textContent = token.contract || UI.native;
  // A silent EVM node leaves a dash here: it must not replace the answer to a transfer in the log.
  let evm = '–';
  try { evm = fromUnits(await evmBalance(token, account), token.evmDecimals); } catch (e) { evm = UI.no_answer; }
  if (picked() === token) $('evm').textContent = evm;
}

async function refresh() {
  if (!meta) meta = await info({ type: 'spotMeta' });
  const spot = await info({ type: 'spotClearinghouseState', user: account });
  const before = $('token').value;
  tokens = [];
  for (const balance of spot.balances || []) {
    const token = meta.tokens.find(t => t.index === balance.token);
    if (!token || (token.index !== HYPE && !token.evmContract)) continue;
    if (balance.total.startsWith('-')) continue; // borrowed under portfolio margin
    const entry = describe(token, balance);
    // Dust below what the contract can represent is left out, a balance locked in orders is shown.
    if (entry.available > 0n || /[1-9]/.test(entry.hold)) tokens.push(entry);
  }
  const options = tokens.map(t => new Option(t.name + ' – ' + fromUnits(t.available, t.decimals), t.index));
  $('token').replaceChildren(...(options.length ? options : [new Option(UI.none, '')]));
  if (tokens.some(t => String(t.index) === before)) $('token').value = before;
  // The amount was typed for the token that is no longer picked.
  if ($('token').value !== before) $('amount').value = '';
  await showToken();
}

$('token').onchange = () => { $('amount').value = ''; showToken(); };

$('max').onclick = () => {
  const token = picked();
  if (!token) return;
  const hype = tokens.find(t => t.index === HYPE);
  let units = token.available;
  if (PAYS_ITS_OWN_FEE.includes(token.index) && (!hype || hype.available < ENOUGH_HYPE)) {
    units -= toUnits('0.01', token.decimals);
  }
  $('amount').value = units > 0n ? fromUnits(units, token.decimals) : '';
};

on('send', async () => {
  const token = picked();
  if (!token) throw new Error(UI.none);
  const amount = readAmount('amount');
  if (toUnits(amount, token.decimals) > token.available) throw new Error(M.tooMuch);
  // The network does not check that the EVM side can pay the token out, so the page does.
  if (await evmBalance(token, token.payer) < toUnits(amount, token.evmDecimals)) throw new Error(UI.no_reserve);
  log(M.check + '\n' + amount + ' ' + token.name + ' -> ' + token.system + '\ntoken: ' + token.id);
  // sendAsset spot -> spot works in every account mode; spotSend is refused on unified accounts.
  const out = await signAndSend('HyperliquidTransaction:SendAsset', SEND_ASSET, {
    type: 'sendAsset',
    destination: token.system,
    sourceDex: 'spot',
    destinationDex: 'spot',
    token: token.id,
    amount,
    fromSubAccount: '',
    nonce: Date.now(),
  });
  if (out.status !== 'ok') return;
  await new Promise(r => setTimeout(r, 2500));
  // The transfer went through: a failed balance request must not replace its answer with an error.
  try { await refresh(); } catch (e) { $('core').textContent = $('evm').textContent = UI.no_answer; }
});
