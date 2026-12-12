const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');

test('security headers block framing and sniffing and pin the CDN scripts', () => {
  const vercel = JSON.parse(fs.readFileSync('vercel.json', 'utf8'));
  const headers = vercel.headers.find(h => h.source === '/((?!calculadora\\.html$).*)').headers;
  const csp = headers.find(h => h.key === 'Content-Security-Policy').value;
  assert.match(csp, /frame-ancestors 'none'/);
  assert.match(csp, /https:\/\/cdn\.jsdelivr\.net/);
  assert.match(csp, /https:\/\/mcp\.tiops\.com\.br/);
  assert.match(csp, /wss:\/\/rrodqlejqyaoomutriiw\.supabase\.co/);
  assert.equal(headers.find(h => h.key === 'X-Content-Type-Options').value, 'nosniff');
  assert.equal(headers.find(h => h.key === 'X-Frame-Options').value, 'DENY');
  for (const file of ['index.html', 'landing.html', 'shopee.html']) {
    const html = fs.readFileSync(file, 'utf8');
    assert.match(html, /supabase-js@2\.86\.0\/dist\/umd\/supabase\.js/);
    assert.match(html, /integrity="sha384-3Sgm1bFlHa\+gvzgZCHY6SyQwlKZpsgWl0qwxcwsypsSZQvo1vV1miPkn7n1lU1\/L"/);
  }
  assert.match(fs.readFileSync('index.html', 'utf8'), /chart\.umd\.min\.js" integrity="sha384-/);
});

test('só a calculadora pode abrir dentro do próprio site (portal e sistema)', () => {
  const vercel = JSON.parse(fs.readFileSync('vercel.json', 'utf8'));
  const geral = vercel.headers.find(h => h.source === '/((?!calculadora\\.html$).*)');
  const re = new RegExp('^' + geral.source + '$');
  for (const p of ['/', '/index.html', '/landing.html', '/api/mcp', '/calculadora.htmlx']) assert.ok(re.test(p), p);
  assert.ok(!re.test('/calculadora.html'));
  const calc = vercel.headers.find(h => h.source === '/calculadora.html').headers;
  const csp = calc.find(h => h.key === 'Content-Security-Policy').value;
  assert.match(csp, /frame-ancestors 'self'/);
  assert.doesNotMatch(csp, /frame-ancestors 'none'/);
  assert.equal(calc.find(h => h.key === 'X-Frame-Options').value, 'SAMEORIGIN');
  assert.equal(calc.find(h => h.key === 'X-Content-Type-Options').value, 'nosniff');
  const extra = fs.readFileSync('js/pages-portal-extra.js', 'utf8');
  assert.match(extra, /<iframe src="calculadora\.html\?embed=1/);
  assert.match(fs.readFileSync('index.html', 'utf8'), /data-page="calculadora"/);
  assert.match(fs.readFileSync('js/nav.js', 'utf8'), /'precos', 'calculadora'/);
});
