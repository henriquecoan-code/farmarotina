// Controlados: conferência dos produtos controlados, como o relatório "Conferência de Produtos Controlados"
// (Rel_0187) do Trier, com a marcação de conferido e anotação em cada movimento, e a contagem do estoque por lote.
// Os números vêm do Trier pela ponte (rotas /controlados e /controlados/estoque); nada carrega antes de "Gerar".
// O que o FarmaRotina guarda:
//   controlados_conferencia/{chave do movimento}  { conferido, tipo, obs, produtoId, produto, data, cliente… }  (chave = s<operação>/e<operação>)
<<<<<<< Updated upstream
//   controlados_contagens/{AAAA-MM-DD_classe_lista} { data, classe, lista, itens: [...], totais }
=======
//   controlados_contagens/{AAAA-MM-DD_classe_lista} contagem em andamento ou finalizada (formato em "Contagem do estoque")
//   contagem_sessoes/…  contagem aberta para os celulares bipar (formato em contar.js, que é a tela do celular)
>>>>>>> Stashed changes
// Endereços: controlados.html (painel) · #aba=movimento · #aba=anotacoes · #aba=contagem
import { db } from '../../js/db.js';
import { NOME_FARMACIA } from '../../js/config.js';
import { $, $$, agoraLocal, esc, html, icone, fmtData, fmtDataHora, fmtNum, hoje, toast, mensagemErro, normalizar, abrirDialogo } from '../../js/util.js';
import { iniciar, api as apiPonte, telaErro } from './comum.js';

const api = (caminho) => apiPonte(caminho, 'controlados');
const COL_CONF = 'controlados_conferencia';
const COL_CONT = 'controlados_contagens';
const GUARDADO = 'farmarotina-controlados';
const GUARDADO_CONTAGEM = 'farmarotina-controlados-contagem';

const CLASSES = [
  { id: 0, nome: 'Todas' }, { id: 1, nome: 'Antimicrobianos' }, { id: 2, nome: 'Controle especial' }, { id: 3, nome: 'Agonista GLP-1' },
];
const LISTAS = ['A1', 'A2', 'A3', 'B1', 'B2', 'C1', 'C2', 'C3', 'C4', 'C5', 'T', 'G'];
const nomeClasse = (c) => CLASSES.find((x) => x.id === Number(c))?.nome || '';
// Tipo da anotação. Receita de antibiótico vendido junto com um controlado (C1 etc.) fica sempre com a do controlado.
const TIPOS = [
  { id: 'sem_receita', nome: 'Sem receita' },
  { id: 'junto_c1', nome: 'Receita junto com o controlado (C1)' },
  { id: 'outra_pasta', nome: 'Receita em outra pasta' },
  { id: 'estoque', nome: 'Estoque' },
  { id: 'receita_incompleta', nome: 'Receita incompleta' },
  { id: 'outro', nome: 'Outro' },
];
const nomeTipo = (t) => TIPOS.find((x) => x.id === t)?.nome || '';
const COLUNAS = [
  { id: 'entrada', nome: 'Entr.' }, { id: 'saida', nome: 'Saídas' }, { id: 'perda', nome: 'Perdas' }, { id: 'transf', nome: 'Transf.' },
];

// ---------- filtros guardados no navegador ----------
const PADRAO = {
  de: hoje(), ate: hoje(), selecao: 'todos', classe: 2, lista: '', situacao: 'todos', ordem: 'nome', lotes: true,
  busca: '', soPendentes: false, soMovimento: true, contClasse: 2, contLista: '',
  notasDe: '', notasAte: '', notasTipo: '', notasBusca: '', notasSoAbertas: false, painelDias: 60,
};
let f = { ...PADRAO };
try { f = { ...PADRAO, ...JSON.parse(localStorage.getItem(GUARDADO) || '{}') }; } catch { /* usa o padrão */ }
const guardar = () => { try { localStorage.setItem(GUARDADO, JSON.stringify(f)); } catch { /* ignora */ } };

// ---------- estado ----------
let resultado = null;    // resposta da ponte do último "Gerar" do movimento
let conferencias = new Map();
let avisoConf = '';

const dataHora = (s) => (s ? `${fmtData(s.slice(0, 10))} ${s.slice(11, 16)}` : '');


function pagina(main) {
  const pedida = new URLSearchParams(location.hash.slice(1)).get('aba');
  const aba = ['movimento', 'contagem', 'anotacoes'].includes(pedida) ? pedida : 'painel';
  main.innerHTML = '';
  main.append(html(`<div class="pagina ctrl">
    <div class="pagina-topo">
      <h1>${icone('clipboard-check')} Controlados</h1>
      <div class="botoes ctrl-botoes"></div>
    </div>
    <div class="seg abas ctrl-abas" role="tablist">
      <label><input type="radio" name="ctrl-aba" value="painel" ${aba === 'painel' ? 'checked' : ''}><span>${icone('layout-dashboard')} Painel</span></label>
      <label><input type="radio" name="ctrl-aba" value="movimento" ${aba === 'movimento' ? 'checked' : ''}><span>${icone('arrows-exchange')} Movimento e conferência</span></label>
      <label><input type="radio" name="ctrl-aba" value="anotacoes" ${aba === 'anotacoes' ? 'checked' : ''}><span>${icone('notes')} Anotações</span></label>
      <label><input type="radio" name="ctrl-aba" value="contagem" ${aba === 'contagem' ? 'checked' : ''}><span>${icone('list-numbers')} Contagem do estoque</span></label>
    </div>
    <div class="ctrl-corpo"></div>
  </div>`));
  $$('input[name="ctrl-aba"]', main).forEach((r) => {
    r.onchange = () => { location.hash = r.value === 'painel' ? '' : `aba=${r.value}`; };
  });
  if (aba === 'contagem') abaContagem($('.ctrl-corpo', main), $('.ctrl-botoes', main));
  else if (aba === 'anotacoes') abaAnotacoes($('.ctrl-corpo', main), $('.ctrl-botoes', main));
  else if (aba === 'movimento') abaMovimento($('.ctrl-corpo', main), $('.ctrl-botoes', main));
  else abaPainel($('.ctrl-corpo', main), $('.ctrl-botoes', main));
}

const opcoesClasse = (atual) => CLASSES.map((c) => `<option value="${c.id}" ${Number(atual) === c.id ? 'selected' : ''}>${esc(c.nome)}</option>`).join('');
// Listas: pode marcar mais de uma (guardadas como "C1,B1"); nenhuma marcada = todas
const listasDe = (v) => String(v || '').split(',').filter(Boolean);
const campoListas = (atual) => `<div class="campo ctrl-listas"><span class="rotulo">Listas <small class="mudo">(nenhuma marcada = todas)</small></span>
  <div class="chips">${LISTAS.map((l) => `<label class="chip"><input type="checkbox" name="lista" value="${l}" ${listasDe(atual).includes(l) ? 'checked' : ''}><span>${l}</span></label>`).join('')}
  <button type="button" class="btn link" data-limpar-listas>Todas</button></div></div>`;
const ligarListas = (form) => { $('[data-limpar-listas]', form).onclick = () => $$('input[name="lista"]', form).forEach((c) => { c.checked = false; }); };
const textoListas = (v) => (listasDe(v).length ? ` · lista${listasDe(v).length > 1 ? 's' : ''} ${listasDe(v).join(', ')}` : '');

// ================= Movimento e conferência =================
function abaMovimento(corpo, botoes) {
  corpo.innerHTML = `
    <form class="cartao ctrl-filtros" data-filtros>
      <div class="campo"><label class="rotulo">Data inicial</label><input type="date" name="de" value="${esc(f.de)}" max="${hoje()}" required></div>
      <div class="campo"><label class="rotulo">Data final</label><input type="date" name="ate" value="${esc(f.ate)}" max="${hoje()}" required></div>
      <div class="campo"><label class="rotulo">Seleção</label><select name="selecao">
        ${[['todos', 'Todos'], ['entradas', 'Entradas'], ['saidas', 'Saídas']].map(([v, n]) => `<option value="${v}" ${f.selecao === v ? 'selected' : ''}>${n}</option>`).join('')}</select></div>
      <div class="campo"><label class="rotulo">Classe terapêutica</label><select name="classe">${opcoesClasse(f.classe)}</select></div>
      <div class="campo"><label class="rotulo">Produtos</label><select name="situacao">
        ${[['todos', 'Todos'], ['ativos', 'Ativos'], ['inativos', 'Inativos']].map(([v, n]) => `<option value="${v}" ${f.situacao === v ? 'selected' : ''}>${n}</option>`).join('')}</select></div>
      <div class="campo"><label class="rotulo">Ordenação</label><select name="ordem">
        <option value="nome" ${f.ordem === 'nome' ? 'selected' : ''}>Descrição</option><option value="codigo" ${f.ordem === 'codigo' ? 'selected' : ''}>Código</option></select></div>
      <label class="check ctrl-check"><input type="checkbox" name="lotes" ${f.lotes ? 'checked' : ''}><span>Mostrar lotes</span></label>
      ${campoListas(f.lista)}
      <div class="ctrl-gerar"><button class="btn pri">${icone('player-play')} Gerar</button></div>
    </form>
    <div data-resultado>${resultado ? '' : `<div class="vazio cartao">Escolha os filtros e clique em <b>Gerar</b>.</div>`}</div>`;
  const form = $('[data-filtros]', corpo);
  ligarListas(form);
  form.onsubmit = async (e) => {
    e.preventDefault();
    const d = new FormData(form);
    Object.assign(f, {
      de: d.get('de'), ate: d.get('ate'), selecao: d.get('selecao'), classe: Number(d.get('classe')), lista: d.getAll('lista').join(','),
      situacao: d.get('situacao'), ordem: d.get('ordem'), lotes: d.get('lotes') === 'on',
    });
    if (f.ate < f.de) { toast('A data final é antes da inicial', 'erro'); return; }
    guardar();
    await gerarMovimento(corpo, botoes);
  };
  // Mudar só a exibição (lotes/ordem/seleção) redesenha sem ler o sistema de novo
  for (const nome of ['lotes', 'ordem', 'selecao']) {
    form.elements[nome].onchange = () => {
      f.lotes = form.elements.lotes.checked; f.ordem = form.elements.ordem.value; f.selecao = form.elements.selecao.value;
      guardar();
      if (resultado) desenharMovimento(corpo, botoes);
    };
  }
  if (gerarAoAbrir) { gerarAoAbrir = false; gerarMovimento(corpo, botoes); return; }
  if (resultado) desenharMovimento(corpo, botoes);
}

