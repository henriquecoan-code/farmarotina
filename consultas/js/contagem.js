// Motor da contagem do estoque (lista de contagens, tela da contagem, celular e gravação), usado por duas telas:
//   Controlados → Contagem do estoque (controlados.js): por lote
//   Contagem geral (contagem-geral.js): os outros produtos, um total por produto
// Uma contagem fica EM ANDAMENTO até alguém finalizar, mesmo em outro dia ou outro computador; finalizada, dá para reabrir.
//   {cfg.colecao}/{AAAA-MM-DD_classe_lista[_x]} {
//     data (do começo), classe, lista, status: 'andamento' | 'finalizada', finalizadaEm, totais,
//     valores: { chave: 'digitado' }, base: { chave: bipado na hora em que foi digitado }, extras: [{ id, lote }],
//     sistema: { chave: { q: saldo do sistema na hora em que foi contado, c: contado } }, itens: [retrato ao finalizar],
//     obs: { chave: 'anotação do produto/lote', geral: 'anotação da contagem inteira' } (só existe quando há anotação) }
//   Na geral (cfg.compacta), valores/base/extras/sistema/obs vão em "numeros" (JSON) e o retrato em {id}/partes/itens.
//   contagem_sessoes/…  contagem aberta para os celulares (formato em contar.js)
// Chave: 'id|LOTE'; 'id|' sem lote; 'id|+LOTE' lote fora do sistema.
// O saldo do sistema é congelado quando o produto é contado: venda feita depois não vira diferença.
// Gravações antigas dos controlados (sem status) só têm itens; ao continuar, os números saem de lá.
import { db } from '../../js/db.js';
import { NOME_FARMACIA } from '../../js/config.js';
import { $, $$, agoraLocal, esc, html, icone, fmtData, fmtDataHora, fmtNum, hoje, toast, mensagemErro, normalizar, abrirDialogo } from '../../js/util.js';
import { api as apiPonte, telaErro } from './comum.js';

const COL_SESSAO = 'contagem_sessoes';
const LINHAS_POR_VEZ = 300;

