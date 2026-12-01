// GLR — atualizar custo em massa por planilha (tela Produtos).
// Lê .xlsx (sem biblioteca externa) ou .csv, acha as colunas de SKU, título e
// custo e casa cada linha com um produto do cliente ANTES de gravar:
//  1) pelo SKU (do produto cadastrado ou do anúncio no marketplace);
//  2) se o SKU não achar nada, pelo título exato (sem acento/caixa/espaços).
// Linha que casa com mais de um produto, com nenhum, ou que manda dois custos
// diferentes para o mesmo produto fica de fora e aparece na lista de erros.
// Nada é gravado aqui: a tela mostra a pré-visualização e grava só o que o
// usuário confirmar.
(function (root) {
  'use strict';
  const semAcento = s => String(s ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '');
  const normSku = s => String(s ?? '').trim().toUpperCase();
  const normTit = s => semAcento(s).toLowerCase().replace(/\s+/g, ' ').trim();
  const normCab = s => semAcento(s).toLowerCase().replace(/[_\s]+/g, ' ').trim();
  const num = v => {
    if (typeof v === 'number') return isFinite(v) ? v : NaN;
    let s = String(v ?? '').replace(/[R$\s]/g, '');
    if (!s) return NaN;
    if (s.includes(',')) s = s.replace(/\./g, '').replace(',', '.'); // 1.234,56
    const x = parseFloat(s);
    return isNaN(x) ? NaN : x;
  };
  const r2 = v => Math.round(v * 100) / 100;

  // ── Leitura do arquivo ──
  function decodeXml(s) {
    return String(s).replace(/&(lt|gt|amp|quot|apos|#\d+|#x[0-9a-f]+);/gi, (m, e) => {
      const k = e.toLowerCase();
      if (k === 'lt') return '<'; if (k === 'gt') return '>'; if (k === 'amp') return '&'; if (k === 'quot') return '"'; if (k === 'apos') return "'";
      return String.fromCodePoint(k[1] === 'x' ? parseInt(k.slice(2), 16) : parseInt(k.slice(1), 10));
    });
  }
  async function inflar(dados) {
    const ds = new DecompressionStream('deflate-raw');
    const buf = await new Response(new Blob([dados]).stream().pipeThrough(ds)).arrayBuffer();
    return new Uint8Array(buf);
  }
  // Lê os arquivos de dentro do .xlsx (zip) que interessam
  async function lerZip(bytes, querer) {
    const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    let fim = -1;
    for (let i = bytes.length - 22; i >= Math.max(0, bytes.length - 66000); i--) if (dv.getUint32(i, true) === 0x06054b50) { fim = i; break; }
    if (fim < 0) throw new Error('arquivo .xlsx inválido');
    const total = dv.getUint16(fim + 10, true);
    let p = dv.getUint32(fim + 16, true);
    const out = {}, td = new TextDecoder('utf-8');
    for (let n = 0; n < total; n++) {
      if (dv.getUint32(p, true) !== 0x02014b50) break;
      const metodo = dv.getUint16(p + 10, true), tam = dv.getUint32(p + 20, true);
      const lNome = dv.getUint16(p + 28, true), lExtra = dv.getUint16(p + 30, true), lCom = dv.getUint16(p + 32, true);
      const local = dv.getUint32(p + 42, true);
      const nome = td.decode(bytes.subarray(p + 46, p + 46 + lNome));
      p += 46 + lNome + lExtra + lCom;
      if (!querer(nome)) continue;
      const ini = local + 30 + dv.getUint16(local + 26, true) + dv.getUint16(local + 28, true);
      const dado = bytes.subarray(ini, ini + tam);
      out[nome] = td.decode(metodo === 0 ? dado : await inflar(dado));
    }
    return out;
  }
  const colIdx = ref => { let n = 0; for (const ch of String(ref).replace(/\d+$/, '')) n = n * 26 + ch.charCodeAt(0) - 64; return n - 1; };
  async function lerXlsx(buffer) {
    const bytes = buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer);
    const f = await lerZip(bytes, n => /^xl\/(workbook\.xml|_rels\/workbook\.xml\.rels|sharedStrings\.xml|worksheets\/[^/]+\.xml)$/.test(n));
    let alvo = Object.keys(f).filter(n => n.startsWith('xl/worksheets/')).sort()[0];
    const rid = (f['xl/workbook.xml'] || '').match(/<sheet\b[^>]*\br:id="([^"]+)"/);
    if (rid) {
      const rel = (f['xl/_rels/workbook.xml.rels'] || '').match(new RegExp(`<Relationship\\b[^>]*Id="${rid[1]}"[^>]*/?>`));
      const tg = rel && rel[0].match(/Target="([^"]+)"/);
      if (tg) { const t = tg[1].replace(/^\/?(xl\/)?/, 'xl/'); if (f[t]) alvo = t; }
    }
    if (!alvo) throw new Error('a planilha não tem nenhuma aba');
    const textoDe = xml => [...xml.matchAll(/<t\b[^>]*>([\s\S]*?)<\/t>/g)].map(m => decodeXml(m[1])).join('');
    const compart = [...(f['xl/sharedStrings.xml'] || '').matchAll(/<si>([\s\S]*?)<\/si>/g)].map(m => textoDe(m[1]));
    const linhas = [];
    for (const m of f[alvo].matchAll(/<row\b[^>]*>([\s\S]*?)<\/row>/g)) {
      const linha = [];
      for (const c of m[1].matchAll(/<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
        const at = c[1], corpo = c[2] || '';
        const ref = (at.match(/\br="([A-Z]+\d+)"/) || [])[1];
        const tipo = (at.match(/\bt="([^"]+)"/) || [])[1] || 'n';
        const v = (corpo.match(/<v>([\s\S]*?)<\/v>/) || [])[1];
        let val = '';
        if (tipo === 's') val = compart[parseInt(v, 10)] ?? '';
        else if (tipo === 'inlineStr') val = textoDe(corpo);
        else if (tipo === 'str' || tipo === 'e') val = v != null ? decodeXml(v) : '';
        else if (tipo === 'b') val = v === '1';
        else val = v != null && v !== '' ? Number(v) : '';
        linha[ref ? colIdx(ref) : linha.length] = val;
      }
      linhas.push(Array.from(linha, x => x ?? ''));
    }
    return linhas;
  }
  function lerCsv(txt) {
    txt = String(txt || '').replace(/^﻿/, '');
    const primeira = txt.split(/\r?\n/)[0] || '';
    const sep = (primeira.match(/;/g) || []).length >= (primeira.match(/,/g) || []).length ? ';' : ',';
    const linhas = []; let linha = [], campo = '', aspas = false;
    for (let i = 0; i < txt.length; i++) {
      const ch = txt[i];
      if (aspas) { if (ch === '"') { if (txt[i + 1] === '"') { campo += '"'; i++; } else aspas = false; } else campo += ch; continue; }
      if (ch === '"') aspas = true;
      else if (ch === sep) { linha.push(campo); campo = ''; }
      else if (ch === '\n' || ch === '\r') { if (ch === '\r' && txt[i + 1] === '\n') i++; linha.push(campo); linhas.push(linha); linha = []; campo = ''; }
      else campo += ch;
    }
    if (campo || linha.length) { linha.push(campo); linhas.push(linha); }
    return linhas.filter(l => l.some(c => String(c).trim()));
  }

  // ── Colunas ──
  function acharColunas(cab) {
    const c = (cab || []).map(normCab);
    const ach = (...testes) => { for (const t of testes) { const i = c.findIndex(t); if (i >= 0) return i; } return -1; };
    return {
      sku: ach(x => x === 'sku interno', x => x === 'sku', x => x.startsWith('sku')),
      titulo: ach(x => x === 'titulo', x => x === 'nome', x => x.startsWith('titulo')),
      custo: ach(x => ['custo unitario medio', 'custo unitario', 'custo', 'preco de custo'].includes(x),
        x => x.startsWith('custo') && !/extra|ads|frete|envio|total|atual/.test(x)),
      extra: ach(x => x.startsWith('custo extra')),
      anuncio: ach(x => x === 'anuncio' || x === 'anuncios' || x === 'codigo do anuncio'),
      variacao: ach(x => x === 'codigo da variacao' || x === 'id variacao' || x === 'variacao id' || x === 'codigo variacao'),
    };
  }

  // ── Casamento ──
  // alvos: [{ id, sku, nome, custo, custoExtra, anuncios:[{sku, nome}] }] (linhas da tela Produtos)
  function casar(linhas, alvos) {
    const cab = linhas[0] || [];
    const col = acharColunas(cab);
    if (col.sku < 0 && col.titulo < 0) return { erro: 'Não achei a coluna de SKU nem a de título na planilha.', col };
    if (col.custo < 0) return { erro: 'Não achei a coluna de custo (ex.: "Custo Unitário Médio" ou "custo").', col };
    const porSku = new Map(), porTit = new Map(), porAn = new Map();
    const add = (m, k, a) => { if (!k) return; if (!m.has(k)) m.set(k, new Set()); m.get(k).add(a); };
    for (const a of alvos) {
      add(porSku, normSku(a.sku), a); add(porTit, normTit(a.nome), a);
      for (const an of a.anuncios || []) { add(porSku, normSku(an.sku), a); add(porTit, normTit(an.nome), a); add(porAn, String(an.id), a); }
    }
    // "shopee:123 ml:MLB456" ou "123" → ids de anúncio
    const idsDe = v => String(v ?? '').split(/[\s,]+/).map(x => x.replace(/^[a-z]+:/i, '').trim()).filter(Boolean);
    const res = [];
    linhas.slice(1).forEach((l, i) => {
      const sku = col.sku >= 0 ? String(l[col.sku] ?? '').trim() : '';
      const titulo = col.titulo >= 0 ? String(l[col.titulo] ?? '').trim() : '';
      if (!sku && !titulo && (l[col.custo] === '' || l[col.custo] == null)) return; // linha vazia
      const chaveVar = col.variacao >= 0 ? String(l[col.variacao] ?? '').trim() : '';
      const r = { linha: i + 2, sku, titulo, custo: r2(num(l[col.custo])), extra: col.extra >= 0 ? r2(num(l[col.extra])) : null, ...(chaveVar ? { chaveVar } : {}) };
      if (chaveVar && (l[col.custo] === '' || l[col.custo] == null)) return; // variação sem custo próprio: usa o do produto
      // produto pai sem custo, mas com variações com custo na planilha: o pai não precisa de custo (não é erro)
      if (!chaveVar && (l[col.custo] === '' || l[col.custo] == null) && col.anuncio >= 0 && col.variacao >= 0) {
        const meus = new Set(idsDe(l[col.anuncio]));
        const temVarComCusto = linhas.slice(1).some(o => { const cv = String(o[col.variacao] ?? '').trim(); return cv && meus.has(cv.split('#')[0]) && num(o[col.custo]) > 0; });
        if (temVarComCusto) return;
      }
      if (!(r.custo > 0)) { r.status = 'erro'; r.motivo = 'custo vazio ou inválido'; res.push(r); return; }
      let cands = [];
      // 1) código do anúncio / da variação (exportados pela tela): resolve SKU repetido em contas diferentes
      const ids = chaveVar ? [chaveVar.split('#')[0]] : col.anuncio >= 0 ? idsDe(l[col.anuncio]) : [];
      if (ids.length) { const set = new Set(); for (const id of ids) for (const a of (porAn.get(id) || [])) set.add(a); cands = [...set]; r.via = 'anuncio'; }
      if (!cands.length) { cands = sku ? [...(porSku.get(normSku(sku)) || [])] : []; r.via = 'sku'; }
      if (!cands.length && titulo) { cands = [...(porTit.get(normTit(titulo)) || [])]; r.via = 'titulo'; }
      if (!cands.length) { r.status = 'erro'; r.motivo = 'nenhum produto com esse SKU nem esse título'; r.via = null; }
      else if (cands.length > 1) { r.status = 'erro'; r.motivo = `${r.via === 'sku' ? 'SKU' : 'título'} bate com ${cands.length} produtos diferentes`; r.opcoes = cands.map(a => a.sku || a.nome); }
      else { r.status = 'ok'; r.alvo = cands[0]; }
      res.push(r);
    });
    // mesmo produto recebendo custos diferentes de linhas diferentes: nenhuma vale
    const porAlvo = new Map();
    for (const r of res) if (r.status === 'ok') { const k = String(r.alvo.id) + (r.chaveVar ? '#' + r.chaveVar : ''); if (!porAlvo.has(k)) porAlvo.set(k, []); porAlvo.get(k).push(r); }
    for (const grupo of porAlvo.values()) {
      if (grupo.length < 2) continue;
      const custos = new Set(grupo.map(r => r.custo));
      if (custos.size > 1) for (const r of grupo) { r.status = 'erro'; r.motivo = `linhas ${grupo.map(g => g.linha).join(', ')} mandam custos diferentes para o mesmo produto`; }
      else for (const r of grupo.slice(1)) { r.status = 'repetida'; r.motivo = `mesmo produto e mesmo custo da linha ${grupo[0].linha}`; }
    }
    for (const r of res) if (r.status === 'ok') {
      if (r.chaveVar) { r.custoAntigo = r2(+(r.alvo.custosVariacao || {})[r.chaveVar] || 0); r.status = Math.abs(r.custoAntigo - r.custo) < 0.005 ? 'igual' : 'muda'; continue; }
      r.custoAntigo = r2((+r.alvo.custo || 0));
      r.status = Math.abs(r.custoAntigo - r.custo) < 0.005 && (r.extra == null || Math.abs((+r.alvo.custoExtra || 0) - r.extra) < 0.005) ? 'igual' : 'muda';
    }
    const conta = s => res.filter(r => r.status === s).length;
    return { col, linhas: res, resumo: { total: res.length, muda: conta('muda'), igual: conta('igual'), repetida: conta('repetida'), erro: conta('erro'), peloTitulo: res.filter(r => r.status === 'muda' && r.via === 'titulo').length } };
  }

  const api = Object.freeze({ lerXlsx, lerCsv, acharColunas, casar, normSku, normTit, num });
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.GLRCustoPlanilha = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