async function gerarMovimento(corpo, botoes) {
  const alvo = $('[data-resultado]', corpo);
  alvo.innerHTML = `<div class="vazio">${icone('loader-2 girar')} Lendo o sistema…</div>`;
  botoes.innerHTML = '';
  try {
    const q = new URLSearchParams({ de: f.de, ate: f.ate, classe: f.classe, lista: f.lista, situacao: f.situacao });
    const [r] = await Promise.all([api(`/controlados?${q}`), carregarConferencias(f.de, f.ate)]);
    resultado = { ...r, filtros: { ...f } };
    desenharMovimento(corpo, botoes);
  } catch (e) {
    resultado = null;
    alvo.innerHTML = telaErro(e);
  }
}

async function carregarConferencias(de, ate) {
  try {
    const lista = await db.listar(COL_CONF, { ordem: 'data', de, ate: `${ate}T99`, desc: false, limite: 10000 });
    conferencias = new Map(lista.map((c) => [c.id, c]));
    avisoConf = '';
  } catch (e) {
    console.error(e);
    conferencias = new Map();
    avisoConf = `Não consegui ler as conferências salvas (${mensagemErro(e)}). Confira se as regras do Firestore foram publicadas.`;
  }
}

// Produtos do resultado com os movimentos, totais e conferência, já filtrados para a tela
function montarProdutos() {
  const porProduto = new Map();
  for (const m of resultado.movimentos) {
    if (!porProduto.has(m.id)) porProduto.set(m.id, []);
    porProduto.get(m.id).push(m);
  }
  const busca = normalizar(f.busca).trim();
  const lista = [];
  for (const p of resultado.produtos) {
    const todos = porProduto.get(p.id) || [];
    const tot = { entrada: 0, saida: 0, perda: 0, transf: 0 };
    for (const m of todos) tot[m.coluna] += m.qtd;
    const movs = todos.filter((m) => f.selecao === 'todos' || (f.selecao === 'entradas') === (m.coluna === 'entrada'));
    const conferidos = movs.filter((m) => conferencias.get(m.chave)?.conferido).length;
    const comNota = movs.filter((m) => temNota(conferencias.get(m.chave))).length;
    const item = { ...p, movs, tot, conferidos, comNota, pendentes: movs.length - conferidos };
    if (f.soMovimento && !movs.length) continue;
    if (f.soPendentes && !item.pendentes) continue;
    if (busca && !normalizar(`${p.nome} ${p.dcb || ''} ${p.id} ${p.lab || ''}`).includes(busca)) continue;
    lista.push(item);
  }
  lista.sort(f.ordem === 'codigo' ? (a, b) => a.id - b.id : (a, b) => a.nome.localeCompare(b.nome, 'pt-BR'));
  return lista;
}

function desenharMovimento(corpo, botoes) {
  const alvo = $('[data-resultado]', corpo);
  const r = resultado;
  alvo.innerHTML = `
    ${avisoConf ? `<div class="alerta atencao">${icone('alert-triangle')}<span>${esc(avisoConf)}</span></div>` : ''}
    <div class="metricas ctrl-metricas" data-metricas></div>
    <div class="cartao ctrl-filtros-tela">
      <input type="search" data-busca placeholder="Filtrar por produto, DCB, código ou laboratório" value="${esc(f.busca)}">
      <label class="check"><input type="checkbox" data-so-mov ${f.soMovimento ? 'checked' : ''}><span>Só produtos com movimento</span></label>
      <label class="check"><input type="checkbox" data-so-pend ${f.soPendentes ? 'checked' : ''}><span>Só com movimentos a conferir</span></label>
    </div>
    <div class="area-impressao-cab so-impressao">
      <b>${esc(NOME_FARMACIA)} · Conferência de produtos controlados</b>
      <span>${esc(fmtData(r.de))} a ${esc(fmtData(r.ate))} · ${esc(nomeClasse(r.filtros.classe))}${esc(textoListas(r.filtros.lista))}</span>
    </div>
    <div data-cartoes class="ctrl-cartoes"></div>`;
  botoes.innerHTML = `
    <button type="button" class="btn" data-csv title="Planilha (CSV)">${icone('file-spreadsheet')}<span class="some-celular"> CSV</span></button>
    <button type="button" class="btn" data-imprimir title="Imprimir">${icone('printer')}<span class="some-celular"> Imprimir</span></button>`;
  $('[data-imprimir]', botoes).onclick = () => window.print();
  $('[data-csv]', botoes).onclick = () => exportarCSV();
  $('[data-busca]', alvo).oninput = (e) => { f.busca = e.target.value; guardar(); desenharCartoes(alvo); };
  $('[data-so-mov]', alvo).onchange = (e) => { f.soMovimento = e.target.checked; guardar(); desenharCartoes(alvo); };
  $('[data-so-pend]', alvo).onchange = (e) => { f.soPendentes = e.target.checked; guardar(); desenharCartoes(alvo); };
  desenharCartoes(alvo);
}

function desenharMetricas(alvo, produtos) {
  const movs = produtos.reduce((s, p) => s + p.movs.length, 0);
  const conf = produtos.reduce((s, p) => s + p.conferidos, 0);
  const notas = produtos.reduce((s, p) => s + p.comNota, 0);
  const m = (rot, val, extra = '') => `<div class="metrica ${extra}"><span class="metrica-rotulo">${rot}</span><span class="metrica-valor">${val}</span></div>`;
  $('[data-metricas]', alvo).innerHTML = m('Produtos', fmtNum(produtos.length, 0)) + m('Movimentos', fmtNum(movs, 0))
    + m('Conferidos', fmtNum(conf, 0)) + m('A conferir', fmtNum(movs - conf, 0), movs - conf ? 'ctrl-pendente' : '')
    + m('Com anotação', fmtNum(notas, 0));
}

function desenharCartoes(alvo) {
  const produtos = montarProdutos();
  desenharMetricas(alvo, produtos);
  const cartoes = $('[data-cartoes]', alvo);
  if (!produtos.length) {
    cartoes.innerHTML = `<div class="vazio cartao">Nenhum produto ${f.soPendentes ? 'com movimento a conferir' : 'com movimento'} nesse período e filtros.</div>`;
    return;
  }
  // Muitos produtos: desenha em partes para a tela não travar
  cartoes.innerHTML = '';
  let i = 0;
  const parte = () => {
    const frag = document.createDocumentFragment();
    for (const p of produtos.slice(i, i + 60)) frag.append(cartaoProduto(p));
    cartoes.append(frag);
    i += 60;
    if (i < produtos.length) requestAnimationFrame(parte);
  };
  parte();
}

function cartaoProduto(p) {
  const el = html(`<section class="cartao ctrl-produto" data-id="${p.id}">
    <div class="ctrl-produto-topo">
      <div class="ctrl-produto-nome">
        <h3>${esc(p.nome)}${p.ativo ? '' : ' <span class="selo-texto atencao">inativo</span>'}</h3>
        <small class="mudo">Cód. ${p.id}${p.dcb ? ` · DCB ${esc(p.codDcb || '')} ${esc(p.dcb)}` : ''}${p.lista ? ` · Lista ${esc(p.lista)}` : ''}${p.lab ? ` · ${esc(p.lab)}` : ''}</small>
      </div>
      <div class="ctrl-produto-acoes">
        <span class="selo-texto ${p.movs.length && !p.pendentes ? 'ok' : p.movs.length ? 'atencao' : 'info'}" data-selo>${p.conferidos}/${p.movs.length} conferidos</span>
        ${p.pendentes ? `<button type="button" class="btn" data-conferir-todos title="Marcar todos os movimentos deste produto como conferidos">${icone('checks')}<span class="some-celular"> Conferir todos</span></button>` : ''}
      </div>
    </div>
    <div class="ctrl-saldos">
      <span>Saldo anterior <b>${fmtNum(p.saldoAnterior, 3)}</b></span>
      <span>Entradas <b>${fmtNum(p.tot.entrada, 3)}</b></span>
      <span>Saídas <b>${fmtNum(p.tot.saida, 3)}</b></span>
      ${p.tot.perda ? `<span>Perdas <b>${fmtNum(p.tot.perda, 3)}</b></span>` : ''}
      ${p.tot.transf ? `<span>Transf. <b>${fmtNum(p.tot.transf, 3)}</b></span>` : ''}
      <span>Saldo final <b>${fmtNum(p.saldoFinal, 3)}</b></span>
    </div>
    ${p.movs.length ? `<div class="tabela-rolagem"><table class="mini-tabela compacta ctrl-tabela"><thead><tr>
      <th class="ctrl-ok" title="Conferido">${icone('check')}</th><th>Data</th><th>Histórico</th><th>Documento</th><th>Cliente</th><th>Receita</th><th>Prescritor</th>
      ${f.lotes ? '<th>Lote</th>' : ''}${COLUNAS.map((c) => `<th class="num">${c.nome}</th>`).join('')}<th class="num">Estoque</th><th class="so-tela"></th>
    </tr></thead><tbody>${p.movs.map((m) => linhaMovimento(m)).join('')}</tbody></table></div>` : ''}
  </section>`);
  $$('[data-ok]', el).forEach((c) => { c.onchange = () => salvarConferencia(c.closest('tr').dataset.chave, p, { conferido: c.checked }, el); });
  $$('[data-nota]', el).forEach((b) => {
    b.onclick = () => dialogoNota(infoMovimento(p, p.movs.find((m) => m.chave === b.closest('tr').dataset.chave)), () => atualizarCartao(p, el));
  });
  const todos = $('[data-conferir-todos]', el);
  if (todos) todos.onclick = () => conferirTodos(p, el);
  return el;
}

const temNota = (c) => !!(c?.obs || c?.tipo);
const nomeCliente = (m) => m.cliente || m.paciente || '';