// cfg: { tipo, nome, colecao, guardado, pendentes, demo, rota(c), titulo(c), campos(), ligar(form), lerFiltros(form) → { classe, lista },
//        unidade ('lotes' | 'produtos'), semLotes, compacta, versaoPonte }
// Devolve { aba(corpo, botoes), parar() }; chamar parar() ao sair da tela.
export function criarContagem(cfg) {
const COL_CONT = cfg.colecao;
const api = (caminho) => apiPonte(caminho, cfg.demo);
let filtro = { busca: '', mostrar: 'todos', limite: LINHAS_POR_VEZ };
const VAZIA = { chave: '', valores: {}, base: {}, extras: [], sistema: {}, obs: {}, sujas: [] };
const SUJA_OBS = 'obs:'; // em sujas, anotação ainda não gravada: 'obs:' + chave (separada do número do mesmo produto)
let estoque = null;    // resposta de /controlados/estoque da contagem aberta
let contagem = { ...VAZIA }; // contagem aberta, com cópia neste navegador (sujas = chaves ainda não gravadas na nuvem)
let contagemDoc = null; // documento na nuvem (null = ainda não criado)
let contagemEstado = ''; // texto "salvo"
let contagemErro = '';   // motivo da última gravação recusada
let finalizadaFora = ''; // quem finalizou em outro computador enquanto estava aberta aqui
try {
  const local = JSON.parse(localStorage.getItem(cfg.guardado) || '{}');
  // Rascunho da versão anterior: nada dele foi para a nuvem
  if (local.chave) contagem = { ...VAZIA, obs: {}, ...local, sujas: local.sujas || Object.keys(local.valores || {}) };
} catch { /* vazio */ }
// Contagens com números que ainda não chegaram à nuvem quando outra foi aberta: { chave: contagem }
const GUARDADO_PENDENTES = cfg.pendentes;
const lerPendentes = () => { try { return JSON.parse(localStorage.getItem(GUARDADO_PENDENTES) || '{}'); } catch { return {}; } };
function mudarPendente(chave, dados) {
  const p = lerPendentes();
  if (dados) p[chave] = dados; else if (p[chave]) delete p[chave]; else return;
  try { localStorage.setItem(GUARDADO_PENDENTES, JSON.stringify(p)); } catch { /* ignora */ }
}
let timerLocal = null;
const guardarContagem = () => {
  clearTimeout(timerLocal);
  timerLocal = null;
  try { localStorage.setItem(cfg.guardado, JSON.stringify(contagem)); } catch { /* ignora */ }
};
// Em lote (ex.: "Não contados = 0" em milhares de produtos) grava uma vez só
const guardarLogo = () => { timerLocal ||= setTimeout(guardarContagem, 200); };
window.addEventListener('pagehide', () => { if (timerLocal) guardarContagem(); });

// Na contagem geral os mapas vão num texto só: milhares de chaves passariam do limite de índices do Firestore
const CAMPOS = ['valores', 'base', 'extras', 'sistema'];
const empacotar = (c) => {
  const dados = Object.fromEntries(CAMPOS.map((k) => [k, c[k]]));
  // Só vai quando existe (ou para apagar a que estava lá): contagem sem anotação não depende das regras novas do Firebase
  if (Object.keys(c.obs).length || (c === contagem && contagemDoc?.obs)) dados.obs = c.obs;
  return cfg.compacta ? { numeros: JSON.stringify(dados) } : dados;
};
const desempacotar = (doc) => {
  if (!doc?.numeros) return doc;
  const { numeros, ...resto } = doc;
  try { return { ...resto, ...JSON.parse(numeros) }; } catch { return resto; }
};
const numeroDigitado = (v) => (v === '' || v === undefined || v === null ? null : Number(String(v).replace(',', '.')));
const arred = (n) => Math.round(n * 1000) / 1000;
const situacaoContagem = (c) => c.status || (Number(c.contados) < Number(c.lotes) ? 'andamento' : 'finalizada');
const tituloContagem = (c) => cfg.titulo(c);

// ---------- contagem pelo celular (contar.html) ----------
// celular.valores = soma do que todos os aparelhos biparam, por lote. A sessão acompanha a contagem até ela ser finalizada;
// parar e voltar a contar no celular usa a mesma sessão, para as leituras continuarem somando.
// pronto = as leituras já vieram do servidor (antes disso não dá para congelar nem somar nada).
let celular = { sessao: null, valores: {}, aparelhos: [], pronto: true };
let pararOuvinte = null;
let pararContagens = null;
let timerSalvar = null;
let timerEstoque = null;
let finalizando = false;
const PRODUTOS_POR_PARTE = 500; // cada documento do Firestore aceita até 1 MB

// Sai da contagem aberta (troca de aba ou volta para a lista): grava o que faltou e para os ouvintes
function pararCelular() {
  if (timerSalvar) salvarAndamento();
  pararOuvinte?.();
  pararContagens?.();
  clearInterval(timerEstoque);
  pararOuvinte = pararContagens = timerEstoque = null;
}

function ouvirCelular(sessao, aoMudar) {
  pararOuvinte?.();
  pararOuvinte = null;
  celular = { sessao, valores: {}, aparelhos: [], pronto: !sessao };
  if (!sessao) return;
  pararOuvinte = db.observar(`${COL_SESSAO}/${sessao.id}/leituras`, (docs, { doCache }) => {
    const valores = {};
    for (const d of docs) for (const [k, n] of Object.entries(d.valores || {})) valores[k] = arred((valores[k] || 0) + n);
    celular = { ...celular, valores, aparelhos: docs, pronto: celular.pronto || !doCache };
    aoMudar();
  }, { erro: (e) => toast(mensagemErro(e), 'erro') });
}

async function acharSessao(chave) {
  const lista = await db.listar(COL_SESSAO, { ordem: 'criadoLocal', onde: ['chave', chave] });
  return lista[0] || null;
}

// Manda (ou atualiza) a lista de produtos e abre a sessão para os celulares
async function abrirSessao() {
  const itens = [
    ...estoque.produtos.map((p) => {
      const lotes = p.lotes.map((l) => ({ lote: l.lote, validade: l.validade || '' }));
      const resto = p.saldoAtual - p.lotes.reduce((s, l) => s + l.qtd, 0);
      if (Math.abs(resto) > 1e-6) lotes.push({ lote: '', validade: '' });
      return { i: p.id, n: p.nome, c: p.codigos, l: lotes };
    }),
    ...estoque.zerados.map((p) => ({ i: p.id, n: p.nome, c: p.codigos, l: [] })),
  ];
  const atual = celular.sessao;
  const id = atual?.id || `${contagem.chave.replace(/,/g, '-')}_${Date.now().toString(36)}`;
  const partes = [];
  for (let k = 0; k < itens.length; k += PRODUTOS_POR_PARTE) partes.push(itens.slice(k, k + PRODUTOS_POR_PARTE));
  const dados = { status: 'aberta', nPartes: partes.length, nProdutos: estoque.produtos.length };
  // As partes vão antes: a contagem só aparece no celular com a lista completa
  await Promise.all(partes.map((produtos, n) => db.definir(`${COL_SESSAO}/${id}/partes`, String(n), { n, produtos })));
  if (atual) { await db.atualizar(COL_SESSAO, id, dados); return { ...atual, ...dados }; }
  const nova = { data: contagem.data, chave: contagem.chave, tipo: cfg.tipo, titulo: `${cfg.nome} · ${tituloContagem(estoque)}`, ...dados };
  await db.definir(COL_SESSAO, id, nova);
  return { id, ...nova };
}

async function pararSessao(extra = {}) {
  const s = celular.sessao;
  if (!s || (s.status !== 'aberta' && !Object.keys(extra).length)) return;
  await db.atualizar(COL_SESSAO, s.id, { status: 'encerrada', ...extra });
  celular.sessao = { ...s, status: 'encerrada', ...extra };
}

// ---------- gravação da contagem em andamento ----------
function marcarSuja(chave) {
  if (!contagem.sujas.includes(chave)) contagem.sujas.push(chave);
  guardarLogo();
  if (finalizando) return;
  contagemEstado = 'salvando…';
  mostrarEstadoContagem();
  clearTimeout(timerSalvar);
  timerSalvar = setTimeout(salvarAndamento, cfg.compacta ? 3000 : 1500);
}
function mostrarEstadoContagem() {
  const el = $('[data-estado-contagem]');
  if (el) el.textContent = contagemEstado;
  const aviso = $('[data-erro-contagem]');
  if (!aviso) return;
  aviso.hidden = !contagemErro;
  aviso.innerHTML = contagemErro ? `${icone('cloud-off')}<span><b>Os números estão só neste computador: o Firebase não aceitou a gravação.</b><br>${esc(contagemErro)}<br>
    Pode continuar contando; vou tentar de novo sozinho.</span>` : '';
}
function totaisContagem(linhas) {
  const contadas = linhas.filter((l) => l.contado !== null && !Number.isNaN(l.contado));
  return { lotes: linhas.length, contados: contadas.length, comDiferenca: contadas.filter((l) => l.dif).length };
}

// Grava valores, base, extras e sistema (sem os itens, que só entram ao finalizar)
async function salvarAndamento(extra = {}) {
  if (finalizando && !extra.status) return false;
  clearTimeout(timerSalvar);
  timerSalvar = null;
  if (!estoque || !contagem.chave) return false;
  const alvo = contagem; // se outra contagem abrir durante a gravação, não mexe nela
  const enviadas = [...alvo.sujas];
  const dados = {
    status: 'andamento', ...totaisContagem(linhasContagem()), ...empacotar(alvo), ...extra,
  };
  try {
    if (contagemDoc) await db.atualizar(COL_CONT, alvo.chave, dados);
    else {
      const novo = { data: alvo.data, classe: estoque.classe, lista: estoque.lista || '', ...(cfg.compacta ? {} : { itens: [] }), ...dados };
      const criado = desempacotar({ id: alvo.chave, ...novo });
      contagemDoc = criado;
      try { await db.definir(COL_CONT, alvo.chave, novo); } catch (e) { if (contagemDoc === criado) contagemDoc = null; throw e; }
    }
    // O que mudou durante a gravação já marcou um novo timer e continua sujo
    if (!timerSalvar) alvo.sujas = alvo.sujas.filter((k) => !enviadas.includes(k));
    if (alvo !== contagem && !alvo.sujas.length) mudarPendente(alvo.chave, null);
    if (alvo === contagem) { guardarContagem(); contagemErro = ''; finalizadaFora = ''; contagemEstado = timerSalvar ? 'salvando…' : `salvo às ${new Date().toTimeString().slice(0, 5)}`; }
    mostrarEstadoContagem();
    return true;
  } catch (e) {
    console.error(e);
    if (alvo === contagem) falhou(e);
    return false;
  }
}

// Gravação recusada: os números continuam aqui, marcados para gravar, e tenta de novo a cada 30 segundos
function falhou(e) {
  contagem.sujas = [...new Set([...contagem.sujas, ...Object.keys(contagem.valores), ...Object.keys(contagem.sistema),
    ...Object.keys(contagem.obs).map((k) => SUJA_OBS + k)])];
  guardarContagem();
  contagemEstado = 'não salvo na nuvem';
  contagemErro = String(e?.code || '').includes('permission-denied')
    ? 'Publique as regras mais recentes (firestore.rules) no console do Firebase. Se já foram publicadas, peça ao administrador para liberar este módulo para o seu usuário.'
    : mensagemErro(e);
  mostrarEstadoContagem();
  clearTimeout(timerSalvar);
  timerSalvar = finalizando ? null : setTimeout(salvarAndamento, 30_000);
}
// Com internet lenta a recusa chega depois de a gravação já ter sido dada como pendente
window.addEventListener('erro-sync', (e) => {
  if (estoque && contagem.chave && !contagemErro && String(e.detail?.code || '').includes('permission-denied')) falhou(e.detail);
});

// Junta o que veio da nuvem com o que ainda não foi gravado aqui (outro computador pode estar na mesma contagem)
function juntarNuvem(doc) {
  const sujas = new Set(contagem.sujas);
  const campo = (nome) => {
    const junto = { ...(doc[nome] || {}) };
    for (const k of sujas) { if (contagem[nome][k] === undefined) delete junto[k]; else junto[k] = contagem[nome][k]; }
    return junto;
  };
  const obs = { ...(doc.obs || {}) };
  for (const s of sujas) {
    if (!s.startsWith(SUJA_OBS)) continue;
    const k = s.slice(SUJA_OBS.length);
    if (contagem.obs[k]) obs[k] = contagem.obs[k]; else delete obs[k];
  }
  const extras = [...(doc.extras || [])];
  for (const x of contagem.extras) if (!extras.some((e) => e.id === x.id && e.lote === x.lote)) extras.push(x);
  contagem = { ...contagem, valores: campo('valores'), base: campo('base'), sistema: campo('sistema'), extras, obs };
  guardarContagem();
}

// Gravação antiga, ou finalizada pela versão anterior: os números estão só nos itens
function doFormatoAntigo(doc) {
  if (doc.valores) return doc;
  const r = { ...doc, valores: {}, base: {}, sistema: {}, extras: [] };
  for (const i of doc.itens || []) {
    const chave = `${i.id}|${i.foraDoSistema ? '+' : ''}${i.lote}`;
    if (i.foraDoSistema) r.extras.push({ id: i.id, lote: i.lote });
    if (i.contado === null || i.contado === undefined) continue;
    r.valores[chave] = String(i.contado).replace('.', ',');
    r.sistema[chave] = { q: i.sistema, c: i.contado };
  }
  return r;
}

// ---------- tela: lista de contagens ----------
function abaContagem(corpo, botoes) {
  estoque = null;
  botoes.innerHTML = `<button type="button" class="btn" data-historico>${icone('history')} Contagens finalizadas</button>`;
  corpo.innerHTML = `
    <section class="cartao ctrl-andamento"><h3>${icone('progress')} Contagens em andamento</h3><div data-andamento><div class="mudo">Carregando…</div></div></section>
    <form class="cartao ctrl-filtros" data-filtros>
      ${cfg.campos()}
      <div class="ctrl-gerar"><button class="btn pri">${icone('player-play')} Começar contagem</button></div>
    </form>
    <div data-resultado></div>`;
  const abrir = (c) => abrirContagem(corpo, botoes, c);
  $('[data-historico]', botoes).onclick = () => dialogoHistorico(abrir);

  let abertas = [], antigas = [], conhecidas = null, soCelular = [];
  // Números que ficaram só neste navegador (versão anterior, ou sem internet)
  const daChave = (chave, extra) => {
    const [data, classe, lista] = chave.split('_');
    return lista ? { id: chave, data, classe: Number(classe), lista: lista === 'todas' ? '' : lista, ...extra } : null;
  };
  const rascunhos = () => [contagem, ...Object.values(lerPendentes())].filter((x) => x.chave && x.sujas.length && (Object.keys(x.valores).length || Object.keys(x.obs || {}).length))
    .map((x) => daChave(x.chave, { aviso: 'guardada só neste computador' }));
  const listar = () => {
    const alvo = $('[data-andamento]', corpo);
    if (!alvo) return;
    const lista = [...abertas, ...antigas.filter((a) => !abertas.some((x) => x.id === a.id))];
    // Só depois de saber o que existe na nuvem, para não mostrar como pendente o que já foi salvo
    if (conhecidas) for (const r of [...soCelular, ...rascunhos()]) if (r && !conhecidas.has(r.id) && !lista.some((x) => x.id === r.id)) lista.push(r);
    lista.sort((a, b) => b.data.localeCompare(a.data));
    alvo.innerHTML = lista.length ? `<div class="lista">${lista.map((c, i) => `<button type="button" class="linha" data-i="${i}">
        <span class="linha-texto"><span class="linha-titulo">${esc(tituloContagem(c))}</span>
          <span class="linha-sub">Começou em ${fmtData(c.data)}${c.aviso ? ` · ${c.aviso}`
            : ` · ${fmtNum(Number(c.contados) || 0, 0)}/${fmtNum(Number(c.lotes) || 0, 0)} ${cfg.unidade} contados · ${esc(c.atualizadoPorNome || '')} em ${esc(fmtDataHora(c.atualizadoLocal || ''))}`}</span></span>
        <b class="ctrl-continuar">Continuar ${icone('chevron-right')}</b></button>`).join('')}</div>`
      : '<div class="mudo">Nenhuma contagem em andamento.</div>';
    $$('[data-i]', alvo).forEach((b) => { b.onclick = () => abrir(lista[b.dataset.i]); });
  };
  const erro = (e) => { const a = $('[data-andamento]', corpo); if (a) a.innerHTML = `<div class="alerta atencao">${esc(mensagemErro(e))}</div>`; };
  pararContagens = db.observar(COL_CONT, (docs) => { abertas = docs; listar(); }, { onde: ['status', 'andamento'], erro });
  // Salvas pela versão anterior sem terminar (não têm status)
  // e contagens da versão anterior que só existem nas leituras dos celulares
  Promise.all([db.listar(COL_CONT, { ordem: 'data', limite: 8 }), db.listar(COL_SESSAO, { ordem: 'criadoLocal', onde: ['status', 'aberta'] })]).then(([l, s]) => {
    antigas = l.filter((c) => !c.status && situacaoContagem(c) === 'andamento');
    conhecidas = new Set(l.map((c) => c.id));
    soCelular = s.filter((x) => x.tipo === cfg.tipo).map((x) => daChave(x.chave, { aviso: 'contada pelo celular' }));
    listar();
  }).catch(erro);

  const form = $('[data-filtros]', corpo);
  cfg.ligar?.(form);
  form.onsubmit = async (e) => {
    e.preventDefault();
    const { classe, lista } = cfg.lerFiltros(form);
    const igual = [...abertas, ...antigas, ...soCelular.filter((c) => c && !conhecidas.has(c.id))].find((c) => Number(c.classe) === classe && (c.lista || '') === lista);
    if (igual && confirm(`Já existe uma contagem em andamento com esses filtros, começada em ${fmtData(igual.data)}.\n\nOK = continuar essa contagem\nCancelar = começar outra do zero`)) { abrir(igual); return; }
    let id = `${hoje()}_${classe}_${lista || 'todas'}`;
    try { if (igual?.id === id || await db.obter(COL_CONT, id)) id += `_${Date.now().toString(36)}`; } catch { /* sem internet: usa o id do dia */ }
    abrir({ id, data: hoje(), classe, lista, nova: true });
  };
}

// Lê o estoque de agora e abre a contagem (nova, em andamento ou finalizada que vai ser reaberta)
async function abrirContagem(corpo, botoes, c) {
  pararCelular();
  finalizando = false;
  botoes.innerHTML = '';
  corpo.innerHTML = `<div data-resultado><div class="vazio">${icone('loader-2 girar')} Lendo o estoque…</div></div>`;
  const alvo = $('[data-resultado]', corpo);
  const naTela = () => alvo.isConnected;
  const redesenhar = () => { if (naTela() && estoque) desenharContagem(corpo, botoes); };
  const ler = async () => ({ ...(await api(cfg.rota(c))), classe: Number(c.classe), lista: c.lista || '' });
  try {
    const [lido, doc, sessao] = await Promise.all([ler(), c.nova ? null : db.obter(COL_CONT, c.id).then(desempacotar), c.nova ? null : acharSessao(c.id)]);
    if (!naTela()) return;
    if (contagem.chave !== c.id) {
      if (contagem.chave && contagem.sujas.length) mudarPendente(contagem.chave, contagem);
      contagem = { ...VAZIA, valores: {}, base: {}, extras: [], sistema: {}, obs: {}, sujas: [], ...lerPendentes()[c.id] };
    }
    contagem = { ...contagem, chave: c.id, data: c.data };
    contagemDoc = doc;
    contagemEstado = doc ? 'salvo' : '';
    contagemErro = '';
    finalizadaFora = '';
    filtro = { busca: '', mostrar: 'todos', limite: LINHAS_POR_VEZ };
    if (doc) juntarNuvem(doFormatoAntigo(doc));
    guardarContagem();
    mudarPendente(c.id, null);
    estoque = lido;
    ouvirCelular(sessao, redesenhar);
    desenharContagem(corpo, botoes);
    // Reaberta, do formato antigo, ou com números só deste navegador: grava já como em andamento
    if ((doc && (doc.status !== 'andamento')) || contagem.sujas.length) {
      clearTimeout(timerSalvar);
      timerSalvar = setTimeout(salvarAndamento, 1500);
    }
    // Celulares ainda contando desde outro dia: atualiza a lista de produtos e lotes deles
    if (sessao?.status === 'aberta' && estoque.zerados && String(sessao.atualizadoLocal || '').slice(0, 10) < hoje()) {
      abrirSessao().then((s) => { if (naTela()) celular.sessao = s; }).catch((e) => console.error(e));
    }
  } catch (e) {
    console.error(e);
    estoque = null;
    if (naTela()) alvo.innerHTML = `<button type="button" class="voltar" data-recarregar>${icone('arrow-left')} Todas as contagens</button>${telaErro(e)}`;
    return;
  }
  // Outro computador mexeu ou finalizou
  let vista = false;
  pararContagens = db.observar(COL_CONT, (docs, { doCache }) => {
    if (!naTela() || !estoque) return;
    const d = desempacotar(docs.find((x) => x.id === c.id));
    if (!d) {
      // Sumiu da lista: pode ser gravação recusada pelo Firebase (some e volta) ou finalizada em outro computador.
      // Nunca fecha a tela; se foi mesmo finalizada, só avisa.
      if (!vista || doCache) return;
      vista = false;
      db.obter(COL_CONT, c.id).then((real) => {
        if (!naTela() || real?.status !== 'finalizada' || contagemErro) return;
        clearTimeout(timerSalvar); // gravar sozinho agora reabriria a contagem
        timerSalvar = null;
        finalizadaFora = real.atualizadoPorNome || 'Outra pessoa';
        redesenhar();
      }).catch((e) => console.error(e));
      return;
    }
    const voltou = !vista;
    vista = true;
    if (voltou) { finalizadaFora = ''; redesenhar(); }
    const numeros = (x) => JSON.stringify(['valores', 'base', 'sistema', 'extras', 'obs'].map((k) => (Array.isArray(x?.[k]) ? x[k] : Object.entries(x?.[k] || {}).sort(([a], [b]) => (a < b ? -1 : 1)))));
    const mudou = numeros(d) !== numeros(contagemDoc) && numeros(d) !== numeros(contagem);
    contagemDoc = d;
    if (!mudou) return;
    juntarNuvem(d);
    redesenhar();
  }, { onde: ['status', 'andamento'] });
  // Saldo sempre recente: é o que fica congelado quando o lote é contado
  timerEstoque = setInterval(async () => {
    if (document.hidden) return;
    try { const novo = await ler(); if (naTela() && estoque) { estoque = novo; redesenhar(); } } catch { /* tenta de novo depois */ }
  }, 120_000);
}

function abaVoltar(corpo, botoes) {
  pararCelular();
  abaContagem(corpo, botoes);
}

// ---------- linhas ----------
// Calcula contado e diferença de uma linha, e congela o saldo do sistema quando a contagem dela muda
function calcularLinha(l) {
  const { chave } = l;
  const digitado = numeroDigitado(contagem.valores[chave]);
  l.bipado = celular.valores[chave] ?? null;
  const cong = contagem.sistema[chave];
  if (!celular.pronto) { // leituras ainda chegando: mostra o que está gravado, sem mexer
    l.contado = cong ? cong.c : digitado;
    l.sistema = cong ? cong.q : l.agora;
    l.dif = l.contado === null || Number.isNaN(l.contado) ? null : arred(l.contado - l.sistema);
    return l;
  }
  // Digitado vale mais que o bipado, mas o que for bipado depois dele continua somando
  l.contado = digitado === null || Number.isNaN(digitado) ? (digitado === null ? l.bipado : null)
    : Math.max(0, arred(digitado + (contagem.base[chave] === undefined ? 0 : (l.bipado || 0) - contagem.base[chave])));
  if (l.contado === null) {
    if (cong) { delete contagem.sistema[chave]; marcarSuja(chave); }
    l.sistema = l.agora;
  } else {
    if (!cong || cong.c !== l.contado) { contagem.sistema[chave] = { q: l.agora, c: l.contado }; marcarSuja(chave); }
    l.sistema = contagem.sistema[chave].q;
  }
  l.dif = l.contado === null ? null : arred(l.contado - l.sistema);
  return l;
}

// Um item por lote com saldo; produto sem lote (ou com lotes que não somam o saldo) ganha uma linha. "agora" = saldo atual
function linhasContagem() {
  const linhas = [];
  const zerados = new Map((estoque.zerados || []).map((x) => [x.id, x]));
  const comSaldo = new Map(estoque.produtos.map((x) => [x.id, x]));
  for (const p of estoque.produtos) {
    const somaLotes = p.lotes.reduce((s, l) => s + l.qtd, 0);
    for (const l of p.lotes) linhas.push({ p, lote: l.lote, validade: l.validade, agora: l.qtd, chave: `${p.id}|${l.lote}` });
    if (Math.abs(somaLotes - p.saldoAtual) > 1e-6) linhas.push({ p, lote: '', validade: null, agora: p.saldoAtual - somaLotes, semLote: true, chave: `${p.id}|` });
  }
  // O que foi contado ou adicionado e não está no estoque de agora: lote fora do sistema, produto sem saldo achado na
  // prateleira, ou lote contado que depois foi todo vendido
  const existentes = new Set(linhas.map((l) => l.chave));
  const outras = [...contagem.extras.map((x) => `${x.id}|+${x.lote}`), ...Object.keys(celular.valores), ...Object.keys(contagem.valores)];
  const soAnotadas = new Set(Object.keys(contagem.obs).filter((k) => k.includes('|') && !outras.includes(k))); // vendido depois de anotado
  for (const chave of [...outras, ...soAnotadas]) {
    if (existentes.has(chave)) continue;
    existentes.add(chave);
    const i = chave.indexOf('|');
    const id = Number(chave.slice(0, i));
    const lote = chave.slice(i + 1);
    const z = zerados.get(id);
    const p = comSaldo.get(id)
      || { ...(z || { id, nome: contagemDoc?.itens?.find((x) => x.id === id)?.produto || `Produto ${id}` }), saldoAtual: 0, lotes: [] };
    const extra = lote.startsWith('+') || (lote !== '' && !contagem.sistema[chave]?.q && !soAnotadas.has(chave));
    // Sobra: produto ou lote achado na prateleira que o sistema não tem (vai no cartão "a mais", fora da tabela)
    const sobra = extra || (!comSaldo.has(id) && !contagem.sistema[chave]?.q);
    const nova = { p, lote: lote.replace(/^\+/, ''), validade: null, agora: 0, extra, sobra, semLote: lote === '', chave };
    const ultima = linhas.findLastIndex((l) => l.p.id === id);
    if (ultima < 0) linhas.push(nova); else linhas.splice(ultima + 1, 0, nova);
  }
  return linhas.map(calcularLinha);
}

// ---------- tela: contagem aberta ----------
function desenharContagem(corpo, botoes) {
  const alvo = $('[data-resultado]', corpo);
  // Chegou leitura do celular com alguém digitando aqui: redesenha e devolve o cursor ao mesmo campo
  const foco = document.activeElement?.closest?.('[data-resultado] tr[data-chave]')?.dataset.chave;
  const digitando = foco && document.activeElement.matches('[data-contado]') ? document.activeElement.value : null;
  const focoBusca = document.activeElement?.matches?.('[data-resultado] [data-busca]') ? document.activeElement.selectionStart : null;
  const focoGeral = document.activeElement?.matches?.('[data-resultado] [data-obs-geral]') ? [document.activeElement.selectionStart, document.activeElement.selectionEnd] : null;
  botoes.innerHTML = `
    <button type="button" class="btn" data-folha title="Imprimir a folha para contar à mão">${icone('file-text')}<span class="some-celular"> Folha</span></button>
    <button type="button" class="btn" data-imprimir title="Imprimir o resultado">${icone('printer')}<span class="some-celular"> Imprimir</span></button>
    <button type="button" class="btn pri" data-finalizar>${icone('circle-check')}<span> Finalizar contagem</span></button>`;
  const linhas = linhasContagem();
  const sobras = linhas.filter((l) => l.sobra);
  const nColunas = cfg.semLotes ? 5 : 9;
  const cabecalho = `<thead><tr><th>Produto</th>${cfg.semLotes ? '' : '<th>Laboratório</th><th>Fórmula (DCB)</th><th>Lote</th><th>Validade</th>'}
    <th class="num">Sistema</th><th class="num">Contado</th><th class="num">Diferença</th><th class="so-tela"></th></tr></thead>`;
  const aberta = celular.sessao?.status === 'aberta';
  alvo.innerHTML = `
    <button type="button" class="voltar so-tela" data-voltar>${icone('arrow-left')} Todas as contagens</button>
    <div class="cartao ctrl-situacao so-tela"><div><b>${esc(tituloContagem(estoque))}</b> <span class="selo-texto atencao">${finalizadaFora ? 'Finalizada' : 'Em andamento'}</span>
      <small>Começou em ${fmtData(contagem.data)} · <span data-estado-contagem>${esc(contagemEstado)}</span></small></div>
      <small>Tudo é salvo sozinho. Pode fechar e continuar outro dia; ela só termina em <b>Finalizar contagem</b>.</small></div>
    <div class="alerta perigo so-tela" data-erro-contagem hidden></div>
    ${finalizadaFora ? `<div class="alerta info so-tela">${icone('info-circle')}<span>${esc(finalizadaFora)} finalizou esta contagem em outro computador. Se você mudar algum número aqui, ela volta para em andamento.</span></div>` : ''}
    <div class="cartao ctrl-celular so-tela">
      <div>${icone('device-mobile')} ${aberta ? `<b>Aberta para o celular</b>
        <small>No celular: FarmaRotina → Consultas Trier → <b>Contar estoque</b>. ${celular.aparelhos.length
          ? `Já contaram: ${esc([...new Set(celular.aparelhos.map((a) => a.atualizadoPorNome))].join(', '))}.` : 'Esperando a primeira leitura…'}</small>`
        : '<b>Contar com a câmera do celular</b><small>Bipe as caixas na prateleira e acompanhe o resultado aqui, ao vivo.</small>'}</div>
      <div class="botoes"><button type="button" class="btn" data-zerar title="O que ninguém contou passa a valer zero">${icone('circle-number-0')} Não contados = 0</button>
        ${aberta ? `<button type="button" class="btn" data-parar>${icone('player-pause')} Parar no celular</button>`
          : `<button type="button" class="btn pri" data-abrir-celular>${icone('barcode')} Contar pelo celular</button>`}</div>
    </div>
    <div class="metricas ctrl-metricas" data-metricas></div>
    <div class="cartao ctrl-filtros-tela">
      <input type="search" data-busca placeholder="Filtrar por produto${cfg.semLotes ? ', laboratório ou código' : ', DCB ou lote'}" value="${esc(filtro.busca)}">
      <select data-mostrar aria-label="Mostrar">${[['todos', 'Mostrar todos'], ['faltam', 'Só o que falta contar'], ['contados', 'Só os contados'], ['dif', 'Só com diferença'], ['obs', 'Só com anotação']]
        .map(([v, n]) => `<option value="${v}" ${filtro.mostrar === v ? 'selected' : ''}>${n}</option>`).join('')}</select>
      <button type="button" class="btn" data-limpar>${icone('eraser')} Limpar contagem</button>
    </div>
    <div class="cartao so-tela"><label class="rotulo" for="obs-geral">${icone('notes')} Anotação geral da contagem</label>
      <textarea id="obs-geral" data-obs-geral rows="2" maxlength="2000" placeholder="Ex.: falta conferir a gaveta de cima; caixas separadas para devolução">${esc(contagem.obs.geral || '')}</textarea></div>
    <div class="area-impressao-cab so-impressao">
      <b>${esc(NOME_FARMACIA)} · Contagem do estoque: ${esc(cfg.nome)} (em andamento)</b>
      <span>${fmtData(contagem.data)} · ${esc(tituloContagem(estoque))}</span>
      <span class="ctrl-obs-papel" data-obs-papel>${textoObsPapel()}</span>
    </div>
    <div class="cartao ctrl-sobra ${sobras.length ? '' : 'so-tela'}">
      <div class="ctrl-sobra-topo"><div><b>${icone('package-import')} Produtos a mais <span class="selo-texto ${sobras.length ? 'atencao' : 'info'}">${sobras.length}</span></b>
        <small class="mudo">Achados na prateleira e que o sistema não tem (sem saldo ou lote fora do sistema).</small></div>
        <button type="button" class="btn so-tela" data-adicionar>${icone('plus')} Adicionar produto</button></div>
      ${sobras.length ? `<div class="tabela-rolagem"><table class="mini-tabela compacta ctrl-contagem">${cabecalho}<tbody data-sobras></tbody></table></div>`
        : '<p class="mudo pequeno so-tela">Nenhum. Achou um produto que não está na lista? Clique em <b>Adicionar produto</b>.</p>'}
    </div>
    <div class="cartao tabela-rolagem"><table class="mini-tabela compacta ctrl-contagem">${cabecalho}<tbody data-linhas></tbody></table>
      <div class="ctrl-mais so-tela" data-mais></div></div>`;
  const tbody = $('[data-linhas]', alvo);
  const sistemaHtml = (l) => `${fmtNum(l.sistema, 3)}${arred(l.sistema - l.agora) ? `<small class="mudo so-tela" title="O saldo mudou depois que este lote foi contado">agora ${fmtNum(l.agora, 3)}</small>` : ''}`;
  const difTexto = (l) => (l.dif === null ? '' : l.dif > 0 ? `+${fmtNum(l.dif, 3)}` : fmtNum(l.dif, 3));
  const campo = (l) => (contagem.valores[l.chave] === undefined || l.contado === null ? contagem.valores[l.chave] ?? '' : String(l.contado).replace('.', ','));
  const desenharLinhas = () => {
    const palavras = normalizar(filtro.busca).trim().split(/\s+/).filter(Boolean);
    const passa = { todos: () => true, faltam: (l) => l.contado === null, contados: (l) => l.contado !== null, dif: (l) => !!l.dif, obs: (l) => !!contagem.obs[l.chave] }[filtro.mostrar];
    const todas = linhas.filter((l) => {
      if (l.sobra || !passa(l)) return false;
      if (!palavras.length) return true;
      const t = normalizar(`${l.p.nome} ${l.p.dcb || ''} ${l.p.lab || ''} ${l.lote} ${l.p.id} ${(l.p.codigos || []).join(' ')}`);
      return palavras.every((w) => t.includes(w));
    });
    const vis = todas.slice(0, filtro.limite); // milhares de campos de uma vez travariam a tela
    const falta = todas.length - vis.length;
    $('[data-mais]', alvo).innerHTML = falta > 0 ? `<button type="button" class="btn">${icone('chevron-down')} Mostrar mais (faltam ${fmtNum(falta, 0)})</button>` : '';
    const btnMais = $('[data-mais] button', alvo);
    if (btnMais) btnMais.onclick = () => { filtro.limite += LINHAS_POR_VEZ; desenharLinhas(); };
    tbody.innerHTML = vis.length ? htmlLinhas(vis) : `<tr><td colspan="${nColunas}" class="vazio-cel">Nenhum produto com esses filtros.</td></tr>`;
    ligarLinhas(tbody);
  };
  // Linhas de uma tabela (a principal ou a dos produtos a mais); nome, laboratório e DCB só na primeira linha do produto
  const htmlLinhas = (lista) => {
    let anterior = null;
    return lista.map((l) => {
      const novo = l.p.id !== anterior;
      anterior = l.p.id;
      return `<tr data-chave="${esc(l.chave)}" class="${novo ? 'ctrl-novo-produto' : ''}">
        <td>${novo ? `<b>${esc(l.p.nome)}</b><small>Cód. ${l.p.id}${l.p.lista ? ` · ${esc(l.p.lista)}` : ''}${cfg.semLotes ? (l.p.lab ? ` · ${esc(l.p.lab)}` : '') : ` · saldo ${fmtNum(l.p.saldoAtual, 3)}`}</small>` : ''}${contagem.obs[l.chave] ? `<small class="ctrl-obs">${cfg.semLotes || l.semLote || !l.lote ? '' : `Lote ${esc(l.lote)}: `}${esc(contagem.obs[l.chave])}</small>` : ''}</td>
        ${cfg.semLotes ? '' : `<td>${novo ? esc(l.p.lab || '') : ''}</td><td>${novo ? esc(l.p.dcb || '') : ''}</td>
        <td>${l.semLote || !l.lote ? '<span class="mudo">sem lote</span>' : esc(l.lote)}${l.extra ? ' <span class="selo-texto atencao">fora do sistema</span>' : ''}</td>
        <td>${l.validade ? esc(fmtData(l.validade)) : ''}</td>`}
        <td class="num" data-sistema>${sistemaHtml(l)}</td>
        <td class="num"><input class="ctrl-contado" inputmode="decimal" data-contado value="${esc(campo(l))}"
          placeholder="${l.bipado === null ? '' : esc(fmtNum(l.bipado, 3))}" aria-label="Contado">${l.bipado === null ? '' : `<small class="ctrl-bipado" title="Bipado no celular">${icone('device-mobile')} ${fmtNum(l.bipado, 3)}</small>`}</td>
        <td class="num ${l.dif ? 'ctrl-dif' : ''}" data-dif>${difTexto(l)}</td>
        <td class="so-tela"><div class="ctrl-acoes">${!cfg.semLotes && novo ? `<button type="button" class="btn icone" data-lote="${l.p.id}" title="Lote que não está no sistema" aria-label="Adicionar lote">${icone('plus')}</button>` : ''}
          <button type="button" class="btn icone ${contagem.obs[l.chave] ? 'ctrl-tem-nota' : ''}" data-anotar title="${contagem.obs[l.chave] ? 'Ver ou editar a anotação' : 'Anotar'}" aria-label="Anotação">${icone(contagem.obs[l.chave] ? 'note' : 'pencil-plus')}</button></div></td>
      </tr>`;
    }).join('');
  };
  const ligarLinhas = (tbody) => {
    $$('[data-contado]', tbody).forEach((i) => {
      i.oninput = () => {
        const tr = i.closest('tr');
        const l = linhas.find((x) => x.chave === tr.dataset.chave);
        contagem.valores[l.chave] = i.value.trim();
        contagem.base[l.chave] = celular.valores[l.chave] || 0;
        if (contagem.valores[l.chave] === '') { delete contagem.valores[l.chave]; delete contagem.base[l.chave]; }
        marcarSuja(l.chave);
        calcularLinha(l);
        const cel = $('[data-dif]', tr);
        cel.textContent = difTexto(l);
        cel.classList.toggle('ctrl-dif', !!l.dif);
        $('[data-sistema]', tr).innerHTML = sistemaHtml(l);
        metricas();
      };
    });
    $$('[data-anotar]', tbody).forEach((b) => {
      b.onclick = () => {
        const l = linhas.find((x) => x.chave === b.closest('tr').dataset.chave);
        dialogoAnotacao(l, () => { if (alvo.isConnected && estoque) desenharContagem(corpo, botoes); });
      };
    });
    $$('[data-lote]', tbody).forEach((b2) => {
      b2.onclick = () => {
        const id = Number(b2.dataset.lote);
        const lote = (prompt('Número do lote encontrado na prateleira:') || '').trim().toUpperCase();
        if (!lote || linhas.some((l) => l.p.id === id && l.lote === lote)) return;
        contagem.extras.push({ id, lote });
        marcarSuja(`${id}|+${lote}`);
        desenharContagem(corpo, botoes);
      };
    });
  };
  const metricas = () => {
    const t = totaisContagem(linhas);
    const m = (rot, val, extra = '') => `<div class="metrica ${extra}"><span class="metrica-rotulo">${rot}</span><span class="metrica-valor">${val}</span></div>`;
    $('[data-metricas]', alvo).innerHTML = m('Produtos', fmtNum(estoque.produtos.length, 0)) + (cfg.semLotes ? '' : m('Lotes', fmtNum(t.lotes, 0)))
      + m('Contados', `${fmtNum(t.contados, 0)}/${fmtNum(t.lotes, 0)}`) + m('Com diferença', fmtNum(t.comDiferenca, 0), t.comDiferenca ? 'ctrl-pendente' : '');
  };
  $('[data-voltar]', alvo).onclick = () => abaVoltar(corpo, botoes);
  $('[data-busca]', alvo).oninput = (e) => { filtro.busca = e.target.value; filtro.limite = LINHAS_POR_VEZ; desenharLinhas(); };
  $('[data-mostrar]', alvo).onchange = (e) => { filtro.mostrar = e.target.value; filtro.limite = LINHAS_POR_VEZ; desenharLinhas(); };
  $('[data-obs-geral]', alvo).oninput = (e) => {
    anotar('geral', e.target.value);
    $('[data-obs-papel]', alvo).innerHTML = textoObsPapel();
  };
  const botaoAbrir = $('[data-abrir-celular]', alvo);
  if (botaoAbrir) botaoAbrir.onclick = async () => {
    if (!estoque.zerados) { toast(`A ponte deste computador está desatualizada (precisa da versão ${cfg.versaoPonte}). Feche a janela da ponte e abra de novo.`, 'erro'); return; }
    botaoAbrir.disabled = true;
    const chave = contagem.chave;
    try {
      if (!contagemDoc && !(await salvarAndamento())) throw new Error(`Contagem ${contagemEstado}`);
      const s = await abrirSessao();
      if (contagem.chave !== chave || !alvo.isConnected) return;
      if (celular.sessao) celular.sessao = s; else ouvirCelular(s, () => { if (alvo.isConnected && estoque) desenharContagem(corpo, botoes); });
      desenharContagem(corpo, botoes);
    } catch (e) {
      botaoAbrir.disabled = false;
      toast(mensagemErro(e), 'erro');
    }
  };
  $('[data-zerar]', alvo).onclick = () => {
    const faltam = linhas.filter((l) => l.contado === null);
    if (!faltam.length) { toast('Tudo já foi contado'); return; }
    if (!confirm(`${fmtNum(faltam.length, 0)} ${cfg.unidade} que ninguém contou vão ficar com zero. Continuar?`)) return;
    for (const l of faltam) { contagem.valores[l.chave] = '0'; contagem.base[l.chave] = 0; marcarSuja(l.chave); }
    desenharContagem(corpo, botoes);
  };
  const botaoParar = $('[data-parar]', alvo);
  if (botaoParar) botaoParar.onclick = async () => {
    if (!confirm('Parar a contagem nos celulares? Antes, confira se eles mostram "enviado". O que foi bipado continua aqui e dá para voltar a contar depois.')) return;
    try { await pararSessao(); } catch (e) { toast(mensagemErro(e), 'erro'); }
    desenharContagem(corpo, botoes);
  };
  $('[data-limpar]', alvo).onclick = async () => {
    if (!confirm('Apagar todos os números desta contagem, inclusive os bipados no celular? Não dá para desfazer. (As anotações ficam.)')) return;
    try { await pararSessao({ chave: `apagada_${contagem.chave}` }); } catch (e) { toast(mensagemErro(e), 'erro'); return; }
    ouvirCelular(null);
    const chaves = [...new Set([...contagem.sujas, ...Object.keys(contagem.valores), ...Object.keys(contagem.sistema)])];
    contagem = { ...contagem, valores: {}, base: {}, extras: [], sistema: {}, sujas: chaves };
    guardarContagem();
    if (contagemDoc) await salvarAndamento();
    desenharContagem(corpo, botoes);
  };
  // No papel saem todas as linhas do filtro, não só as que estão na tela
  const imprimirTudo = () => {
    const antes = filtro.limite;
    filtro.limite = Infinity;
    desenharLinhas();
    window.addEventListener('afterprint', () => { filtro.limite = antes; if (alvo.isConnected) desenharLinhas(); }, { once: true });
    window.print();
  };
  $('[data-imprimir]', botoes).onclick = () => { document.body.classList.remove('ctrl-folha'); imprimirTudo(); };
  $('[data-folha]', botoes).onclick = () => {
    document.body.classList.add('ctrl-folha');
    window.addEventListener('afterprint', () => document.body.classList.remove('ctrl-folha'), { once: true });
    imprimirTudo();
  };
  $('[data-finalizar]', botoes).onclick = () => finalizarContagem(corpo, botoes);
  $('[data-adicionar]', alvo).onclick = () => dialogoAdicionar(linhas, () => { if (alvo.isConnected && estoque) desenharContagem(corpo, botoes); });
  const tbSobras = $('[data-sobras]', alvo);
  if (tbSobras) { tbSobras.innerHTML = htmlLinhas(sobras); ligarLinhas(tbSobras); }
  desenharLinhas();
  metricas();
  mostrarEstadoContagem();
  if (foco) {
    const i = $$('tr[data-chave]', alvo).find((tr) => tr.dataset.chave === foco)?.querySelector('[data-contado]');
    if (i) { i.focus(); if (digitando !== null && contagem.sujas.includes(foco)) i.value = digitando; i.setSelectionRange(i.value.length, i.value.length); }
  }
  if (focoBusca !== null) { const b = $('[data-busca]', alvo); b.focus(); b.setSelectionRange(focoBusca, focoBusca); }
  if (focoGeral) { const g = $('[data-obs-geral]', alvo); g.focus(); g.setSelectionRange(...focoGeral); }
}

// ---------- anotações ----------
// chave = a da linha (produto ou lote) ou 'geral'
function anotar(chave, texto) {
  if (texto.trim()) contagem.obs[chave] = texto; else delete contagem.obs[chave];
  marcarSuja(SUJA_OBS + chave);
}
function textoObsPapel() { return contagem.obs.geral ? `<b>Anotação:</b> ${esc(contagem.obs.geral)}` : ''; }

function dialogoAnotacao(l, aoSalvar) {
  const daContagem = contagem.chave;
  const tinha = contagem.obs[l.chave] || '';
  const form = html(`<form class="form">
    <p class="mudo pequeno">${esc(l.p.nome)}${cfg.semLotes ? '' : l.semLote || !l.lote ? ' · sem lote' : ` · lote ${esc(l.lote)}`}</p>
    <div class="campo"><label class="rotulo" for="obs-linha">Anotação</label>
      <textarea id="obs-linha" name="obs" rows="4" maxlength="500" placeholder="Ex.: caixa amassada, vence este mês, achado em outra prateleira">${esc(tinha)}</textarea></div>
    <div class="acoes">${tinha ? `<button type="button" class="btn" data-apagar>${icone('trash')} Apagar</button>` : ''}<button class="btn pri">${icone('device-floppy')} Salvar</button></div>
  </form>`);
  const { fechar } = abrirDialogo('Anotação', form);
  const salvar = (texto) => {
    fechar();
    if (contagem.chave !== daContagem) return;
    anotar(l.chave, texto);
    aoSalvar();
  };
  form.onsubmit = (e) => { e.preventDefault(); salvar(form.elements.obs.value.trim()); };
  if (tinha) $('[data-apagar]', form).onclick = () => salvar('');
  form.elements.obs.focus();
}

// Produto achado na prateleira que não está na lista (ou está, mas num lote que o sistema não tem): escolhe o produto
// no cadastro (com e sem saldo), informa o lote e a quantidade. Entra em extras e aparece no cartão "Produtos a mais".
function dialogoAdicionar(linhas, aoSalvar) {
  const daContagem = contagem.chave;
  const porId = new Map([...(estoque.zerados || []), ...estoque.produtos].map((p) => [p.id, p]));
  const todos = [...porId.values()];
  let escolhido = null;
  const form = html(`<form class="form ctrl-adicionar">
    <div class="campo"><label class="rotulo" for="add-busca">Produto</label>
      <input id="add-busca" type="search" data-busca autocomplete="off" placeholder="Nome, DCB, laboratório, código ou código de barras"></div>
    <div class="lista ctrl-adicionar-lista" data-achados></div>
    <p class="pequeno" data-escolhido hidden></p>
    ${cfg.semLotes ? '' : '<div class="campo"><label class="rotulo" for="add-lote">Lote</label><input id="add-lote" name="lote" autocomplete="off" placeholder="Deixe vazio se não tiver lote"></div>'}
    <div class="campo"><label class="rotulo" for="add-qtd">Quantidade achada</label><input id="add-qtd" name="qtd" inputmode="decimal" required></div>
    <div class="acoes"><button class="btn pri">${icone('plus')} Adicionar</button></div>
  </form>`);
  const { fechar } = abrirDialogo('Adicionar produto a mais', form);
  const busca = $('[data-busca]', form);
  const achados = $('[data-achados]', form);
  const mostrar = () => {
    const palavras = normalizar(busca.value).trim().split(/\s+/).filter(Boolean);
    if (!palavras.length) { achados.innerHTML = ''; return; }
    const lista = todos.filter((p) => {
      const t = normalizar(`${p.nome} ${p.dcb || ''} ${p.lab || ''} ${p.id} ${(p.codigos || []).join(' ')}`);
      return palavras.every((w) => t.includes(w));
    }).slice(0, 30);
    achados.innerHTML = lista.length ? lista.map((p) => `<button type="button" class="linha" data-id="${p.id}"><span class="linha-texto"><b>${esc(p.nome)}</b>
      <small>Cód. ${p.id}${p.lista ? ` · ${esc(p.lista)}` : ''}${p.lab ? ` · ${esc(p.lab)}` : ''}${p.dcb ? ` · ${esc(p.dcb)}` : ''} · saldo ${fmtNum(p.saldoAtual || 0, 3)}</small></span></button>`).join('')
      : '<p class="mudo pequeno">Nenhum produto encontrado.</p>';
  };
  busca.oninput = mostrar;
  achados.onclick = (e) => {
    const b = e.target.closest('[data-id]');
    if (!b) return;
    escolhido = porId.get(Number(b.dataset.id));
    achados.innerHTML = '';
    busca.value = escolhido.nome;
    const el = $('[data-escolhido]', form);
    el.hidden = false;
    el.innerHTML = `${icone('check')} <b>${esc(escolhido.nome)}</b>${escolhido.lab ? ` · ${esc(escolhido.lab)}` : ''}${escolhido.dcb ? ` · ${esc(escolhido.dcb)}` : ''}`;
    (form.elements.lote || form.elements.qtd).focus();
  };
  form.onsubmit = (e) => {
    e.preventDefault();
    if (!escolhido) { toast('Escolha o produto na lista', 'erro'); busca.focus(); return; }
    const qtd = form.elements.qtd.value.trim();
    if (!/^\d+([.,]\d+)?$/.test(qtd)) { toast('Quantidade inválida', 'erro'); return; }
    const lote = String(form.elements.lote?.value || '').trim().toUpperCase();
    const existente = linhas.find((l) => l.p.id === escolhido.id && lote && l.lote === lote && !l.semLote);
    if (existente && !existente.sobra) { toast(`O lote ${lote} já está na lista: conte na tabela`, 'erro'); return; }
    fechar();
    if (contagem.chave !== daContagem) return;
    const chave = existente ? existente.chave : `${escolhido.id}|+${lote}`;
    if (!existente && !contagem.extras.some((x) => x.id === escolhido.id && x.lote === lote)) contagem.extras.push({ id: escolhido.id, lote });
    marcarSuja(`${escolhido.id}|+${lote}`);
    contagem.valores[chave] = qtd;
    contagem.base[chave] = celular.valores[chave] || 0;
    marcarSuja(chave);
    aoSalvar();
  };
  busca.focus();
}

async function finalizarContagem(corpo, botoes) {
  const linhas = linhasContagem();
  const t = totaisContagem(linhas);
  if (!t.contados) { toast('Conte pelo menos um produto antes de finalizar', 'erro'); return; }
  const aberta = celular.sessao?.status === 'aberta';
  if (!confirm([t.lotes > t.contados ? `${fmtNum(t.lotes - t.contados, 0)} ${cfg.unidade} ainda sem contagem.` : 'Tudo foi contado.',
    aberta ? 'Os celulares param de contar: confira antes se eles mostram "enviado".' : '', 'Finalizar a contagem?'].filter(Boolean).join('\n'))) return;
  const itens = linhas.map((l) => ({
    id: l.p.id, produto: l.p.nome, lista: l.p.lista || '', lote: l.semLote ? '' : l.lote, semLote: !!l.semLote, foraDoSistema: !!l.extra,
    sistema: l.sistema, contado: l.contado, dif: l.dif, ...(contagem.obs[l.chave] ? { obs: contagem.obs[l.chave] } : {}),
  }));
  finalizando = true;
  clearTimeout(timerSalvar);
  timerSalvar = null;
  pararContagens?.(); // senão a própria finalização avisa "finalizada em outro computador"
  pararContagens = null;
  // Na contagem geral o retrato vai à parte (só o que foi contado ou anotado), para o documento principal continuar leve
  let ok = true;
  if (cfg.compacta) {
    const contados = itens.filter((x) => x.contado !== null || x.obs).map((x) => [x.id, x.produto, x.sistema, x.contado, ...(x.obs ? [x.obs] : [])]);
    try { await db.definir(`${COL_CONT}/${contagem.chave}/partes`, 'itens', { itens: JSON.stringify(contados) }); } catch (e) { ok = false; falhou(e); }
  }
  ok &&= await salvarAndamento({ status: 'finalizada', finalizadaEm: agoraLocal(), ...(cfg.compacta ? {} : { itens }) });
  if (!ok) { finalizando = false; toast(`Contagem ${contagemEstado}`, 'erro'); return; }
  try { await pararSessao(); } catch (e) { toast(mensagemErro(e), 'erro'); }
  contagem = { ...VAZIA, valores: {}, base: {}, extras: [], sistema: {}, obs: {}, sujas: [] };
  guardarContagem();
  finalizando = false;
  toast('Contagem finalizada', 'ok');
  abaVoltar(corpo, botoes);
}

async function dialogoHistorico(abrir) {
  const corpo = html('<div class="ctrl-historico"><div class="vazio">Carregando…</div></div>');
  const { fechar } = abrirDialogo('Contagens finalizadas', corpo);
  try {
    const lista = (await db.listar(COL_CONT, { ordem: 'data', limite: 30 })).filter((c) => situacaoContagem(c) === 'finalizada');
    if (!lista.length) { corpo.innerHTML = '<div class="vazio">Nenhuma contagem finalizada ainda.</div>'; return; }
    corpo.innerHTML = `<table class="mini-tabela compacta"><tbody>${lista.map((c) => `<tr data-id="${esc(c.id)}">
      <td><b>${esc(fmtData(c.data))}</b><small>${esc(tituloContagem(c))} · ${esc(c.atualizadoPorNome || '')}</small></td>
      <td class="num">${fmtNum(Number(c.contados) || 0, 0)}/${fmtNum(Number(c.lotes) || 0, 0)} ${cfg.unidade}<small class="${c.comDiferenca ? 'ctrl-dif' : ''}">${fmtNum(Number(c.comDiferenca) || 0, 0)} com diferença</small></td></tr>`).join('')}</tbody></table>`;
    $$('tr[data-id]', corpo).forEach((tr) => {
      tr.onclick = async () => {
        const c = lista.find((x) => x.id === tr.dataset.id);
        let itens = c.itens || [];
        if (cfg.compacta) {
          try {
            const r = await db.obter(`${COL_CONT}/${c.id}/partes`, 'itens');
            itens = JSON.parse(r?.itens || '[]').map(([id, produto, sistema, contado, obs]) => ({ id, produto, sistema, contado, obs, dif: contado === null ? null : arred(contado - sistema) }));
          } catch (e) { toast(mensagemErro(e), 'erro'); return; }
        }
        const difs = itens.filter((i) => i.dif);
        const anotados = itens.filter((i) => i.obs);
        const geral = desempacotar(c).obs?.geral;
        const nomeLote = (i) => (i.semLote || !i.lote ? 'sem lote' : esc(i.lote));
        corpo.innerHTML = `<p class="mudo pequeno">Começou em ${esc(fmtData(c.data))} · ${esc(tituloContagem(c))} · finalizada por ${esc(c.atualizadoPorNome || '')} em ${esc(fmtDataHora(c.finalizadaEm || c.atualizadoLocal || ''))}</p>
          <p><b>${fmtNum(difs.length, 0)}</b> ${cfg.unidade} com diferença, de ${fmtNum(Number(c.contados) || 0, 0)} contados.</p>
          ${geral ? `<p class="ctrl-obs-papel"><b>Anotação geral:</b> ${esc(geral)}</p>` : ''}
          <p><button type="button" class="btn" data-reabrir>${icone('pencil')} Reabrir para editar</button></p>
          ${difs.length ? `<table class="mini-tabela compacta"><thead><tr><th>Produto</th>${cfg.semLotes ? '' : '<th>Lote</th>'}<th class="num">Sistema</th><th class="num">Contado</th><th class="num">Dif.</th></tr></thead>
          <tbody>${difs.map((i) => `<tr><td>${esc(i.produto)}</td>${cfg.semLotes ? '' : `<td>${nomeLote(i)}</td>`}<td class="num">${fmtNum(i.sistema, 3)}</td>
            <td class="num">${fmtNum(i.contado, 3)}</td><td class="num ctrl-dif">${i.dif > 0 ? '+' : ''}${fmtNum(i.dif, 3)}</td></tr>`).join('')}</tbody></table>` : ''}
          ${anotados.length ? `<h3>Anotações</h3><table class="mini-tabela compacta"><tbody>${anotados.map((i) => `<tr><td>${esc(i.produto)}${cfg.semLotes ? '' : ` · ${nomeLote(i)}`}<small class="ctrl-obs">${esc(i.obs)}</small></td></tr>`).join('')}</tbody></table>` : ''}`;
        $('[data-reabrir]', corpo).onclick = () => {
          if (!confirm('Reabrir esta contagem? Ela volta para "em andamento" até alguém finalizar de novo.')) return;
          fechar();
          abrir(c);
        };
      };
    });
  } catch (e) {
    corpo.innerHTML = `<div class="alerta atencao">${icone('alert-triangle')}<span>${esc(mensagemErro(e))}</span></div>`;
  }
}

return { aba: abaContagem, parar: pararCelular };
}
