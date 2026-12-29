// A spot token from the connected account to another Hyperliquid address.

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

// System addresses: 0x20, zeros and a token index, or 0x2222…2222 for HYPE.
// A transfer to one of them moves the token to HyperEVM instead of paying a person.
const SYSTEM_ADDRESS = /^0x(20{31}[0-9a-f]{8}|2{40})$/;

let meta = null;
let tokens = []; // the tokens on the spot balance

// A hold is rounded up where the balance is rounded down: the difference is always free to send.
function holdUnits(text, decimals) {
  const dropped = (text.split('.')[1] || '').slice(decimals);
  return balanceUnits(text, decimals) + (/[1-9]/.test(dropped) ? 1n : 0n);
}

function describe(token, balance) {
  const decimals = token.weiDecimals;
  // Under portfolio margin a hold can be negative: the amount the account could borrow.
  // Only the account's own tokens are offered, so such a hold counts as none.
  const hold = balance.hold.startsWith('-') ? '0' : balance.hold;
  const free = balanceUnits(balance.total, decimals) - holdUnits(hold, decimals);
  return {
    name: token.name,
    index: token.index,
    id: token.name + ':' + token.tokenId,
    total: balance.total,
    hold,
    available: free > 0n ? free : 0n,
    decimals,
  };
}

const picked = () => tokens.find(t => String(t.index) === $('token').value);

function showToken() {
  const token = picked();
  $('unit').textContent = token ? ', ' + token.name : '';
  $('balance').textContent = token ? token.total + (/[1-9]/.test(token.hold) ? ' (hold ' + token.hold + ')' : '') : '–';
  $('available').textContent = token ? fromUnits(token.available, token.decimals) : '–';
}

async function refresh() {
  if (!meta) meta = await info({ type: 'spotMeta' });
  const spot = await info({ type: 'spotClearinghouseState', user: account });
  const before = $('token').value;
  tokens = [];
  for (const balance of spot.balances || []) {
    // Entries without a token index are not spot tokens; a negative total is a debt.
    const token = meta.tokens.find(t => t.index === balance.token);
    if (token && /[1-9]/.test(balance.total) && !balance.total.startsWith('-')) tokens.push(describe(token, balance));
  }
  const options = tokens.map(t => new Option(t.name + ' – ' + fromUnits(t.available, t.decimals), t.index));
  $('token').replaceChildren(...(options.length ? options : [new Option(UI.none, '')]));
  if (tokens.some(t => String(t.index) === before)) $('token').value = before;
  // The amount was typed for the token that is no longer picked.
  if ($('token').value !== before) $('amount').value = '';
  showToken();
}

function readRecipient() {
  const to = readAddress('to');
  if (SYSTEM_ADDRESS.test(to)) throw new Error(UI.system);
  if (to === account) throw new Error(UI.self);
  return to;
}

// Whether the recipient already has a Hyperliquid account, and the fee for opening one.
// This only informs the user: with no answer the transfer still goes ahead.
async function recipientStatus(to) {
  try {
    const check = await info({ type: 'preTransferCheck', user: to, source: account });
    if (check.userExists === true) return UI.known;
    if (check.userExists === false) return UI.fresh;
  } catch (e) { /* no answer */ }
  return UI.unknown;
}

$('to').oninput = () => { $('status').textContent = '–'; };

$('to').onchange = async () => {
  if (!account) return;
  const typed = $('to').value;
  let status = '–';
  if (typed.trim()) {
    try { status = await recipientStatus(readRecipient()); } catch (e) { status = e.message; }
  }
  if ($('to').value === typed) $('status').textContent = status;
};

$('token').onchange = () => { $('amount').value = ''; showToken(); };

$('max').onclick = () => {
  const token = picked();
  if (token) $('amount').value = fromUnits(token.available, token.decimals);
};

on('send', async () => {
  const token = picked();
  if (!token) throw new Error(UI.none);
  const to = readRecipient();
  const units = toUnits(readAmount('amount'), token.decimals);
  if (units > token.available) throw new Error(M.tooMuch);
  const amount = fromUnits(units, token.decimals); // "01.50" becomes "1.5"
  const status = await recipientStatus(to);
  $('status').textContent = status;
  log(M.check + '\n' + amount + ' ' + token.name + ' ->\n' + to + '\ntoken: ' + token.id + '\n' + UI.recipient + ': ' + status);
  // sendAsset spot -> spot works in every account mode; spotSend is refused on unified accounts.
  const out = await signAndSend('HyperliquidTransaction:SendAsset', SEND_ASSET, {
    type: 'sendAsset',
    destination: to,
    sourceDex: 'spot',
    destinationDex: 'spot',
    token: token.id,
    amount,
    fromSubAccount: '',
    nonce: Date.now(),
  });
  if (out.status !== 'ok') return;
  // The same amount must not be one tap away from being sent twice.
  $('amount').value = '';
  await new Promise(r => setTimeout(r, 2500));
  // The transfer went through: a failed balance request must not replace its answer with an error.
  try { await refresh(); } catch (e) { $('balance').textContent = $('available').textContent = UI.no_answer; }
});