function linhaMovimento(m) {
  const c = conferencias.get(m.chave) || {};
  const doc = m.documento ? `${m.tipoDoc || ''} ${m.documento}` : '';
  return `<tr data-chave="${esc(m.chave)}" class="${c.conferido ? 'ctrl-conferido' : ''}">
    <td class="ctrl-ok"><input type="checkbox" data-ok ${c.conferido ? 'checked' : ''} aria-label="Conferido"></td>
    <td class="ctrl-data">${esc(dataHora(m.data))}</td>
    <td>${esc(m.historico)}${m.fornecedor ? `<small>${esc(m.fornecedor)}</small>` : ''}
      ${m.controladoNaNota ? `<small class="ctrl-junto">${icone('link')} Receita junto com ${esc(m.controladoNaNota)}</small>` : ''}
      ${temNota(c) ? `<small class="ctrl-obs">${icone('note')} ${c.tipo ? `<b>${esc(nomeTipo(c.tipo))}</b>${c.obs ? ' · ' : ''}` : ''}${esc(c.obs || '')}</small>` : ''}</td>
    <td>${esc(doc)}</td>
    <td>${esc(nomeCliente(m))}${m.cliente && m.paciente ? `<small>Paciente: ${esc(m.paciente)}</small>` : ''}</td>
    <td>${esc(m.receita || '')}${m.dataReceita ? `<small>${esc(fmtData(m.dataReceita))}</small>` : ''}</td>
    <td>${esc(m.crm || '')}${m.medico ? `<small>${esc(m.medico)}</small>` : ''}</td>
    ${f.lotes ? `<td>${esc(m.lote || '')}</td>` : ''}
    ${COLUNAS.map((col) => `<td class="num">${m.coluna === col.id ? fmtNum(m.qtd, 3) : ''}</td>`).join('')}
    <td class="num">${fmtNum(m.estoque, 3)}</td>
    <td class="so-tela"><button type="button" class="btn icone ${temNota(c) ? 'ctrl-tem-nota' : ''}" data-nota title="${temNota(c) ? 'Ver ou editar a anotação' : 'Anotar'}" aria-label="Anotação">${icone(temNota(c) ? 'note' : 'pencil-plus')}</button></td>
  </tr>`;
}

// O que identifica o movimento na anotação (fica salvo junto, para a aba Anotações não precisar do Trier)
const infoMovimento = (p, m) => ({
  chave: m.chave, produtoId: p.id, produto: p.nome, lista: p.lista || '', classe: p.classe ?? null, data: m.data, historico: m.historico,
  documento: m.documento ? `${m.tipoDoc || ''} ${m.documento}`.trim() : '', lote: m.lote || '', cliente: nomeCliente(m),
  paciente: m.cliente && m.paciente ? m.paciente : '', receita: m.receita || '', dataReceita: m.dataReceita || '',
  crm: m.crm || '', medico: m.medico || '', fornecedor: m.fornecedor || '', coluna: m.coluna, qtd: m.qtd, estoque: m.estoque,
  controladoNaNota: m.controladoNaNota || '',
});

// Campos do movimento guardados com a conferência (as regras do Firestore aceitam só estes)
const CAMPOS_INFO = ['produtoId', 'produto', 'lista', 'classe', 'data', 'historico', 'documento', 'lote', 'cliente', 'paciente',
  'receita', 'dataReceita', 'crm', 'medico', 'fornecedor', 'coluna', 'qtd', 'estoque', 'controladoNaNota'];
// Dados da pessoa (nome, receita, prescritor): só ficam guardados quando o movimento tem anotação. Conferido sem
// anotação guarda só o movimento. Anotações resolvidas perdem esses dados depois de 24 meses (anonimizarAntigas).
const CAMPOS_PESSOAIS = ['cliente', 'paciente', 'receita', 'dataReceita', 'crm', 'medico'];

function dadosConferencia(info, mudanca) {
  const atual = conferencias.get(info.chave) || {};
  const d = Object.fromEntries(CAMPOS_INFO.filter((k) => info[k] !== undefined && info[k] !== null).map((k) => [k, info[k]]));
  d.conferido = !!(mudanca.conferido ?? atual.conferido);
  d.tipo = String(mudanca.tipo ?? atual.tipo ?? '').slice(0, 40);
  d.obs = String(mudanca.obs ?? atual.obs ?? '').trim().slice(0, 2000);
  if (!temNota(d)) for (const k of CAMPOS_PESSOAIS) delete d[k];
  return d;
}

// Tira nome, receita e prescritor das anotações já resolvidas com mais de 24 meses (roda 1 vez por dia, no painel)
async function anonimizarAntigas() {
  const CHAVE = 'farmarotina-controlados-anonimizado';
  try { if (localStorage.getItem(CHAVE) === hoje()) return; } catch { /* segue */ }
  const corte = new Date(Date.parse(hoje()) - 730 * 864e5).toISOString().slice(0, 10);
  try {
    const antigas = await db.listar(COL_CONF, { ordem: 'data', ate: corte, desc: false, limite: 500 });
    const alvo = antigas.filter((d) => d.conferido && CAMPOS_PESSOAIS.some((k) => d[k]));
    for (const d of alvo) {
      await db.atualizar(COL_CONF, d.id, { ...Object.fromEntries(CAMPOS_PESSOAIS.map((k) => [k, ''])), anonimizadoEm: hoje() });
    }
    try { localStorage.setItem(CHAVE, hoje()); } catch { /* ignora */ }
  } catch (e) {
    console.error('Não consegui anonimizar as anotações antigas:', e);
  }
}

async function gravarConferencia(info, mudanca) {
  const dados = dadosConferencia(info, mudanca);
  await db.definir(COL_CONF, info.chave, dados);
  conferencias.set(info.chave, { ...(conferencias.get(info.chave) || {}), ...dados, id: info.chave });
  // recarrega quem e quando (carimbo do banco) sem travar a tela
  db.obter(COL_CONF, info.chave).then((d) => { if (d) conferencias.set(info.chave, d); }).catch(() => {});
}

async function salvarConferencia(chave, p, mudanca, el) {
  try {
    await gravarConferencia(infoMovimento(p, p.movs.find((x) => x.chave === chave)), mudanca);
  } catch (e) {
    toast(mensagemErro(e), 'erro');
  }
  atualizarCartao(p, el);
}

async function conferirTodos(p, el) {
  const pendentes = p.movs.filter((m) => !conferencias.get(m.chave)?.conferido);
  try {
    // De 20 em 20 ao mesmo tempo, para não demorar com muitos movimentos
    for (let i = 0; i < pendentes.length; i += 20) {
      await Promise.all(pendentes.slice(i, i + 20).map((m) => gravarConferencia(infoMovimento(p, m), { conferido: true })));
    }
    toast(`${pendentes.length} movimento(s) conferido(s)`, 'ok');
  } catch (e) {
    toast(mensagemErro(e), 'erro');
  }
  atualizarCartao(p, el);
}

// Diálogo da anotação: tipo + texto + conferido. info = infoMovimento(...) ou o documento salvo (aba Anotações)
function dialogoNota(info, aoSalvar) {
  const c = conferencias.get(info.chave) || {};
  // Antibiótico vendido junto com um controlado: já sugere "receita junto com o controlado"
  const tipoAtual = c.tipo || (!temNota(c) && info.controladoNaNota ? 'junto_c1' : '');
  const form = html(`<form class="form">
    <p class="mudo pequeno">${esc(info.produto)} · ${esc(dataHora(info.data))} · ${esc(info.historico)}${info.documento ? ` · ${esc(info.documento)}` : ''}${info.lote ? ` · lote ${esc(info.lote)}` : ''}${info.cliente ? ` · ${esc(info.cliente)}` : ''}</p>
    ${info.controladoNaNota ? `<p class="pequeno">${icone('link')} Vendido na mesma nota que <b>${esc(info.controladoNaNota)}</b>: a receita fica junto com a do controlado (C1).</p>` : ''}
    <div class="campo"><label class="rotulo">Tipo</label><select name="tipo"><option value="">(sem tipo)</option>
      ${TIPOS.map((t) => `<option value="${t.id}" ${tipoAtual === t.id ? 'selected' : ''}>${esc(t.nome)}</option>`).join('')}</select></div>
    <div class="campo"><label class="rotulo">Anotação</label><textarea name="obs" rows="4" placeholder="Ex.: receita na pasta do C1 de novembro, falta assinatura">${esc(c.obs || '')}</textarea></div>
    <label class="check"><input type="checkbox" name="conferido" ${c.conferido ? 'checked' : ''}><span>Conferido</span></label>
    ${c.atualizadoLocal ? `<p class="mudo pequeno">Última alteração: ${esc(c.atualizadoPorNome || '')} em ${esc(fmtDataHora(c.atualizadoLocal))}</p>` : ''}
    <div class="acoes"><button class="btn pri">${icone('device-floppy')} Salvar</button></div>
  </form>`);
  const { fechar } = abrirDialogo('Anotação do movimento', form);
  form.onsubmit = async (e) => {
    e.preventDefault();
    fechar();
    try {
      await gravarConferencia(info, { tipo: form.elements.tipo.value, obs: form.elements.obs.value, conferido: form.elements.conferido.checked });
    } catch (err) {
      toast(mensagemErro(err), 'erro');
    }
    aoSalvar();
  };
}

// Redesenha só o cartão do produto (e as métricas), sem perder a rolagem
function atualizarCartao(p, el) {
  p.conferidos = p.movs.filter((m) => conferencias.get(m.chave)?.conferido).length;
  p.comNota = p.movs.filter((m) => temNota(conferencias.get(m.chave))).length;
  p.pendentes = p.movs.length - p.conferidos;
  el.replaceWith(cartaoProduto(p));
  const alvo = document.querySelector('[data-resultado]');
  if (alvo) desenharMetricas(alvo, montarProdutos());
}

function exportarCSV() {
  const linhas = [['Código', 'Produto', 'DCB', 'Lista', 'Laboratório', 'Saldo anterior', 'Saldo final', 'Data', 'Histórico', 'Documento', 'Cliente',
    'Receita', 'Data receita', 'Prescritor', 'Lote', 'Entrada', 'Saída', 'Perda', 'Transf.', 'Estoque', 'Conferido', 'Tipo', 'Anotação', 'Conferido por']];
  for (const p of montarProdutos()) {
    const base = [p.id, p.nome, p.dcb || '', p.lista || '', p.lab || '', p.saldoAnterior, p.saldoFinal];
    if (!p.movs.length) linhas.push(base);
    for (const m of p.movs) {
      const c = conferencias.get(m.chave) || {};
      linhas.push([...base, dataHora(m.data), m.historico, m.documento ? `${m.tipoDoc || ''} ${m.documento}` : '', nomeCliente(m), m.receita || '',
        m.dataReceita ? fmtData(m.dataReceita) : '', [m.crm, m.medico].filter(Boolean).join(' '), m.lote || '',
        ...COLUNAS.map((col) => (m.coluna === col.id ? m.qtd : '')), m.estoque, c.conferido ? 'sim' : '', nomeTipo(c.tipo), c.obs || '', c.conferido ? c.atualizadoPorNome || '' : '']);
    }
  }
  baixarCSV(`controlados_${resultado.de}_a_${resultado.ate}`, linhas);
}

