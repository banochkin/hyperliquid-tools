// Drives a tool page in Chromium with a mock wallet whose signatures come from sign.py.
//
//   node wallet-test.js <dir or https://site> <path> '<json steps>' [address]
//
// <dir>     is served on a random local port; a URL is opened as it is.
// steps     [["click","#connect"],["wait",5000],["fill","#amount","0.01"],["click","#send"]]
//           also ["select",css,value], ["text",css] (prints the element), ["shot",file]
// [address] the address the wallet reports, to see the balances of a real account.
//           The signature still comes from the throwaway key.
//
// Prints JSON: what the page asked to sign, the transactions it built (never sent), the hosts
// it called, the console and the page's log.
const { chromium } = require('playwright');
const { execFileSync, spawn } = require('child_process');
const fs = require('fs');
const path = require('path');

const venv = path.join(__dirname, 'venv/bin/python');
const python = fs.existsSync(venv) ? venv : 'python3';
const sign = (command, input) =>
  execFileSync(python, [path.join(__dirname, 'sign.py'), command], { input }).toString().trim();

async function serve(dir) {
  const port = 20000 + Math.floor(Math.random() * 20000);
  const server = spawn('python3', ['-m', 'http.server', String(port), '--bind', '127.0.0.1', '-d', dir], { stdio: 'ignore' });
  const base = 'http://127.0.0.1:' + port;
  for (let i = 0; i < 50; i++) {
    try { await fetch(base); return { base, stop: () => server.kill() }; }
    catch (e) { await new Promise(r => setTimeout(r, 100)); }
  }
  server.kill();
  throw new Error('the local server did not start');
}

(async () => {
  const [target, page, steps, reported] = process.argv.slice(2);
  if (!steps) {
    console.error("usage: node wallet-test.js <dir or https://site> <path> '<json steps>' [address]");
    process.exit(2);
  }
  const signer = sign('address');
  const site = /^https?:/.test(target) ? { base: target.replace(/\/$/, ''), stop() {} } : await serve(target);
  const browser = await chromium.launch();
  const out = { signer, signed: [], transactions: [], hosts: [], console: [] };
  let chain = '0xa4b1';
  try {
    const p = await browser.newPage({ viewport: { width: 390, height: 900 } });
    p.on('console', m => out.console.push(m.type() + ': ' + m.text()));
    p.on('pageerror', e => out.console.push('pageerror: ' + e.message));
    p.on('request', r => {
      const { host } = new URL(r.url());
      if (!out.hosts.includes(host)) out.hosts.push(host);
    });

    await p.exposeFunction('__wallet', async (method, params) => {
      if (method === 'eth_requestAccounts' || method === 'eth_accounts') return [reported || signer];
      if (method === 'eth_chainId') return chain;
      if (method === 'wallet_switchEthereumChain') { chain = params[0].chainId; return null; }
      if (method === 'eth_signTypedData_v4') {
        out.signed.push(JSON.parse(params[1]));
        return sign('sign', params[1]);
      }
      if (method === 'eth_sendTransaction') {
        out.transactions.push(params[0]);
        throw new Error('test wallet: transaction not sent');
      }
      throw new Error('test wallet: unsupported ' + method);
    });
    await p.addInitScript(() => {
      window.ethereum = { request: ({ method, params }) => window.__wallet(method, params) };
    });

    await p.goto(site.base + page);
    for (const [step, a, b] of JSON.parse(steps)) {
      if (step === 'click') await p.click(a, { timeout: 5000 });
      else if (step === 'fill') await p.fill(a, b);
      else if (step === 'select') await p.selectOption(a, b);
      else if (step === 'wait') await p.waitForTimeout(a);
      else if (step === 'text') out['text ' + a] = await p.textContent(a);
      else if (step === 'shot') await p.screenshot({ path: a, fullPage: true });
      else throw new Error('unknown step ' + step);
    }
    out.log = await p.textContent('#log');
  } catch (e) {
    out.failed = e.message.split('\n')[0];
    process.exitCode = 1;
  } finally {
    await browser.close();
    site.stop();
  }
  console.log(JSON.stringify(out, null, 1));
})();
