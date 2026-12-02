const { test, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

process.env.SUPABASE_SERVICE_ROLE_KEY = 'mock-service';
const handler = require('../api/leads');

function res() {
  return {
    code: 200,
    headers: {},
    setHeader(k, v) { this.headers[k] = v; },
    status(n) { this.code = n; return this; },
    json(data) { this.body = data; return this; },
  };
}

const leadOk = {
  nome: 'Ana Souza',
  whatsapp: '(11) 98888-7777',
  email: 'Ana@Loja.com',
  loja: 'https://shopee.com.br/minha_loja',
  faturamento: 'R$ 45 mil',
  empresa2: '',
  utm_source: 'instagram',
  utm_campaign: 'stories-junho',
  origem: 'outra-coisa',
  senha: 'nao-gravar',
};

const fetchOriginal = global.fetch;
beforeEach(() => handler._resetLimite());
afterEach(() => {
  global.fetch = fetchOriginal;
  process.env.SUPABASE_SERVICE_ROLE_KEY = 'mock-service';
});

test('candidatura valida grava so os campos permitidos e nao devolve o lead', async () => {
  let gravado = null;
  let auth = null;
  global.fetch = async (url, init) => {
    gravado = { url: String(url), init };
    auth = init.headers.Authorization;
    return { ok: true, status: 201 };
  };
  const r = res();
  await handler({ method: 'POST', headers: { 'x-forwarded-for': '203.0.113.9' }, body: leadOk }, r);
  assert.equal(r.code, 200);
  assert.deepEqual(r.body, { ok: true });
  assert.equal(r.headers['Cache-Control'], 'no-store');
  assert.equal(gravado.url, 'https://rrodqlejqyaoomutriiw.supabase.co/rest/v1/glr_leads');
  assert.equal(gravado.init.method, 'POST');
  assert.equal(gravado.init.headers.Prefer, 'return=minimal');
  assert.equal(auth, 'Bearer mock-service');
  const row = JSON.parse(gravado.init.body);
  assert.deepEqual(row, {
    nome: 'Ana Souza',
    telefone: '11988887777',
    email: 'ana@loja.com',
    loja_url: 'https://shopee.com.br/minha_loja',
    marketplace: 'Shopee',
    faturamento: 'R$ 45 mil',
    origem: 'teste-agente-ads',
    utm_source: 'instagram',
    utm_campaign: 'stories-junho',
    status: 'novo',
  });
  assert.equal('senha' in row, false);
});

test('rejeita nome, telefone, e-mail, loja e faturamento invalidos sem chamar o banco', async () => {
  let chamadas = 0;
  global.fetch = async () => { chamadas += 1; return { ok: true }; };
  const casos = [
    [{ ...leadOk, nome: 'A' }, 'nome'],
    [{ ...leadOk, nome: '<script>' }, 'nome'],
    [{ ...leadOk, whatsapp: '123' }, 'WhatsApp'],
    [{ ...leadOk, whatsapp: '00000000000' }, 'WhatsApp'],
    [{ ...leadOk, email: 'sem-arroba' }, 'e-mail'],
    [{ ...leadOk, loja: 'javascript:alert(1)' }, 'shopee.com.br'],
    [{ ...leadOk, loja: 'http://shopee.com.br/loja' }, 'shopee.com.br'],
    [{ ...leadOk, loja: 'https://shopee.com.br.evil.com/loja' }, 'shopee.com.br'],
    [{ ...leadOk, loja: 'https://user:senha@shopee.com.br/loja' }, 'shopee.com.br'],
    [{ ...leadOk, faturamento: '' }, 'faturamento'],
    [{ ...leadOk, faturamento: 'x'.repeat(81) }, 'faturamento'],
  ];
  for (let i = 0; i < casos.length; i++) {
    const [body, trecho] = casos[i];
    const r = res();
    await handler({ method: 'POST', headers: { 'x-forwarded-for': `203.0.113.${20 + i}` }, body }, r);
    assert.equal(r.code, 400, JSON.stringify(body));
    assert.match(r.body.error, new RegExp(trecho, 'i'));
    assert.equal(Object.keys(r.body).join(), 'error');
  }
  assert.equal(chamadas, 0);
});

test('honeypot responde ok e nao grava', async () => {
  let chamadas = 0;
  global.fetch = async () => { chamadas += 1; return { ok: true }; };
  const r = res();
  await handler({ method: 'POST', headers: {}, body: { ...leadOk, empresa2: 'bot' } }, r);
  assert.equal(r.code, 200);
  assert.deepEqual(r.body, { ok: true });
  assert.equal(chamadas, 0);
});

test('limite por IP responde 429 e nao grava o excesso', async () => {
  let chamadas = 0;
  global.fetch = async () => { chamadas += 1; return { ok: true, status: 201 }; };
  const req = { method: 'POST', headers: { 'x-forwarded-for': '198.51.100.4, 10.0.0.1' }, body: leadOk };
  for (let i = 0; i < 5; i++) {
    const r = res();
    await handler(req, r);
    assert.equal(r.code, 200);
  }
  const r = res();
  await handler(req, r);
  assert.equal(r.code, 429);
  assert.match(r.body.error, /Espere alguns minutos/);
  assert.equal(chamadas, 5);
});

test('GET nao lista leads e falha de banco nao ecoa dados', async () => {
  const avisos = [];
  const original = console.error;
  console.error = (...a) => avisos.push(a.join(' '));
  try {
    let r = res();
    await handler({ method: 'GET', headers: {}, body: {} }, r);
    assert.equal(r.code, 405);
    assert.equal(JSON.stringify(r.body).includes('Ana'), false);
    global.fetch = async () => ({ ok: false, status: 409, text: async () => leadOk.email });
    r = res();
    await handler({ method: 'POST', headers: { 'x-forwarded-for': '203.0.113.40' }, body: leadOk }, r);
    assert.equal(r.code, 502);
    assert.equal(JSON.stringify(r.body).includes(leadOk.email), false);
    assert.equal(avisos.some(a => a.includes(leadOk.email) || a.includes('mock-service')), false);
    const antes = process.env.SUPABASE_SERVICE_ROLE_KEY;
    delete process.env.SUPABASE_SERVICE_ROLE_KEY;
    try {
      r = res();
      await handler({ method: 'POST', headers: { 'x-forwarded-for': '203.0.113.41' }, body: leadOk }, r);
      assert.equal(r.code, 503);
    } finally {
      process.env.SUPABASE_SERVICE_ROLE_KEY = antes;
    }
    assert.doesNotMatch(r.body.error, /service|chave/i);
  } finally {
    console.error = original;
  }
});

test('pagina de rascunho, rota noindex e formulario sem senha nem chave', () => {
  const html = fs.readFileSync('teste-agente-ads.html', 'utf8');
  const vercel = JSON.parse(fs.readFileSync('vercel.json', 'utf8'));
  assert.match(html, /<meta name="robots" content="noindex,nofollow">/);
  assert.match(html, /RASCUNHO · NÃO PUBLICAR/);
  assert.match(html, /Composição do lucro de uma venda real/);
  assert.match(html, /R\$ 169,90/);
  assert.match(html, /\+R\$ 34,80/);
  assert.match(html, /−R\$ 34,80/);
  assert.match(html, /−R\$ 21,41/);
  assert.match(html, /−R\$ 22,38/);
  assert.match(html, /R\$ 126,11/);
  assert.match(html, /−R\$ 6,80/);
  assert.match(html, /−R\$ 85,00/);
  assert.match(html, /R\$ 34,31/);
  assert.match(html, /20,2%/);
  assert.match(html, /34,31 ÷ 169,90 = 20,2%/);
  assert.match(html, /169,90 ÷ 34,31 = 4,95/);
  assert.match(html, /Venda de exemplo, sem nome de cliente, loja ou produto/);
  assert.match(html, /7 dias/);
  assert.match(html, /uma loja/i);
  assert.match(html, /pacote de assessoria da GLR/);
  assert.match(html, /não pede a senha da loja/i);
  assert.match(html, /\/api\/leads/);
  assert.match(html, /\[hidden\]\{display:none !important\}/);
  assert.match(html, /name="empresa2"/);
  assert.match(html, /faturar pelo menos <b>R\$ 30 mil por mês<\/b>/);
  assert.doesNotMatch(html, /não envia/i);
  assert.doesNotMatch(html, /type="password"|name="senha"|name="password"/i);
  assert.doesNotMatch(html, /service_role|SUPABASE_SERVICE_ROLE_KEY|eyJhbGci/);
  assert.doesNotMatch(html, /\[A CONFIRMAR: (preço|valor|R\$|ACOS|duração|quantas lojas|o que acontece|destino)/);
  assert.match(html, /\[A CONFIRMAR: existe suporte/);
  assert.match(html, /\[A CONFIRMAR: CNPJ/);
  const globalCsp = vercel.headers.find(h => h.source === '/(.*)').headers.find(h => h.key === 'Content-Security-Policy').value;
  assert.match(globalCsp, /frame-ancestors 'none'/);
  assert.match(globalCsp, /script-src 'self' https:\/\/cdn\.jsdelivr\.net 'unsafe-inline'/);
  for (const source of ['/teste-agente-ads', '/teste-agente-ads.html']) {
    const bloco = vercel.headers.find(h => h.source === source);
    assert.equal(bloco.headers.find(h => h.key === 'X-Robots-Tag').value, 'noindex, nofollow');
    assert.equal(bloco.headers.some(h => h.key === 'Content-Security-Policy'), false);
  }
  assert.equal(vercel.rewrites.find(r => r.source === '/teste-agente-ads').destination, '/teste-agente-ads.html');
  for (const f of ['index.html', 'landing.html', 'shopee.html', 'calculadora.html', 'js/nav.js', 'api/blog.js']) {
    assert.doesNotMatch(fs.readFileSync(f, 'utf8'), /teste-agente-ads/);
  }
  assert.match(fs.readFileSync('db/glr-leads-teste-agente-ads.sql', 'utf8'), /add column if not exists email/);
  assert.match(fs.readFileSync('db/glr-leads-teste-agente-ads.sql', 'utf8'), /add column if not exists loja_url/);
  assert.match(fs.readFileSync('db/glr-leads-teste-agente-ads.sql', 'utf8'), /add column if not exists origem/);
  assert.match(fs.readFileSync('docs/pendencias-teste-agente-ads.md', 'utf8'), /Suporte/);
  assert.doesNotMatch(fs.readFileSync('docs/pendencias-teste-agente-ads.md', 'utf8'), /Venda real de exemplo \(bloco/);
});

test('tela de Leads escapa campos novos e antigos e filtra a origem', async () => {
  const nodes = new Map();
  function no(id) {
    const el = {
      id,
      _html: '',
      set innerHTML(v) {
        this._html = String(v);
        for (const m of String(v).matchAll(/\sid="([^"]+)"/g)) {
          if (!nodes.has(m[1])) nodes.set(m[1], no(m[1]));
        }
      },
      get innerHTML() { return this._html; },
    };
    if (id) nodes.set(id, el);
    return el;
  }
  const sandbox = {
    console,
    document: { getElementById: id => nodes.get(id) || null },
    leadsVistos: null,
    Router: { register(nome, fn) { sandbox.render = fn; sandbox.rota = nome; } },
    GLR: { avisar() {} },
    _sb: {
      from(tabela) {
        assert.equal(tabela, 'glr_leads');
        return {
          select() {
            return { order: async () => ({ data: sandbox.leadsVistos, error: null }) };
          },
          update() { return { eq: async () => ({ error: null }) }; },
        };
      },
    },
  };
  sandbox.window = sandbox;
  sandbox.leadsVistos = [
    {
      id: '11111111-1111-4111-8111-111111111111',
      criado_em: '2026-06-01T15:00:00.000Z',
      nome: '<img src=x onerror=alert(1)>',
      telefone: '11999998888',
      email: 'a"<script>@x.com',
      loja_url: 'javascript:alert(1)',
      marketplace: '<b>Shopee</b>',
      nicho: '<i>nicho</i>',
      faturamento: '<svg onload=1>',
      dificuldade: '"><script>',
      utm_source: '<u>src</u>',
      utm_campaign: '<script>campanha</script>',
      origem: 'teste-agente-ads',
      status: 'novo',
    },
    {
      id: '22222222-2222-4222-8222-222222222222',
      criado_em: '2026-05-01T15:00:00.000Z',
      nome: 'Maria',
      telefone: '11988887777',
      marketplace: 'Mercado Livre',
      faturamento: 'R$ 20 mil a R$ 100 mil',
      dificuldade: 'ADS / Anúncios',
      utm_source: 'instagram',
      utm_campaign: 'aulao',
      status: 'novo',
    },
  ];
  const raiz = path.join(__dirname, '..');
  vm.runInNewContext(fs.readFileSync(path.join(raiz, 'js/html-escape.js'), 'utf8'), sandbox);
  vm.runInNewContext(fs.readFileSync(path.join(raiz, 'js/pages-leads.js'), 'utf8'), sandbox);
  assert.equal(sandbox.rota, 'leads');
  const container = no('container');
  sandbox.render(null, container);
  await new Promise(r => setTimeout(r, 20));
  const html = nodes.get('leads-tabela').innerHTML;
  assert.match(html, /&lt;img src=x onerror=alert\(1\)&gt;/);
  assert.match(html, /teste-agente-ads · &lt;u&gt;src&lt;\/u&gt; \/ &lt;script&gt;campanha&lt;\/script&gt;/);
  assert.match(html, /Maria/);
  assert.match(html, /instagram \/ aulao/);
  assert.doesNotMatch(html, /<img|<script|<svg|href="javascript:/i);
  sandbox.window._leadsFiltrarOrigem('teste-agente-ads');
  const filtrado = nodes.get('leads-tabela').innerHTML;
  assert.match(filtrado, /&lt;img src=x onerror=alert\(1\)&gt;/);
  assert.doesNotMatch(filtrado, /Maria/);
  sandbox.window._leadsFiltrarOrigem('outras');
  const outras = nodes.get('leads-tabela').innerHTML;
  assert.match(outras, /Maria/);
  assert.doesNotMatch(outras, /&lt;img/);
});