// ================= Painel (primeira aba) =================
// Um cartão por classe terapêutica: há quantos dias está o movimento mais antigo ainda sem conferir
// (até 7 dias verde, até 14 amarelo, acima de 14 vermelho), números do período e as anotações pendentes.
const CLASSES_PAINEL = [
  { id: 2, nome: 'Controle especial', icone: 'pill' },
  { id: 1, nome: 'Antimicrobianos', icone: 'virus' },
  { id: 3, nome: 'Agonista GLP-1', icone: 'vaccine' },
];
const diasEntre = (data) => Math.max(0, Math.round((Date.parse(hoje()) - Date.parse(String(data).slice(0, 10))) / 864e5));
const corDias = (d) => (d <= 7 ? 'ok' : d <= 14 ? 'atencao' : 'perigo');
let gerarAoAbrir = false; // o botão "Conferir" do painel abre o movimento já gerado

async function abaPainel(corpo, botoes) {
  const dias = [30, 60, 90].includes(f.painelDias) ? f.painelDias : 60;
  const de = diasAtrasData(dias - 1);
  botoes.innerHTML = `<button type="button" class="btn" data-atualizar title="Ler de novo">${icone('refresh')}<span class="some-celular"> Atualizar</span></button>`;
  corpo.innerHTML = `
    <div class="cartao ctrl-filtros-tela">
      <span class="mudo">Movimentos dos últimos</span>
      <div class="chips">${[30, 60, 90].map((d) => `<label class="chip"><input type="radio" name="ctrl-dias" value="${d}" ${d === dias ? 'checked' : ''}><span>${d} dias</span></label>`).join('')}</div>
      <span class="mudo pequeno">Dias sem conferência = idade do movimento mais antigo ainda não conferido · até 7 dias verde · até 14 amarelo · acima de 14 vermelho</span>
    </div>
    <div data-painel><div class="vazio">${icone('loader-2 girar')} Lendo o sistema…</div></div>`;
  $$('input[name="ctrl-dias"]', corpo).forEach((r) => { r.onchange = () => { f.painelDias = Number(r.value); guardar(); abaPainel(corpo, botoes); }; });
  $('[data-atualizar]', botoes).onclick = () => abaPainel(corpo, botoes);
  const alvo = $('[data-painel]', corpo);

  // Movimentos do período (ponte), conferências do período e anotações ainda não conferidas (de qualquer data)
  anonimizarAntigas();
  const [mov, conf, pendentes] = await Promise.allSettled([
    api(`/controlados?${new URLSearchParams({ de, ate: hoje(), classe: 0 })}`),
    db.listar(COL_CONF, { ordem: 'data', de, ate: `${hoje()}T99`, desc: false, limite: 20000 }),
    db.listar(COL_CONF, { ordem: 'data', onde: ['conferido', false], limite: 2000 }),
  ]);
  if (conf.status === 'fulfilled') for (const d of conf.value) conferencias.set(d.id, d);
  const notasPend = pendentes.status === 'fulfilled' ? pendentes.value.filter(temNota) : [];
  for (const d of notasPend) conferencias.set(d.id, d);
  const avisos = [];
  if (mov.status === 'rejected') avisos.push(telaErro(mov.reason));
  if (conf.status === 'rejected' || pendentes.status === 'rejected') {
    avisos.push(`<div class="alerta atencao">${icone('alert-triangle')}<span>Não consegui ler as conferências salvas (${esc(mensagemErro(conf.reason || pendentes.reason))}). Confira se as regras do Firestore foram publicadas.</span></div>`);
  }

  const classeProduto = new Map((mov.value?.produtos || []).map((p) => [p.id, p.classe]));
  const nomeProduto = new Map((mov.value?.produtos || []).map((p) => [p.id, p]));
  const resumo = CLASSES_PAINEL.map((c) => {
    const movs = (mov.value?.movimentos || []).filter((m) => classeProduto.get(m.id) === c.id);
    const abertos = movs.filter((m) => !conferencias.get(m.chave)?.conferido);
    const maisAntigo = abertos.reduce((min, m) => (!min || m.data < min ? m.data : min), '');
    const confs = movs.map((m) => conferencias.get(m.chave)).filter((x) => x?.conferido);
    const ultima = confs.reduce((u, x) => (!u || String(x.atualizadoLocal || '') > String(u.atualizadoLocal || '') ? x : u), null);
    const notas = notasPend.filter((n) => (n.classe ?? classeProduto.get(n.produtoId)) === c.id)
      .sort((a, b) => String(a.data).localeCompare(String(b.data)));
    return { ...c, movs, abertos, maisAntigo, dias: maisAntigo ? diasEntre(maisAntigo) : 0, ultima, notas };
  });
  const semClasse = notasPend.filter((n) => !CLASSES_PAINEL.some((c) => c.id === (n.classe ?? classeProduto.get(n.produtoId))));

  alvo.innerHTML = `${avisos.join('')}
    <div class="ctrl-painel">${resumo.map((r) => cartaoClasse(r, !!mov.value)).join('')}</div>
    ${semClasse.length ? `<section class="cartao ctrl-painel-notas"><h3>${icone('notes')} Anotações pendentes de produtos fora do período lido (${semClasse.length})</h3>${tabelaNotasPendentes(semClasse, nomeProduto)}</section>` : ''}`;

  $$('[data-conferir]', alvo).forEach((b) => {
    b.onclick = () => {
      const r = resumo.find((x) => x.id === Number(b.dataset.conferir));
      Object.assign(f, { classe: r.id, lista: '', de: r.maisAntigo ? r.maisAntigo.slice(0, 10) : de, ate: hoje(), selecao: 'todos', soPendentes: true, soMovimento: true, busca: '' });
      guardar();
      gerarAoAbrir = true;
      location.hash = 'aba=movimento';
    };
  });
  $$('[data-nota-pendente]', alvo).forEach((b) => {
    b.onclick = () => {
      const n = conferencias.get(b.dataset.notaPendente);
      const { id, ...resto } = n;
      dialogoNota({ ...resto, chave: id }, () => abaPainel(corpo, botoes));
    };
  });
}

function cartaoClasse(r, comPonte) {
  const cor = corDias(r.dias);
  const conferidos = r.movs.length - r.abertos.length;
  return `<section class="cartao ctrl-classe ctrl-classe-${comPonte ? cor : 'sem'}">
    <div class="ctrl-classe-topo">
      <h3>${icone(r.icone)} ${esc(r.nome)}</h3>
      ${comPonte && r.abertos.length ? `<button type="button" class="btn" data-conferir="${r.id}">${icone('clipboard-check')} Conferir</button>` : ''}
    </div>
    ${comPonte ? `<div class="ctrl-dias ${cor}">
        <span class="ctrl-dias-num">${r.abertos.length ? r.dias : '✓'}</span>
        <span>${r.abertos.length ? `${r.dias === 1 ? 'dia' : 'dias'} sem conferência<small>desde ${esc(dataHora(r.maisAntigo))}</small>` : 'Em dia<small>nenhum movimento a conferir</small>'}</span>
      </div>
      <div class="ctrl-classe-numeros">
        <span>Movimentos <b>${fmtNum(r.movs.length, 0)}</b></span>
        <span>Conferidos <b>${fmtNum(conferidos, 0)}</b></span>
        <span>A conferir <b class="${r.abertos.length ? 'ctrl-dif' : ''}">${fmtNum(r.abertos.length, 0)}</b></span>
      </div>
      <p class="mudo pequeno ctrl-classe-ultima">${r.ultima ? `Última conferência: ${esc(r.ultima.atualizadoPorNome || '')} em ${esc(fmtDataHora(r.ultima.atualizadoLocal || ''))}` : 'Nenhuma conferência no período.'}</p>`
    : '<p class="mudo pequeno">Sem a ponte não dá para contar os dias sem conferência.</p>'}
    <div class="ctrl-classe-notas">
      <h4>${icone('notes')} Anotações pendentes <span class="selo-texto ${r.notas.length ? 'atencao' : 'ok'}">${r.notas.length}</span></h4>
      ${r.notas.length ? tabelaNotasPendentes(r.notas) : '<p class="mudo pequeno">Nenhuma anotação pendente.</p>'}
    </div>
  </section>`;
}

function tabelaNotasPendentes(notasLista) {
  return `<ul class="ctrl-notas-pend">${notasLista.map((n) => `<li>
    <button type="button" class="btn icone" data-nota-pendente="${esc(n.id)}" title="Ver ou editar a anotação" aria-label="Editar">${icone('pencil')}</button>
    <div><b>${esc(n.produto || '')}</b> <span class="mudo pequeno">${esc(dataHora(n.data))}${n.documento ? ` · ${esc(n.documento)}` : ''}${n.cliente ? ` · ${esc(n.cliente)}` : ''}</span>
      <small class="ctrl-obs">${n.tipo ? `<b>${esc(nomeTipo(n.tipo))}</b>${n.obs ? ' · ' : ''}` : ''}${esc(n.obs || '')}</small></div>
  </li>`).join('')}</ul>`;
}

// ================= Anotações (por produto) =================
// Lê só o FarmaRotina (não precisa da ponte): as anotações e tipos salvos na conferência, agrupados por produto.
let notas = null; // lista de documentos com anotação do último "Buscar"
const diasAtrasData = (n) => new Date(Date.parse(hoje()) - n * 864e5).toISOString().slice(0, 10);

