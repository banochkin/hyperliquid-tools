// Unstaking HYPE in two steps: validator -> staking balance (tokenDelegate with
// isUndelegate), then staking balance -> spot (cWithdraw), which goes through the network's queue.
const HYPE_DECIMALS = 8; // `wei` in both actions is HYPE * 10^8
const QUEUE_MS = 7 * 24 * 60 * 60 * 1000;
const QUEUE_SLOTS = 5;

// The SDK's TOKEN_DELEGATE_TYPES.
const TOKEN_DELEGATE = [
  { name: 'hyperliquidChain', type: 'string' },
  { name: 'validator', type: 'address' },
  { name: 'wei', type: 'uint64' },
  { name: 'isUndelegate', type: 'bool' },
  { name: 'nonce', type: 'uint64' },
];

// The Python SDK has no cWithdraw; the action's fields are in the official API docs.
const C_WITHDRAW = [
  { name: 'hyperliquidChain', type: 'string' },
  { name: 'wei', type: 'uint64' },
  { name: 'nonce', type: 'uint64' },
];

let names = null;       // validator address -> name
let delegations = [];   // [{ validator, amount, lockedUntilTimestamp }]
let summary = null;     // { undelegated, nPendingWithdrawals, ... }

// Unstaking is one test amount, then the rest; a withdrawal takes a queue slot, so no test there.
M.ready = UI.ready;

// Over the per-IP limit the API answers 429 with the body `null`. That is not an empty balance.
async function ask(body) {
  const out = await info(body);
  if (out === null) throw new Error(UI.busy);
  return out;
}

const when = ms => new Date(ms).toLocaleString(document.documentElement.lang, { dateStyle: 'medium', timeStyle: 'short' });
const wait = ms => new Promise(r => setTimeout(r, ms));
const chosen = () => delegations.find(d => d.validator === $('validator').value);
const nameOf = address => (names && names[address]) || address.slice(0, 6) + '…' + address.slice(-4);

function showChosen() {
  const d = chosen();
  if (!d) { $('about').textContent = UI.none; return; }
  const locked = d.lockedUntilTimestamp > Date.now();
  $('about').textContent = d.validator + (locked ? ' – ' + UI.locked + ' ' + when(d.lockedUntilTimestamp) : '');
}

async function refresh() {
  // The names never block the page: without them the list shows addresses.
  if (!names) {
    try {
      names = Object.fromEntries((await ask({ type: 'validatorSummaries' })).map(v => [v.validator, v.name]));
    } catch (e) { names = null; }
  }
  const [nextSummary, nextDelegations, spot] = await Promise.all([
    ask({ type: 'delegatorSummary', user: account }),
    ask({ type: 'delegations', user: account }),
    ask({ type: 'spotClearinghouseState', user: account }),
  ]);
  summary = nextSummary;
  delegations = nextDelegations;

  $('staked').textContent = summary.delegated;
  $('free').textContent = summary.undelegated;
  const hype = (spot.balances || []).find(b => b.coin === 'HYPE');
  $('spot').textContent = hype ? hype.total : '0';

  // textContent only: validator names are written by strangers.
  const keep = $('validator').value;
  $('validator').replaceChildren(...delegations.map(d => {
    const option = document.createElement('option');
    option.value = d.validator;
    option.textContent = nameOf(d.validator) + ' – ' + d.amount + ' HYPE';
    return option;
  }));
  if (delegations.some(d => d.validator === keep)) $('validator').value = keep;
  showChosen();
  await showQueue();
}

// The summary has the total and the count; the entries are in the history. Every withdrawal waits
// equally long, so the ones still in the queue are the newest ones that were initiated.
async function showQueue() {
  const n = summary.nPendingWithdrawals;
  const lines = [n ? summary.totalPendingWithdrawal + ' HYPE (' + n + ' / ' + QUEUE_SLOTS + ')' : '0'];
  if (n) {
    try {
      const history = await ask({ type: 'delegatorHistory', user: account });
      history
        .filter(e => e.delta.withdrawal && e.delta.withdrawal.phase === 'initiated')
        .sort((a, b) => b.time - a.time)
        .slice(0, n)
        .reverse()
        .forEach(e => lines.push(e.delta.withdrawal.amount + ' HYPE → ' + when(e.time + QUEUE_MS)));
    } catch (e) { lines.push(UI.noDates); }
  }
  $('queue').replaceChildren(...lines.map(text => {
    const line = document.createElement('div');
    line.textContent = text;
    return line;
  }));
}

// The API takes `wei` as a JSON number, so it has to be one that a double holds exactly.
function toWei(amount) {
  const wei = Number(toUnits(amount, HYPE_DECIMALS));
  if (!Number.isSafeInteger(wei)) throw new Error(M.badAmount + ' ' + amount);
  return wei;
}

// Signs, sends, reloads. The network has already accepted the action when the reload starts,
// so a failed reload must not look like a failed action. Returns true when it was accepted.
async function run(primaryType, fields, action, done) {
  const out = await signAndSend(primaryType, fields, { ...action, nonce: Date.now() });
  if (out === null) throw new Error(UI.busy);
  if (out.status !== 'ok') return false;
  const result = $('log').textContent + '\n' + done;
  log(result);
  await wait(2500);
  try { await refresh(); } catch (e) { log(result + '\n' + UI.reload); }
  return true;
}

$('validator').onchange = showChosen;
$('max').onclick = () => { if (chosen()) $('amount').value = chosen().amount; };
$('maxSpot').onclick = () => { if (summary) $('toSpot').value = summary.undelegated; };

on('undelegate', async () => {
  const d = chosen();
  if (!d) throw new Error(UI.none);
  const amount = readAmount('amount');
  const wei = toWei(amount);
  if (BigInt(wei) > balanceUnits(d.amount, HYPE_DECIMALS)) throw new Error(M.tooMuch);
  log(M.check + '\ntokenDelegate, isUndelegate: true\n' + amount + ' HYPE (wei: ' + wei + ')\n'
    + nameOf(d.validator) + ' ' + d.validator + ' -> ' + UI.free);
  const ok = await run('HyperliquidTransaction:TokenDelegate', TOKEN_DELEGATE, {
    type: 'tokenDelegate',
    validator: d.validator,
    wei,
    isUndelegate: true,
  }, UI.undelegated);
  if (ok) $('toSpot').value = summary.undelegated;
});

on('withdraw', async () => {
  if (summary.nPendingWithdrawals >= QUEUE_SLOTS) throw new Error(UI.queueFull);
  const amount = readAmount('toSpot');
  const wei = toWei(amount);
  if (BigInt(wei) > balanceUnits(summary.undelegated, HYPE_DECIMALS)) throw new Error(M.tooMuch);
  log(M.check + '\ncWithdraw\n' + amount + ' HYPE (wei: ' + wei + ')\n' + UI.free + ' -> ' + UI.spot + ', ' + account);
  await run('HyperliquidTransaction:CWithdraw', C_WITHDRAW, { type: 'cWithdraw', wei }, UI.withdrawn);
});
