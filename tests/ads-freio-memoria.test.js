const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');

const src = fs.readFileSync(path.join(__dirname, '../api/agente-cron.js'), 'utf8');

test('Shopee: memória do freio impede apertar de novo campanha cujo aperto foi desfeito', () => {
  assert.match(src, /const FREIO_MEMORIA_DIAS = 14;/);
  // o mapa sai dos desfeitos (automáticos ou aprovados) dos últimos 14 dias
  assert.match(src, /\(d\.desfeito_auto \|\| d\.freio_volume\) && Date\.now\(\) - Date\.parse\(l\.criado_em\) < FREIO_MEMORIA_DIAS \* 864e5\) desfeitas\.set/);
  // a trava fica dentro da contenção, depois do limite forte/margem e antes de subir ROAS ou cortar orçamento
  const ini = src.indexOf('const prejuizo = metaMargem != null && acosJanela * 100 > metaMargem;');
  const trava = src.indexOf('if (desfeitaEm && !forteAcos && !prejuizo)', ini);
  const conter = src.indexOf('if (usarRoasConter) {', ini);
  assert.ok(ini > 0 && trava > ini && conter > trava, 'trava antes de conter');
  assert.ok(src.indexOf('const forteAcos', ini - 400) < ini, 'forteAcos definido antes');
  const bloco = src.slice(trava, conter);
  assert.match(bloco, /continue;/);
  assert.doesNotMatch(bloco, /executarRoasTarget|executarOrcamento/);
});

test('Shopee: a trava só reduz ações; acelerar, pausar e desfazer seguem iguais', () => {
  const usos = src.split('desfeitas.get(').length - 1;
  assert.strictEqual(usos, 1);
});

test('ML consultivo: sugestão ignorada 2 vezes descansa; pausar e estoque nunca descansam', () => {
  const ml = fs.readFileSync(path.join(__dirname, '../api/_agente-ml.js'), 'utf8');
  assert.match(ml, /l\.resultado === 'expirado' && !l\.dados\.motivo_expirado\) vencidas\.set/);
  assert.match(ml, /n >= 2 && !ocupadas\.has\(k\) && !\/\^est:\/\.test\(k\)\) descanso\.add\(k\)/);
  const ini = ml.indexOf('async function sugerir(chave, titulo, explicacao, dados) {');
  const linha = ml.slice(ini, ml.indexOf('\n', ml.indexOf('\n', ini) + 1));
  assert.match(linha, /descanso\.has\(chave\) && !\['pausar', 'estoque_minimo'\]\.includes\(dados\?\.acao\)/);
  assert.doesNotMatch(linha, /tentarAplicar/);
});

test('ML: só sugere, exceto conta com o modo autônomo da Adman em execução (01/12/2026)', () => {
  const ml = fs.readFileSync(path.join(__dirname, '../api/_agente-ml.js'), 'utf8');
  assert.match(ml, /const ML_SO_SUGERIR = true;/);
  const ini = ml.indexOf('async function tentarAplicar(d) {');
  const corpo = ml.slice(ini, ml.indexOf('aplicarAcaoML(d', ini));
  assert.match(corpo, /if \(ML_SO_SUGERIR && !admanA\) return \{ ok: false \};/);
  // a escrita pela Adman só liga com ligado=true e modo=execucao na glr_ads_autonomo
  assert.match(ml, /glr_ads_autonomo', `conta_id=eq\.\$\{encodeURIComponent\(contaId\)\}&ligado=eq\.true&modo=eq\.execucao/);
  assert.strictEqual(ml.split('await aplicarAcaoML(').length - 1, 1, 'só tentarAplicar chama a escrita');
});