function abaAnotacoes(corpo, botoes) {
  botoes.innerHTML = '';
  if (!f.notasDe) f.notasDe = diasAtrasData(90);
  if (!f.notasAte) f.notasAte = hoje();
  corpo.innerHTML = `
    <form class="cartao ctrl-filtros" data-filtros>
      <div class="campo"><label class="rotulo">Movimentos de</label><input type="date" name="de" value="${esc(f.notasDe)}" max="${hoje()}" required></div>
      <div class="campo"><label class="rotulo">até</label><input type="date" name="ate" value="${esc(f.notasAte)}" max="${hoje()}" required></div>
      <div class="ctrl-gerar"><button class="btn pri">${icone('search')} Buscar</button></div>
    </form>
    <div data-resultado><div class="vazio">${icone('loader-2 girar')} Lendo as anotações…</div></div>`;
  const form = $('[data-filtros]', corpo);
  const buscar = async () => {
    const alvo = $('[data-resultado]', corpo);
    alvo.innerHTML = `<div class="vazio">${icone('loader-2 girar')} Lendo as anotações…</div>`;
    try {
      const lista = await db.listar(COL_CONF, { ordem: 'data', de: f.notasDe, ate: `${f.notasAte}T99`, desc: true, limite: 10000 });
      for (const d of lista) conferencias.set(d.id, d);
      notas = lista.filter(temNota);
      desenharAnotacoes(corpo, botoes);
    } catch (e) {
      console.error(e);
      alvo.innerHTML = `<div class="alerta atencao">${icone('alert-triangle')}<span>Não consegui ler as anotações (${esc(mensagemErro(e))}). Confira se as regras do Firestore foram publicadas.</span></div>`;
    }
  };
  form.onsubmit = (e) => {
    e.preventDefault();
    f.notasDe = form.elements.de.value;
    f.notasAte = form.elements.ate.value;
    if (f.notasAte < f.notasDe) { toast('A data final é antes da inicial', 'erro'); return; }
    guardar();
    buscar();
  };
  buscar();
}

function notasFiltradas() {
  const b = normalizar(f.notasBusca).trim();
  return notas.filter((n) => (!f.notasTipo || (f.notasTipo === '-' ? !n.tipo : n.tipo === f.notasTipo))
    && (!f.notasSoAbertas || !n.conferido)
    && (!b || normalizar(`${n.produto} ${n.cliente || ''} ${n.obs || ''} ${n.documento || ''} ${n.lote || ''} ${n.receita || ''}`).includes(b)));
}

function desenharAnotacoes(corpo, botoes) {
  const alvo = $('[data-resultado]', corpo);
  const contagem = (t) => notas.filter((n) => (t === '-' ? !n.tipo : n.tipo === t)).length;
  const chipsTipo = [['', `Todos (${notas.length})`], ...TIPOS.map((t) => [t.id, `${t.nome} (${contagem(t.id)})`]), ['-', `Sem tipo (${contagem('-')})`]]
    .filter(([id], i) => i === 0 || (id === '-' ? contagem('-') : contagem(id)) || f.notasTipo === id);
  alvo.innerHTML = `
    <div class="cartao ctrl-filtros-tela">
      <div class="chips">${chipsTipo.map(([id, nome]) => `<label class="chip"><input type="radio" name="ctrl-tipo" value="${id}" ${f.notasTipo === id ? 'checked' : ''}><span>${esc(nome)}</span></label>`).join('')}</div>
      <input type="search" data-busca placeholder="Filtrar por produto, cliente, anotação, documento ou lote" value="${esc(f.notasBusca)}">
      <label class="check"><input type="checkbox" data-so-abertas ${f.notasSoAbertas ? 'checked' : ''}><span>Só as ainda não conferidas</span></label>
    </div>
    <div class="area-impressao-cab so-impressao">
      <b>${esc(NOME_FARMACIA)} · Anotações dos controlados</b>
      <span>${esc(fmtData(f.notasDe))} a ${esc(fmtData(f.notasAte))}${f.notasTipo ? ` · ${esc(f.notasTipo === '-' ? 'sem tipo' : nomeTipo(f.notasTipo))}` : ''}</span>
    </div>
    <div data-cartoes class="ctrl-cartoes"></div>`;
  botoes.innerHTML = `
    <button type="button" class="btn" data-csv title="Planilha (CSV)">${icone('file-spreadsheet')}<span class="some-celular"> CSV</span></button>
    <button type="button" class="btn" data-imprimir title="Imprimir">${icone('printer')}<span class="some-celular"> Imprimir</span></button>`;
  $('[data-imprimir]', botoes).onclick = () => window.print();
  $('[data-csv]', botoes).onclick = () => baixarCSV(`controlados_anotacoes_${f.notasDe}_a_${f.notasAte}`, [
    ['Código', 'Produto', 'Lista', 'Data', 'Histórico', 'Documento', 'Cliente', 'Paciente', 'Receita', 'Data receita', 'Prescritor', 'Lote',
      'Entrada', 'Saída', 'Perda', 'Transf.', 'Estoque', 'Tipo', 'Anotação', 'Conferido', 'Por', 'Quando'],
    ...notasFiltradas().map((n) => [n.produtoId, n.produto, n.lista || '', dataHora(n.data), n.historico || '', n.documento || '', n.cliente || '', n.paciente || '',
      n.receita || '', n.dataReceita ? fmtData(n.dataReceita) : '', [n.crm, n.medico].filter(Boolean).join(' '), n.lote || '',
      ...COLUNAS.map((c) => (n.coluna === c.id ? n.qtd ?? '' : '')), n.estoque ?? '',
      nomeTipo(n.tipo), n.obs || '', n.conferido ? 'sim' : '', n.atualizadoPorNome || '', n.atualizadoLocal ? fmtDataHora(n.atualizadoLocal) : '']),
  ]);
  $$('input[name="ctrl-tipo"]', alvo).forEach((r) => { r.onchange = () => { f.notasTipo = r.value; guardar(); desenharCartoesNotas(alvo, corpo, botoes); }; });
  $('[data-busca]', alvo).oninput = (e) => { f.notasBusca = e.target.value; guardar(); desenharCartoesNotas(alvo, corpo, botoes); };
  $('[data-so-abertas]', alvo).onchange = (e) => { f.notasSoAbertas = e.target.checked; guardar(); desenharCartoesNotas(alvo, corpo, botoes); };
  desenharCartoesNotas(alvo, corpo, botoes);
}

function desenharCartoesNotas(alvo, corpo, botoes) {
  const cartoes = $('[data-cartoes]', alvo);
  const lista = notasFiltradas();
  if (!lista.length) {
    cartoes.innerHTML = `<div class="vazio cartao">${notas.length ? 'Nenhuma anotação com esses filtros.' : 'Nenhuma anotação nesse período. Anote pelo botão de lápis de cada movimento, na aba Movimento e conferência.'}</div>`;
    return;
  }
  const porProduto = new Map();
  for (const n of lista) {
    if (!porProduto.has(n.produtoId)) porProduto.set(n.produtoId, []);
    porProduto.get(n.produtoId).push(n);
  }
  const grupos = [...porProduto.values()].sort((a, b) => String(a[0].produto).localeCompare(String(b[0].produto), 'pt-BR'));
  cartoes.innerHTML = grupos.map((g) => `<section class="cartao ctrl-produto">
    <div class="ctrl-produto-topo"><div class="ctrl-produto-nome"><h3>${esc(g[0].produto)}</h3>
      <small class="mudo">Cód. ${esc(g[0].produtoId)}${g[0].lista ? ` · Lista ${esc(g[0].lista)}` : ''}</small></div>
      <span class="selo-texto ${g.every((n) => n.conferido) ? 'ok' : 'atencao'}">${g.length} anotação(ões)</span></div>
    <div class="tabela-rolagem"><table class="mini-tabela compacta ctrl-tabela"><thead><tr>
      <th class="ctrl-ok" title="Conferido">${icone('check')}</th><th>Data</th><th>Tipo e anotação</th><th>Histórico</th><th>Documento</th><th>Cliente</th>
      <th>Receita</th><th>Prescritor</th><th>Lote</th>${COLUNAS.map((c) => `<th class="num">${c.nome}</th>`).join('')}<th class="num">Estoque</th><th>Por</th><th class="so-tela"></th>
    </tr></thead><tbody>${g.map((n) => `<tr data-chave="${esc(n.id)}" class="${n.conferido ? 'ctrl-conferido' : ''}">
      <td class="ctrl-ok">${n.conferido ? icone('check') : ''}</td>
      <td class="ctrl-data">${esc(dataHora(n.data))}</td>
      <td>${n.tipo ? `<b>${esc(nomeTipo(n.tipo))}</b>` : '<span class="mudo">(sem tipo)</span>'}${n.obs ? `<small class="ctrl-obs">${esc(n.obs)}</small>` : ''}</td>
      <td>${esc(n.historico || '')}${n.fornecedor ? `<small>${esc(n.fornecedor)}</small>` : ''}
        ${n.controladoNaNota ? `<small class="ctrl-junto">${icone('link')} Receita junto com ${esc(n.controladoNaNota)}</small>` : ''}</td>
      <td>${esc(n.documento || '')}</td>
      <td>${esc(n.cliente || '')}${n.paciente ? `<small>Paciente: ${esc(n.paciente)}</small>` : ''}</td>
      <td>${esc(n.receita || '')}${n.dataReceita ? `<small>${esc(fmtData(n.dataReceita))}</small>` : ''}</td>
      <td>${esc(n.crm || '')}${n.medico ? `<small>${esc(n.medico)}</small>` : ''}</td>
      <td>${esc(n.lote || '')}</td>
      ${COLUNAS.map((c) => `<td class="num">${n.coluna === c.id && n.qtd !== undefined ? fmtNum(n.qtd, 3) : ''}</td>`).join('')}
      <td class="num">${n.estoque !== undefined && n.estoque !== null ? fmtNum(n.estoque, 3) : ''}</td>
      <td>${esc(n.atualizadoPorNome || '')}<small>${n.atualizadoLocal ? esc(fmtDataHora(n.atualizadoLocal)) : ''}</small></td>
      <td class="so-tela"><button type="button" class="btn icone" data-nota title="Editar a anotação" aria-label="Editar">${icone('pencil')}</button></td>
    </tr>`).join('')}</tbody></table></div></section>`).join('');
  $$('[data-nota]', cartoes).forEach((b) => {
    b.onclick = () => {
      const n = notas.find((x) => x.id === b.closest('tr').dataset.chave);
      const { id, ...resto } = n;
      dialogoNota({ ...resto, chave: id }, () => {
        // depois de salvar, troca a anotação na lista (ou tira, se ficou sem tipo e sem texto)
        const atual = conferencias.get(id);
        notas = notas.map((x) => (x.id === id ? { ...x, ...atual, id } : x)).filter(temNota);
        desenharAnotacoes(corpo, botoes);
      });
    };
  });
}

