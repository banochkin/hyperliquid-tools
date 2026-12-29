// Shared by every Hyperliquid tool on this site; the tool's own code follows below.
const API = 'https://api.hyperliquid.xyz';
const EVM_RPC = 'https://rpc.hyperliquid.xyz/evm';
const EVM_CHAIN = '0x3e7';

const $ = id => document.getElementById(id);
const M = $('tool').dataset;
const UI = JSON.parse(M.ui || '{}');
const log = text => { $('log').textContent = text; };
let account = null;
let answered = false; // the network has answered the action of the button being handled

async function post(url, body) {
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  // Over its per-address limit the API answers 429 with the body `null`: that is not data.
  if (res.status === 429) throw new Error(M.busy);
  const text = await res.text();
  try { return JSON.parse(text); } catch (e) { throw new Error('HTTP ' + res.status + ': ' + text); }
}

const info = body => post(API + '/info', body);

async function rpc(method, params) {
  const out = await post(EVM_RPC, { jsonrpc: '2.0', id: 1, method, params });
  if (out.error) throw new Error(out.error.message || JSON.stringify(out.error));
  return out.result;
}

// A decimal string to an integer of the smallest units, and back. No floats.
function toUnits(text, decimals) {
  const [whole, frac = ''] = text.split('.');
  if (frac.length > decimals) throw new Error(M.badAmount + ' ' + text);
  return BigInt(whole + frac.padEnd(decimals, '0'));
}

// The same for a balance the API returned: digits past `decimals` are dropped.
function balanceUnits(text, decimals) {
  const [whole, frac = ''] = text.split('.');
  return toUnits(whole + '.' + frac.slice(0, decimals), decimals);
}

function fromUnits(units, decimals) {
  const s = units.toString().padStart(decimals + 1, '0');
  const frac = s.slice(s.length - decimals).replace(/0+$/, '');
  return s.slice(0, s.length - decimals) + (frac ? '.' + frac : '');
}

function readAmount(id) {
  const amount = $(id).value.trim().replace(',', '.');
  if (!/^\d+(\.\d+)?$/.test(amount) || !/[1-9]/.test(amount)) throw new Error(M.badAmount + ' ' + amount);
  return amount;
}

function readAddress(id) {
  const address = $(id).value.trim();
  if (!/^0x[0-9a-fA-F]{40}$/.test(address)) throw new Error(M.badAddress + ' ' + address);
  return address.toLowerCase();
}

function splitSignature(sig) {
  const hex = sig.slice(2);
  if (hex.length !== 130) throw new Error('Unexpected signature length: ' + hex.length);
  let v = parseInt(hex.slice(128, 130), 16);
  if (v < 27) v += 27;
  return { r: '0x' + hex.slice(0, 64), s: '0x' + hex.slice(64, 128), v };
}

// The EIP-712 request the official Python SDK builds for a user-signed action
// (sign_user_signed_action): `fields` is the SDK's type list for that action,
// the message takes those fields from the action.
function buildTypedData(primaryType, fields, action) {
  return {
    domain: {
      name: 'HyperliquidSignTransaction',
      version: '1',
      chainId: parseInt(action.signatureChainId, 16),
      verifyingContract: '0x0000000000000000000000000000000000000000',
    },
    types: {
      EIP712Domain: [
        { name: 'name', type: 'string' },
        { name: 'version', type: 'string' },
        { name: 'chainId', type: 'uint256' },
        { name: 'verifyingContract', type: 'address' },
      ],
      [primaryType]: fields,
    },
    primaryType,
    message: Object.fromEntries(fields.map(f => [f.name, action[f.name]])),
  };
}

// Asks the wallet to sign a user-signed action and posts it to the exchange.
// `action` carries its type, its own fields and `nonce` or `time` in milliseconds.
async function signAndSend(primaryType, fields, action) {
  const signatureChainId = await window.ethereum.request({ method: 'eth_chainId' });
  const full = { ...action, hyperliquidChain: 'Mainnet', signatureChainId };
  const typedData = buildTypedData(primaryType, fields, full);
  const sig = await window.ethereum.request({
    method: 'eth_signTypedData_v4',
    params: [account, JSON.stringify(typedData)],
  });
  log(M.sending);
  const out = await post(API + '/exchange', {
    action: full,
    nonce: 'nonce' in full ? full.nonce : full.time,
    signature: splitSignature(sig),
  });
  answered = true;
  log(M.response + '\n' + JSON.stringify(out, null, 2));
  return out;
}

// Switches the wallet to HyperEVM, adding the network when the wallet does not know it.
async function useEvm() {
  try {
    await window.ethereum.request({ method: 'wallet_switchEthereumChain', params: [{ chainId: EVM_CHAIN }] });
  } catch (e) {
    if (e.code !== 4902 && !/unrecognized|not added|unknown/i.test(e.message || '')) throw e;
    await window.ethereum.request({
      method: 'wallet_addEthereumChain',
      params: [{
        chainId: EVM_CHAIN,
        chainName: 'HyperEVM',
        nativeCurrency: { name: 'HYPE', symbol: 'HYPE', decimals: 18 },
        rpcUrls: ['https://rpc.hyperliquid.xyz/evm'],
      }],
    });
  }
}

// Sends a HyperEVM transaction from the connected wallet and waits for its receipt.
async function sendTx(tx) {
  await useEvm();
  const hash = await window.ethereum.request({ method: 'eth_sendTransaction', params: [{ from: account, ...tx }] });
  log(M.sent + '\n' + hash);
  for (let i = 0; i < 40; i++) {
    await new Promise(r => setTimeout(r, 1500));
    const receipt = await rpc('eth_getTransactionReceipt', [hash]);
    if (receipt) {
      answered = true;
      log((receipt.status === '0x1' ? M.confirmed : M.reverted) + '\n' + hash);
      return receipt.status === '0x1';
    }
  }
  answered = true;
  log(M.slow + '\n' + hash);
  return false;
}

// Runs a button's work: one at a time, errors go to the log. Once the network has answered
// an action, a later error (a balance that did not reload) is added below the answer
// and never replaces it: the user must not take a sent transfer for a failed one.
function on(id, work) {
  $(id).onclick = async () => {
    $(id).disabled = true;
    answered = false;
    try { await work(); } catch (e) {
      const text = M.error + ' ' + (e.message || e);
      log(answered ? $('log').textContent + '\n\n' + text : text);
    }
    finally { $(id).disabled = false; }
  };
}

// Every tool defines refresh(): it loads what the page shows for `account`.
on('connect', async () => {
  if (!window.ethereum) throw new Error(M.noWallet);
  const accounts = await window.ethereum.request({ method: 'eth_requestAccounts' });
  account = accounts[0].toLowerCase();
  $('addr').textContent = account;
  log(M.loading);
  await refresh();
  for (const el of document.querySelectorAll('[data-wallet]')) el.disabled = false;
  log(M.ready);
});

if ($('refresh')) on('refresh', async () => { log(M.loading); await refresh(); log(M.updated); });
