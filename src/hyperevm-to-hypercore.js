// HYPE, USDC or a linked ERC-20 from HyperEVM to the HyperCore spot balance of the same address.
const HYPE_SYSTEM_ADDRESS = '0x2222222222222222222222222222222222222222';

// USDC is the one linked token whose contract in spotMeta is not the ERC-20 itself but
// Circle's CoreDepositWallet. USDC sent straight to it, or to the system address, is not
// credited: the wallet has to approve it and call deposit().
const USDC = '0xb88339cb7199b77e23db6e890353e22632ba630f';
const CORE_DEPOSIT_WALLET = '0x6b9e773128f453f5c2c60935ee2de2cbc5390a24';
const SPOT_DEX = 0xffffffffn; // type(uint32).max is "spot" for deposit()

// The first four bytes of keccak256 of each function's signature.
const SELECTOR = {
  decimals: '0x313ce567',  // decimals()
  balanceOf: '0x70a08231', // balanceOf(address)
  allowance: '0xdd62ed3e', // allowance(address,address)
  transfer: '0xa9059cbb',  // transfer(address,uint256)
  approve: '0x095ea7b3',   // approve(address,uint256)
  deposit: '0x2b2dfd2c',   // deposit(uint256,uint32)
};

// An ABI call with addresses (hex strings) and integers (BigInt), each padded to 32 bytes.
const word = v => (typeof v === 'bigint' ? v.toString(16) : v.slice(2)).padStart(64, '0');
const encode = (name, ...args) => SELECTOR[name] + args.map(word).join('');
const fill = (text, values) => text.replace(/\{(\w+)\}/g, (_, key) => values[key]);

const tokens = new Map();

// The token list comes from the network itself: every spot token with a linked EVM contract.
async function loadTokens() {
  const meta = await info({ type: 'spotMeta' });
  const list = [];
  for (const t of meta.tokens) {
    if (t.name === 'HYPE') {
      list.push({ name: 'HYPE', index: t.index, core: t.weiDecimals, evm: 18, system: HYPE_SYSTEM_ADDRESS });
    } else if (t.evmContract) {
      const isUsdc = t.index === 0;
      // If the deposit contract is ever replaced, leave USDC out rather than pay an old one.
      if (isUsdc && t.evmContract.address.toLowerCase() !== CORE_DEPOSIT_WALLET) continue;
      list.push({
        name: t.name,
        index: t.index,
        core: t.weiDecimals,
        evm: t.weiDecimals + t.evmContract.evm_extra_wei_decimals,
        // The system address: 0x20, zeros, the token index in big-endian.
        system: '0x20' + t.index.toString(16).padStart(38, '0'),
        contract: isUsdc ? USDC : t.evmContract.address.toLowerCase(),
        isUsdc,
      });
    }
  }
  const first = ['HYPE', 'USDC'];
  const rank = t => (first.includes(t.name) ? first.indexOf(t.name) : first.length);
  list.sort((a, b) => rank(a) - rank(b) || a.name.localeCompare(b.name));
  $('token').replaceChildren(...list.map(t => new Option(t.name, t.index)));
  for (const t of list) tokens.set(String(t.index), t);
}

const chosen = () => tokens.get($('token').value);

// Digits both sides can hold. Anything finer than a Core unit is burned on arrival.
const step = t => Math.min(t.core, t.evm);

async function spotBalance(user, t) {
  const spot = await info({ type: 'spotClearinghouseState', user });
  const row = (spot.balances || []).find(b => b.token === t.index);
  return row ? row.total : '0';
}

const evmBalance = async t => BigInt(t.contract
  ? await rpc('eth_call', [{ to: t.contract, data: encode('balanceOf', account) }, 'latest'])
  : await rpc('eth_getBalance', [account, 'latest']));

// The amount is counted in the decimals spotMeta implies, so the contract has to agree.
async function checkDecimals(t) {
  if (!t.contract || t.checked) return;
  let onChain;
  try {
    onChain = Number(BigInt(await rpc('eth_call', [{ to: t.contract, data: SELECTOR.decimals }, 'latest'])));
  } catch (e) {
    if (!/revert|BigInt/i.test(e.message)) throw e;
  }
  if (onChain !== t.evm) throw new Error(fill(UI.bad_token, { token: t.name }));
  t.checked = true;
}