// ================= Contagem do estoque =================
// Uma contagem fica EM ANDAMENTO até alguém finalizar, mesmo em outro dia ou outro computador; finalizada, dá para reabrir.
//   controlados_contagens/{AAAA-MM-DD_classe_lista[_x]} {
//     data (do começo), classe, lista, status: 'andamento' | 'finalizada', finalizadaEm, finalizadaPor,
//     valores: { chave: 'digitado' }, base: { chave: bipado na hora em que foi digitado }, extras: [{ id, lote }],
//     sistema: { chave: { q: saldo do sistema na hora em que foi contado, c: contado } }, itens: [retrato ao finalizar], totais }
// O saldo do sistema é congelado quando o lote é contado: venda feita depois não vira diferença.
// Gravações antigas (sem status) só têm itens; ao continuar, os números saem de lá.
const VAZIA = { chave: '', valores: {}, base: {}, extras: [], sistema: {}, sujas: [] };
let estoque = null;    // resposta de /controlados/estoque da contagem aberta
let contagem = { ...VAZIA }; // contagem aberta, com cópia neste navegador (sujas = chaves ainda não gravadas na nuvem)
let contagemDoc = null; // documento na nuvem (null = ainda não criado)
let contagemEstado = ''; // texto "salvo" / erro
try {
  const local = JSON.parse(localStorage.getItem(GUARDADO_CONTAGEM) || '{}');
  // Rascunho da versão anterior: nada dele foi para a nuvem
  if (local.chave) contagem = { ...VAZIA, ...local, sujas: local.sujas || Object.keys(local.valores || {}) };
} catch { /* vazio */ }
// Contagens com números que ainda não chegaram à nuvem quando outra foi aberta: { chave: contagem }
const GUARDADO_PENDENTES = 'farmarotina-controlados-contagens-pendentes';
const lerPendentes = () => { try { return JSON.parse(localStorage.getItem(GUARDADO_PENDENTES) || '{}'); } catch { return {}; } };
function mudarPendente(chave, dados) {
  const p = lerPendentes();
  if (dados) p[chave] = dados; else if (p[chave]) delete p[chave]; else return;
  try { localStorage.setItem(GUARDADO_PENDENTES, JSON.stringify(p)); } catch { /* ignora */ }
}
const guardarContagem = () => { try { localStorage.setItem(GUARDADO_CONTAGEM, JSON.stringify(contagem)); } catch { /* ignora */ } };
<<<<<<< Updated upstream
const chaveContagem = () => `${hoje()}_${f.contClasse}_${f.contLista || 'todas'}`;
const numeroDigitado = (v) => (v === '' || v === undefined || v === null ? null : Number(String(v).replace(',', '.')));
=======
const numeroDigitado = (v) => (v === '' || v === undefined || v === null ? null : Number(String(v).replace(',', '.')));
const arred = (n) => Math.round(n * 1000) / 1000;
const situacaoContagem = (c) => c.status || (Number(c.contados) < Number(c.lotes) ? 'andamento' : 'finalizada');
const tituloContagem = (c) => `${nomeClasse(c.classe)}${textoListas(c.lista)}`;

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
  const nova = { data: contagem.data, chave: contagem.chave, tipo: 'controlados', titulo: `Controlados · ${tituloContagem(estoque)}`, ...dados };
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
  guardarContagem();
  if (finalizando) return;
  contagemEstado = 'salvando…';
  mostrarEstadoContagem();
  clearTimeout(timerSalvar);
  timerSalvar = setTimeout(salvarAndamento, 1500);
}
function mostrarEstadoContagem() {
  const el = $('[data-estado-contagem]');
  if (el) el.textContent = contagemEstado;
}
function totaisContagem(linhas) {
  const contadas = linhas.filter((l) => l.contado !== null && !Number.isNaN(l.contado));
  return { lotes: linhas.length, contados: contadas.length, comDiferenca: contadas.filter((l) => l.dif).length };
}
>>>>>>> Stashed changes

// Grava valores, base, extras e sistema (sem os itens, que só entram ao finalizar)
async function salvarAndamento(extra = {}) {
  if (finalizando && !extra.status) return false;
  clearTimeout(timerSalvar);
  timerSalvar = null;
  if (!estoque || !contagem.chave) return false;
  const alvo = contagem; // se outra contagem abrir durante a gravação, não mexe nela
  const enviadas = [...alvo.sujas];
  const dados = {
    status: 'andamento', valores: alvo.valores, base: alvo.base, extras: alvo.extras, sistema: alvo.sistema,
    ...totaisContagem(linhasContagem()), ...extra,
  };
  try {
    if (contagemDoc) await db.atualizar(COL_CONT, alvo.chave, dados);
    else {
      const novo = { data: alvo.data, classe: estoque.classe, lista: estoque.lista || '', itens: [], ...dados };
      const criado = { id: alvo.chave, ...novo };
      contagemDoc = criado;
      try { await db.definir(COL_CONT, alvo.chave, novo); } catch (e) { if (contagemDoc === criado) contagemDoc = null; throw e; }
    }
    // O que mudou durante a gravação já marcou um novo timer e continua sujo
    if (!timerSalvar) alvo.sujas = alvo.sujas.filter((k) => !enviadas.includes(k));
    if (alvo !== contagem && !alvo.sujas.length) mudarPendente(alvo.chave, null);
    if (alvo === contagem) { guardarContagem(); contagemEstado = timerSalvar ? 'salvando…' : `salvo às ${new Date().toTimeString().slice(0, 5)}`; }
    mostrarEstadoContagem();
    return true;
  } catch (e) {
    console.error(e);
    if (alvo === contagem) contagemEstado = `não salvo na nuvem (${mensagemErro(e)})`;
    mostrarEstadoContagem();
    return false;
  }
}

// Junta o que veio da nuvem com o que ainda não foi gravado aqui (outro computador pode estar na mesma contagem)
function juntarNuvem(doc) {
  const sujas = new Set(contagem.sujas);
  const campo = (nome) => {
    const junto = { ...(doc[nome] || {}) };
    for (const k of sujas) { if (contagem[nome][k] === undefined) delete junto[k]; else junto[k] = contagem[nome][k]; }
    return junto;
  };
  const extras = [...(doc.extras || [])];
  for (const x of contagem.extras) if (!extras.some((e) => e.id === x.id && e.lote === x.lote)) extras.push(x);
  contagem = { ...contagem, valores: campo('valores'), base: campo('base'), sistema: campo('sistema'), extras };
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
      <div class="campo"><label class="rotulo">Nova contagem: classe terapêutica</label><select name="classe">${opcoesClasse(f.contClasse)}</select></div>
      ${campoListas(f.contLista)}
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
  const rascunhos = () => [contagem, ...Object.values(lerPendentes())].filter((x) => x.chave && Object.keys(x.valores).length && x.sujas.length)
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
            : ` · ${fmtNum(Number(c.contados) || 0, 0)}/${fmtNum(Number(c.lotes) || 0, 0)} lotes contados · ${esc(c.atualizadoPorNome || '')} em ${esc(fmtDataHora(c.atualizadoLocal || ''))}`}</span></span>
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
    soCelular = s.map((x) => daChave(x.chave, { aviso: 'contada pelo celular' }));
    listar();
  }).catch(erro);

  const form = $('[data-filtros]', corpo);
  ligarListas(form);
  form.onsubmit = async (e) => {
    e.preventDefault();
    f.contClasse = Number(form.elements.classe.value);
    f.contLista = new FormData(form).getAll('lista').join(',');
    guardar();
<<<<<<< Updated upstream
    const alvo = $('[data-resultado]', corpo);
    alvo.innerHTML = `<div class="vazio">${icone('loader-2 girar')} Lendo o estoque…</div>`;
    try {
      estoque = { ...(await api(`/controlados/estoque?${new URLSearchParams({ classe: f.contClasse, lista: f.contLista })}`)), classe: f.contClasse, lista: f.contLista };
      // Rascunho de outro dia ou de outros filtros não vale para esta contagem
      if (contagem.chave !== chaveContagem()) { contagem = { chave: chaveContagem(), valores: {}, extras: [] }; guardarContagem(); }
      desenharContagem(corpo, botoes);
    } catch (err) {
      estoque = null;
      alvo.innerHTML = telaErro(err);
    }
  };
  $('[data-historico]', corpo).onclick = () => dialogoHistorico();
  if (estoque) desenharContagem(corpo, botoes);
=======
    const igual = [...abertas, ...antigas, ...soCelular.filter((c) => c && !conhecidas.has(c.id))].find((c) => Number(c.classe) === f.contClasse && (c.lista || '') === f.contLista);
    if (igual && confirm(`Já existe uma contagem em andamento com esses filtros, começada em ${fmtData(igual.data)}.\n\nOK = continuar essa contagem\nCancelar = começar outra do zero`)) { abrir(igual); return; }
    let id = `${hoje()}_${f.contClasse}_${f.contLista || 'todas'}`;
    try { if (igual?.id === id || await db.obter(COL_CONT, id)) id += `_${Date.now().toString(36)}`; } catch { /* sem internet: usa o id do dia */ }
    abrir({ id, data: hoje(), classe: f.contClasse, lista: f.contLista, nova: true });
  };
>>>>>>> Stashed changes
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
  const ler = async () => ({ ...(await api(`/controlados/estoque?${new URLSearchParams({ classe: c.classe, lista: c.lista || '' })}`)), classe: Number(c.classe), lista: c.lista || '' });
  try {
    const [lido, doc, sessao] = await Promise.all([ler(), c.nova ? null : db.obter(COL_CONT, c.id), c.nova ? null : acharSessao(c.id)]);
    if (!naTela()) return;
    if (contagem.chave !== c.id) {
      if (contagem.chave && contagem.sujas.length) mudarPendente(contagem.chave, contagem);
      contagem = { ...VAZIA, valores: {}, base: {}, extras: [], sistema: {}, sujas: [], ...lerPendentes()[c.id] };
    }
    contagem = { ...contagem, chave: c.id, data: c.data };
    contagemDoc = doc;
    contagemEstado = doc ? 'salvo' : '';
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
    const d = docs.find((x) => x.id === c.id);
    if (!d) {
      if (!vista || doCache) return;
      toast('Esta contagem foi finalizada em outro computador');
      clearTimeout(timerSalvar); // gravar agora reabriria a contagem
      timerSalvar = null;
      abaVoltar(corpo, botoes);
      return;
    }
    vista = true;
    const numeros = (x) => JSON.stringify(['valores', 'base', 'sistema', 'extras'].map((k) => (Array.isArray(x?.[k]) ? x[k] : Object.entries(x?.[k] || {}).sort(([a], [b]) => (a < b ? -1 : 1)))));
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
  const zerados = estoque.zerados || [];
  for (const p of estoque.produtos) {
    const somaLotes = p.lotes.reduce((s, l) => s + l.qtd, 0);
    for (const l of p.lotes) linhas.push({ p, lote: l.lote, validade: l.validade, agora: l.qtd, chave: `${p.id}|${l.lote}` });
    if (Math.abs(somaLotes - p.saldoAtual) > 1e-6) linhas.push({ p, lote: '', validade: null, agora: p.saldoAtual - somaLotes, semLote: true, chave: `${p.id}|` });
  }
<<<<<<< Updated upstream
  return linhas.map((l) => {
    const chave = `${l.p.id}|${l.extra ? '+' : ''}${l.lote}`;
    const contado = numeroDigitado(contagem.valores[chave]);
    return { ...l, chave, contado, dif: contado === null ? null : contado - l.sistema };
  });
=======
  // O que foi contado ou adicionado e não está no estoque de agora: lote fora do sistema, produto sem saldo achado na
  // prateleira, ou lote contado que depois foi todo vendido
  const existentes = new Set(linhas.map((l) => l.chave));
  const outras = [...contagem.extras.map((x) => `${x.id}|+${x.lote}`), ...Object.keys(celular.valores), ...Object.keys(contagem.valores)];
  for (const chave of outras) {
    if (existentes.has(chave)) continue;
    existentes.add(chave);
    const i = chave.indexOf('|');
    const id = Number(chave.slice(0, i));
    const lote = chave.slice(i + 1);
    const z = zerados.find((x) => x.id === id);
    const p = estoque.produtos.find((x) => x.id === id)
      || { ...(z || { id, nome: contagemDoc?.itens?.find((x) => x.id === id)?.produto || `Produto ${id}` }), saldoAtual: 0, lotes: [] };
    const extra = lote !== '' && !contagem.sistema[chave]?.q;
    const nova = { p, lote: lote.replace(/^\+/, ''), validade: null, agora: 0, extra, semLote: lote === '', chave };
    const ultima = linhas.findLastIndex((l) => l.p.id === id);
    if (ultima < 0) linhas.push(nova); else linhas.splice(ultima + 1, 0, nova);
  }
  return linhas.map(calcularLinha);
>>>>>>> Stashed changes
}