async function refresh() {
  if (!tokens.size) await loadTokens();
  const t = chosen();
  for (const id of ['evm', 'core', 'gas']) $(id).textContent = '–';
  $('dest').textContent = t.isUsdc ? CORE_DEPOSIT_WALLET : t.system;
  await checkDecimals(t);
  const [evm, core, hype] = await Promise.all([
    evmBalance(t), spotBalance(account, t), rpc('eth_getBalance', [account, 'latest']),
  ]);
  if (t !== chosen()) return; // another token was picked while this one was loading
  $('evm').textContent = fromUnits(evm, t.evm) + ' ' + t.name;
  $('core').textContent = core + ' ' + t.name;
  $('gas').textContent = fromUnits(BigInt(hype), 18) + ' HYPE';
}

$('token').onchange = async () => {
  $('amount').value = '';
  log(M.loading);
  try { await refresh(); log(M.updated); } catch (e) { log(M.error + ' ' + (e.message || e)); }
};

on('max', async () => {
  const t = chosen();
  await checkDecimals(t);
  let max = await evmBalance(t);
  if (!t.contract) {
    // Gas is paid from the same HYPE. The wallet sets the final fee and may bid above the
    // current price, so keep room for twice the price plus a 5 gwei tip.
    const gas = BigInt(await rpc('eth_estimateGas', [{ from: account, to: t.system, value: '0x0' }]));
    const price = BigInt(await rpc('eth_gasPrice', []));
    max -= gas * (price * 2n + 5000000000n);
  }
  if (max < 0n) max = 0n;
  if (t === chosen()) $('amount').value = fromUnits(max / 10n ** BigInt(t.evm - step(t)), step(t));
});

// Checks that the wallet can pay for the call, names it in the log and sends it.
// The estimate also runs the call: one that would fail stops here, before the wallet opens.
async function submit(tx, title) {
  const [gas, price, hype] = await Promise.all([
    rpc('eth_estimateGas', [{ from: account, ...tx }]),
    rpc('eth_gasPrice', []),
    rpc('eth_getBalance', [account, 'latest']),
  ]);
  const cost = BigInt(gas) * BigInt(price);
  if (BigInt(hype) < cost + BigInt(tx.value || 0)) throw new Error(fill(UI.no_gas, { gas: fromUnits(cost, 18) }));
  log(M.check + '\n' + title);
  return sendTx(tx);
}

on('send', async () => {
  const t = chosen();
  const amount = readAmount('amount');
  const units = toUnits(amount, step(t)) * 10n ** BigInt(t.evm - step(t));
  log(UI.checking);
  await checkDecimals(t);
  if (units > await evmBalance(t)) throw new Error(M.tooMuch);

  // Without a HyperCore account at this address the transfer would wait in escrow.
  const { role } = await info({ type: 'userRole', user: account });
  if (role === 'missing') throw new Error(UI.no_account);
  // Core pays out of the system address and does not check that it holds enough.
  const reserve = balanceUnits(await spotBalance(t.system, t), step(t));
  if (toUnits(amount, step(t)) > reserve) throw new Error(fill(UI.no_reserve, { token: t.name }));

  const what = amount + ' ' + t.name + ' -> ';
  let done;
  if (t.isUsdc) {
    const allowed = BigInt(await rpc('eth_call', [
      { to: USDC, data: encode('allowance', account, CORE_DEPOSIT_WALLET) }, 'latest']));
    if (allowed < units) {
      const approved = await submit(
        { to: USDC, value: '0x0', data: encode('approve', CORE_DEPOSIT_WALLET, units) },
        '1/2 approve: ' + what + CORE_DEPOSIT_WALLET);
      if (!approved) return;
    }
    done = await submit(
      { to: CORE_DEPOSIT_WALLET, value: '0x0', data: encode('deposit', units, SPOT_DEX) },
      '2/2 deposit: ' + what + CORE_DEPOSIT_WALLET);
  } else if (t.contract) {
    done = await submit(
      { to: t.contract, value: '0x0', data: encode('transfer', t.system, units) },
      'transfer: ' + what + t.system + '\n' + UI.contract + ' ' + t.contract);
  } else {
    done = await submit({ to: t.system, value: '0x' + units.toString(16) }, what + t.system);
  }
  if (done) { await new Promise(r => setTimeout(r, 2500)); await refresh(); }
});