// ---------- tela: contagem aberta ----------
function desenharContagem(corpo, botoes) {
  const alvo = $('[data-resultado]', corpo);
<<<<<<< Updated upstream
=======
  // Chegou leitura do celular com alguém digitando aqui: redesenha e devolve o cursor ao mesmo campo
  const foco = document.activeElement?.closest?.('[data-resultado] tr[data-chave]')?.dataset.chave;
  const digitando = foco && document.activeElement.matches('[data-contado]') ? document.activeElement.value : null;
  const focoBusca = document.activeElement?.matches?.('[data-resultado] [data-busca]') ? document.activeElement.selectionStart : null;
>>>>>>> Stashed changes
  botoes.innerHTML = `
    <button type="button" class="btn" data-folha title="Imprimir a folha para contar à mão">${icone('file-text')}<span class="some-celular"> Folha</span></button>
    <button type="button" class="btn" data-imprimir title="Imprimir o resultado">${icone('printer')}<span class="some-celular"> Imprimir</span></button>
    <button type="button" class="btn pri" data-finalizar>${icone('circle-check')}<span> Finalizar contagem</span></button>`;
  const linhas = linhasContagem();
<<<<<<< Updated upstream
  alvo.innerHTML = `
=======
  const aberta = celular.sessao?.status === 'aberta';
  alvo.innerHTML = `
    <button type="button" class="voltar so-tela" data-voltar>${icone('arrow-left')} Todas as contagens</button>
    <div class="cartao ctrl-situacao so-tela"><div><b>${esc(tituloContagem(estoque))}</b> <span class="selo-texto atencao">Em andamento</span>
      <small>Começou em ${fmtData(contagem.data)} · <span data-estado-contagem>${esc(contagemEstado)}</span></small></div>
      <small>Tudo é salvo sozinho. Pode fechar e continuar outro dia; ela só termina em <b>Finalizar contagem</b>.</small></div>
    <div class="cartao ctrl-celular so-tela">
      <div>${icone('device-mobile')} ${aberta ? `<b>Aberta para o celular</b>
        <small>No celular: FarmaRotina → Consultas Trier → <b>Contar estoque</b>. ${celular.aparelhos.length
          ? `Já contaram: ${esc([...new Set(celular.aparelhos.map((a) => a.atualizadoPorNome))].join(', '))}.` : 'Esperando a primeira leitura…'}</small>`
        : '<b>Contar com a câmera do celular</b><small>Bipe as caixas na prateleira e acompanhe o resultado aqui, ao vivo.</small>'}</div>
      <div class="botoes"><button type="button" class="btn" data-zerar title="Lotes que ninguém contou passam a valer zero">${icone('circle-number-0')} Não contados = 0</button>
        ${aberta ? `<button type="button" class="btn" data-parar>${icone('player-pause')} Parar no celular</button>`
          : `<button type="button" class="btn pri" data-abrir-celular>${icone('barcode')} Contar pelo celular</button>`}</div>
    </div>
>>>>>>> Stashed changes
    <div class="metricas ctrl-metricas" data-metricas></div>
    <div class="cartao ctrl-filtros-tela">
      <input type="search" data-busca placeholder="Filtrar por produto, DCB ou lote" value="${esc(f.busca)}">
      <button type="button" class="btn" data-limpar>${icone('eraser')} Limpar contagem</button>
    </div>
    <div class="area-impressao-cab so-impressao">
      <b>${esc(NOME_FARMACIA)} · Contagem de controlados (em andamento)</b>
      <span>${fmtData(contagem.data)} · ${esc(tituloContagem(estoque))}</span>
    </div>
    <div class="cartao tabela-rolagem"><table class="mini-tabela compacta ctrl-contagem"><thead><tr>
      <th>Produto</th><th>Lote</th><th>Validade</th><th class="num">Sistema</th><th class="num">Contado</th><th class="num">Diferença</th><th class="so-tela"></th>
    </tr></thead><tbody></tbody></table></div>`;
  const tbody = $('tbody', alvo);
  const sistemaHtml = (l) => `${fmtNum(l.sistema, 3)}${arred(l.sistema - l.agora) ? `<small class="mudo so-tela" title="O saldo mudou depois que este lote foi contado">agora ${fmtNum(l.agora, 3)}</small>` : ''}`;
  const difTexto = (l) => (l.dif === null ? '' : l.dif > 0 ? `+${fmtNum(l.dif, 3)}` : fmtNum(l.dif, 3));
  const campo = (l) => (contagem.valores[l.chave] === undefined || l.contado === null ? contagem.valores[l.chave] ?? '' : String(l.contado).replace('.', ','));
  const desenharLinhas = () => {
    const b = normalizar(f.busca).trim();
    const vis = linhas.filter((l) => !b || normalizar(`${l.p.nome} ${l.p.dcb || ''} ${l.lote} ${l.p.id}`).includes(b));
    let anterior = null;
    tbody.innerHTML = vis.length ? vis.map((l) => {
      const novo = l.p.id !== anterior;
      anterior = l.p.id;
      return `<tr data-chave="${esc(l.chave)}" class="${novo ? 'ctrl-novo-produto' : ''}">
        <td>${novo ? `<b>${esc(l.p.nome)}</b><small>Cód. ${l.p.id}${l.p.lista ? ` · ${esc(l.p.lista)}` : ''} · saldo ${fmtNum(l.p.saldoAtual, 3)}</small>` : ''}</td>
        <td>${l.semLote || !l.lote ? '<span class="mudo">sem lote</span>' : esc(l.lote)}${l.extra ? ' <span class="selo-texto atencao">fora do sistema</span>' : ''}</td>
        <td>${l.validade ? esc(fmtData(l.validade)) : ''}</td>
<<<<<<< Updated upstream
        <td class="num">${fmtNum(l.sistema, 3)}</td>
        <td class="num"><input class="ctrl-contado" inputmode="decimal" data-contado value="${esc(contagem.valores[l.chave] ?? '')}" aria-label="Contado"></td>
        <td class="num ${l.dif ? 'ctrl-dif' : ''}" data-dif>${l.dif === null ? '' : l.dif > 0 ? `+${fmtNum(l.dif, 3)}` : fmtNum(l.dif, 3)}</td>
=======
        <td class="num" data-sistema>${sistemaHtml(l)}</td>
        <td class="num"><input class="ctrl-contado" inputmode="decimal" data-contado value="${esc(campo(l))}"
          placeholder="${l.bipado === null ? '' : esc(fmtNum(l.bipado, 3))}" aria-label="Contado">${l.bipado === null ? '' : `<small class="ctrl-bipado" title="Bipado no celular">${icone('device-mobile')} ${fmtNum(l.bipado, 3)}</small>`}</td>
        <td class="num ${l.dif ? 'ctrl-dif' : ''}" data-dif>${difTexto(l)}</td>
>>>>>>> Stashed changes
        <td class="so-tela">${novo ? `<button type="button" class="btn icone" data-lote="${l.p.id}" title="Lote que não está no sistema" aria-label="Adicionar lote">${icone('plus')}</button>` : ''}</td>
      </tr>`;
    }).join('') : '<tr><td colspan="7" class="vazio-cel">Nenhum produto controlado com estoque nesses filtros.</td></tr>';
    $$('[data-contado]', tbody).forEach((i) => {
      i.oninput = () => {
        const tr = i.closest('tr');
        const l = linhas.find((x) => x.chave === tr.dataset.chave);
        contagem.valores[l.chave] = i.value.trim();
<<<<<<< Updated upstream
        if (contagem.valores[l.chave] === '') delete contagem.valores[l.chave];
        l.contado = numeroDigitado(contagem.valores[l.chave]);
        l.dif = l.contado === null || Number.isNaN(l.contado) ? null : l.contado - l.sistema;
=======
        contagem.base[l.chave] = celular.valores[l.chave] || 0;
        if (contagem.valores[l.chave] === '') { delete contagem.valores[l.chave]; delete contagem.base[l.chave]; }
        marcarSuja(l.chave);
        calcularLinha(l);
>>>>>>> Stashed changes
        const cel = $('[data-dif]', tr);
        cel.textContent = difTexto(l);
        cel.classList.toggle('ctrl-dif', !!l.dif);
        $('[data-sistema]', tr).innerHTML = sistemaHtml(l);
        metricas();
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
    $('[data-metricas]', alvo).innerHTML = m('Produtos', fmtNum(estoque.produtos.length, 0)) + m('Lotes', fmtNum(t.lotes, 0))
      + m('Contados', `${fmtNum(t.contados, 0)}/${fmtNum(t.lotes, 0)}`) + m('Com diferença', fmtNum(t.comDiferenca, 0), t.comDiferenca ? 'ctrl-pendente' : '');
  };
  $('[data-voltar]', alvo).onclick = () => abaVoltar(corpo, botoes);
  $('[data-busca]', alvo).oninput = (e) => { f.busca = e.target.value; guardar(); desenharLinhas(); };
<<<<<<< Updated upstream
  $('[data-limpar]', alvo).onclick = () => {
    if (!confirm('Apagar os números digitados nesta contagem?')) return;
    contagem = { chave: chaveContagem(), valores: {}, extras: [] };
=======
  const botaoAbrir = $('[data-abrir-celular]', alvo);
  if (botaoAbrir) botaoAbrir.onclick = async () => {
    if (!estoque.zerados) { toast('A ponte deste computador está desatualizada (precisa da versão 2.9). Feche a janela da ponte e abra de novo.', 'erro'); return; }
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
    if (!faltam.length) { toast('Todos os lotes já foram contados'); return; }
    if (!confirm(`${faltam.length} lote(s) que ninguém contou vão ficar com zero. Continuar?`)) return;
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
    if (!confirm('Apagar todos os números desta contagem, inclusive os bipados no celular? Não dá para desfazer.')) return;
    try { await pararSessao({ chave: `apagada_${contagem.chave}` }); } catch (e) { toast(mensagemErro(e), 'erro'); return; }
    ouvirCelular(null);
    const chaves = [...new Set([...contagem.sujas, ...Object.keys(contagem.valores), ...Object.keys(contagem.sistema)])];
    contagem = { ...contagem, valores: {}, base: {}, extras: [], sistema: {}, sujas: chaves };
>>>>>>> Stashed changes
    guardarContagem();
    if (contagemDoc) await salvarAndamento();
    desenharContagem(corpo, botoes);
  };
  $('[data-imprimir]', botoes).onclick = () => { document.body.classList.remove('ctrl-folha'); window.print(); };
  $('[data-folha]', botoes).onclick = () => {
    document.body.classList.add('ctrl-folha');
    window.addEventListener('afterprint', () => document.body.classList.remove('ctrl-folha'), { once: true });
    window.print();
  };
<<<<<<< Updated upstream
  $('[data-salvar]', botoes).onclick = () => salvarContagem(linhas);
  desenharLinhas();
  metricas();
}

async function salvarContagem(linhas) {
  const contadas = linhas.filter((l) => l.contado !== null && !Number.isNaN(l.contado));
  if (!contadas.length) { toast('Digite a quantidade contada de pelo menos um lote', 'erro'); return; }
  const faltam = linhas.length - contadas.length;
  if (faltam && !confirm(`${faltam} lote(s) ainda sem contagem. Salvar assim mesmo?`)) return;
=======
  $('[data-finalizar]', botoes).onclick = () => finalizarContagem(corpo, botoes);
  desenharLinhas();
  metricas();
  if (foco) {
    const i = $$('tr[data-chave]', tbody).find((tr) => tr.dataset.chave === foco)?.querySelector('[data-contado]');
    if (i) { i.focus(); if (digitando !== null && contagem.sujas.includes(foco)) i.value = digitando; i.setSelectionRange(i.value.length, i.value.length); }
  }
  if (focoBusca !== null) { const b = $('[data-busca]', alvo); b.focus(); b.setSelectionRange(focoBusca, focoBusca); }
}

async function finalizarContagem(corpo, botoes) {
  const linhas = linhasContagem();
  const t = totaisContagem(linhas);
  if (!t.contados) { toast('Conte pelo menos um lote antes de finalizar', 'erro'); return; }
  const aberta = celular.sessao?.status === 'aberta';
  if (!confirm([t.lotes > t.contados ? `${t.lotes - t.contados} lote(s) ainda sem contagem.` : 'Todos os lotes foram contados.',
    aberta ? 'Os celulares param de contar: confira antes se eles mostram "enviado".' : '', 'Finalizar a contagem?'].filter(Boolean).join('\n'))) return;
>>>>>>> Stashed changes
  const itens = linhas.map((l) => ({
    id: l.p.id, produto: l.p.nome, lista: l.p.lista || '', lote: l.semLote ? '' : l.lote, semLote: !!l.semLote, foraDoSistema: !!l.extra,
    sistema: l.sistema, contado: l.contado, dif: l.dif,
  }));
<<<<<<< Updated upstream
  const dados = {
    data: hoje(), classe: estoque.classe, lista: estoque.lista || '', itens,
    lotes: linhas.length, contados: contadas.length, comDiferenca: contadas.filter((l) => l.dif).length,
  };
  try {
    await db.definir(COL_CONT, chaveContagem(), dados);
    toast('Contagem salva', 'ok');
  } catch (e) {
    toast(mensagemErro(e), 'erro');
  }
=======
  finalizando = true;
  clearTimeout(timerSalvar);
  timerSalvar = null;
  pararContagens?.(); // senão a própria finalização avisa "finalizada em outro computador"
  pararContagens = null;
  const ok = await salvarAndamento({ status: 'finalizada', itens, finalizadaEm: agoraLocal() });
  if (!ok) { finalizando = false; toast(`Contagem ${contagemEstado}`, 'erro'); return; }
  try { await pararSessao(); } catch (e) { toast(mensagemErro(e), 'erro'); }
  contagem = { ...VAZIA, valores: {}, base: {}, extras: [], sistema: {}, sujas: [] };
  guardarContagem();
  finalizando = false;
  toast('Contagem finalizada', 'ok');
  abaVoltar(corpo, botoes);
>>>>>>> Stashed changes
}

async function dialogoHistorico(abrir) {
  const corpo = html('<div class="ctrl-historico"><div class="vazio">Carregando…</div></div>');
  const { fechar } = abrirDialogo('Contagens finalizadas', corpo);
  try {
    const lista = (await db.listar(COL_CONT, { ordem: 'data', limite: 30 })).filter((c) => situacaoContagem(c) === 'finalizada');
    if (!lista.length) { corpo.innerHTML = '<div class="vazio">Nenhuma contagem finalizada ainda.</div>'; return; }
    corpo.innerHTML = `<table class="mini-tabela compacta"><tbody>${lista.map((c) => `<tr data-id="${esc(c.id)}">
      <td><b>${esc(fmtData(c.data))}</b><small>${esc(tituloContagem(c))} · ${esc(c.atualizadoPorNome || '')}</small></td>
      <td class="num">${fmtNum(Number(c.contados) || 0, 0)}/${fmtNum(Number(c.lotes) || 0, 0)} lotes<small class="${c.comDiferenca ? 'ctrl-dif' : ''}">${fmtNum(Number(c.comDiferenca) || 0, 0)} com diferença</small></td></tr>`).join('')}</tbody></table>`;
    $$('tr[data-id]', corpo).forEach((tr) => {
      tr.onclick = () => {
        const c = lista.find((x) => x.id === tr.dataset.id);
        const difs = c.itens.filter((i) => i.dif);
        corpo.innerHTML = `<p class="mudo pequeno">Começou em ${esc(fmtData(c.data))} · ${esc(tituloContagem(c))} · finalizada por ${esc(c.atualizadoPorNome || '')} em ${esc(fmtDataHora(c.finalizadaEm || c.atualizadoLocal || ''))}</p>
          <p><b>${difs.length}</b> lote(s) com diferença de ${fmtNum(Number(c.contados) || 0, 0)} contado(s).</p>
          <p><button type="button" class="btn" data-reabrir>${icone('pencil')} Reabrir para editar</button></p>
          ${difs.length ? `<table class="mini-tabela compacta"><thead><tr><th>Produto</th><th>Lote</th><th class="num">Sistema</th><th class="num">Contado</th><th class="num">Dif.</th></tr></thead>
          <tbody>${difs.map((i) => `<tr><td>${esc(i.produto)}</td><td>${i.semLote || !i.lote ? 'sem lote' : esc(i.lote)}</td><td class="num">${fmtNum(i.sistema, 3)}</td>
            <td class="num">${fmtNum(i.contado, 3)}</td><td class="num ctrl-dif">${i.dif > 0 ? '+' : ''}${fmtNum(i.dif, 3)}</td></tr>`).join('')}</tbody></table>` : ''}`;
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

// ---------- CSV ----------
function baixarCSV(nome, linhas) {
  // Texto que começa com = + - @ vira fórmula no Excel: vai com ' na frente (números ficam como estão)
  const cel = (s) => { const t = typeof s === 'string' && /^[=+\-@\t\r]/.test(s) ? `'${s}` : String(s ?? ''); return `"${t.replace(/"/g, '""')}"`; };
  const blob = new Blob(['﻿' + linhas.map((l) => l.map(cel).join(';')).join('\r\n')], { type: 'text/csv;charset=utf-8' });
  const a = html(`<a download="${esc(nome)}.csv"></a>`);
  a.href = URL.createObjectURL(blob);
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 10_000);
}

iniciar({
  atual: 'controlados',
  modulos: ['controlados'],
  titulo: 'os Controlados',
  montar: async (main) => {
    window.addEventListener('hashchange', () => { window.scrollTo(0, 0); pagina(main); });
    pagina(main);
  },
});
