// DRE da farmácia: resultado do mês (receita, CMV e despesas pelo vencimento) e, lado a lado, o fluxo de caixa (o que
// entrou e o que foi pago) e a posição do crediário. A receita tem dois modos: "recebida" (padrão: à vista + crediário
// recebido no mês) e "vendida" (tudo o que foi vendido, mesmo o que ainda vai ser recebido). Os números vêm do Trier pela ponte (rota /dre); a linha de cada despesa
// segue o tipo do Trier, a não ser que o administrador a classifique (coleção dre_regras). Lançamentos que não estão
// no sistema (ex.: taxa de cartão) entram à mão (coleção dre_ajustes). Só administradores.
// Endereços: dre.html (#mes=AAAA-MM) · #aba=painel&meses=6|12 · #aba=ano&ano=AAAA · #aba=classificar
import { db } from '../../js/db.js';
import { NOME_FARMACIA, NOME_APP } from '../../js/config.js';
import { ehAdmin } from '../../js/perm.js';
import { $, $$, esc, html, icone, fmtData, fmtMoeda, fmtNum, hoje, toast, mensagemErro, normalizar, abrirDialogo } from '../../js/util.js';
import { iniciar, api as apiPonte, telaErro } from './comum.js';

const api = (caminho) => apiPonte(caminho, 'dre');
const COL_REGRAS = 'dre_regras';
const COL_AJUSTES = 'dre_ajustes';

// Linhas onde uma despesa pode cair. tipos = tipos de despesa do Trier (cadtdesp) que caem nela por padrão.
const CLASSES = [
  { id: 'impostos', nome: 'Impostos sobre vendas', tipos: [7] },
  { id: 'pessoal', nome: 'Pessoal', tipos: [1] },
  { id: 'ocupacao', nome: 'Ocupação (aluguel, energia, água)', tipos: [12] },
  { id: 'operacionais', nome: 'Despesas operacionais', tipos: [3, 11] },
  { id: 'servicos', nome: 'Serviços e sistemas', tipos: [2, 4] },
  { id: 'marketing', nome: 'Marketing', tipos: [10] },
  { id: 'taxas', nome: 'Taxas de cartão e bancárias', tipos: [6] },
  { id: 'outras', nome: 'Outras despesas', tipos: [9] },
  { id: 'financeiras', nome: 'Despesas financeiras e juros', tipos: [] },
  { id: 'prolabore', nome: 'Pró-labore', tipos: [] },
  { id: 'fora', nome: 'Não entra no DRE (retirada, investimento, empréstimo)', tipos: [] },
];
const NOME_CLASSE = Object.fromEntries(CLASSES.map((c) => [c.id, c.nome]));
const PADRAO_TIPO = Object.fromEntries(CLASSES.flatMap((c) => c.tipos.map((t) => [t, c.id])));
// Lançamentos manuais podem ir em qualquer despesa ou em "outras receitas"
const LINHAS_AJUSTE = [{ id: 'outrasReceitas', nome: 'Outras receitas (bonificação, verba etc.)' }, ...CLASSES.filter((c) => c.id !== 'fora')];
NOME_CLASSE.outrasReceitas = 'Outras receitas';

// Receita recebida (à vista + crediário recebido) ou vendida; a escolha fica lembrada neste navegador
const CHAVE_MODO = 'farmarotina-dre-receita';
let modo = 'recebida';
try { if (localStorage.getItem(CHAVE_MODO) === 'vendida') modo = 'vendida'; } catch { /* sem armazenamento: fica o padrão */ }
const recebida = () => modo === 'recebida';
const CAT_CREDIARIO = 66; // categoria "Recebimento crediário" do financeiro do Trier

// Estrutura do DRE: linha (valor positivo; sinal −1 subtrai) ou total calculado. Só o começo muda com o modo da receita:
// na recebida não há linha de devoluções, porque o à vista do Trier já vem sem elas.
const INICIO = {
  recebida: [
    { id: 'aVista', nome: '(+) Vendas à vista' },
    { id: 'credRecebido', nome: '(+) Crediário recebido' },
    { id: 'receita', nome: '= Receita recebida', total: true },
  ],
  vendida: [
    { id: 'receita', nome: 'Receita bruta de vendas' },
    { id: 'devolucoes', nome: '(−) Devoluções de clientes', sinal: -1 },
  ],
};
const RESTO = [
  { id: 'impostos', nome: '(−) Impostos sobre vendas', sinal: -1 },
  { id: 'receitaLiquida', nome: '= Receita líquida', total: true },
  { id: 'cmv', nome: '(−) Custo das mercadorias vendidas (CMV)', sinal: -1 },
  { id: 'lucroBruto', nome: '= Lucro bruto', total: true },
  ...['pessoal', 'ocupacao', 'operacionais', 'servicos', 'marketing', 'taxas', 'outras'].map((id) => ({ id, nome: `(−) ${NOME_CLASSE[id]}`, sinal: -1 })),
  { id: 'resultadoOperacional', nome: '= Resultado operacional', total: true },
  { id: 'outrasReceitas', nome: '(+) Outras receitas' },
  { id: 'financeiras', nome: `(−) ${NOME_CLASSE.financeiras}`, sinal: -1 },
  { id: 'prolabore', nome: '(−) Pró-labore', sinal: -1 },
  { id: 'lucroLiquido', nome: '= Lucro líquido', total: true },
];
const estrutura = () => [...INICIO[modo], ...RESTO];

const cent = (n) => Math.round((Number(n) || 0) * 100) / 100;
const moeda = (n) => fmtMoeda(cent(n));
const pct = (n) => (Number.isFinite(n) ? `${fmtNum(n, 1)}%` : '—');
const numero = (s) => {
  let t = String(s ?? '').trim();
  if (t.includes(',')) t = t.replace(/\./g, '').replace(',', '.');
  const n = Number(t);
  return Number.isFinite(n) ? n : 0;
};
const MESES = ['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez'];
const MESES_LONGOS = ['janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro'];
const nomeMes = (m, longo = false) => `${(longo ? MESES_LONGOS : MESES)[Number(m.slice(5)) - 1]}${longo ? ' de ' : '/'}${longo ? m.slice(0, 4) : m.slice(2, 4)}`;
const somarMeses = (m, n) => {
  const t = Number(m.slice(0, 4)) * 12 + Number(m.slice(5)) - 1 + n;
  return `${Math.floor(t / 12)}-${String((t % 12) + 1).padStart(2, '0')}`;
};
const mesAtual = () => hoje().slice(0, 7);

// ---------- classificação das despesas ----------
// Descrição sem números, datas e pontuação: "ALUGUEL 09/2026" e "Aluguel 10/2026" viram a mesma regra
const normDesc = (s) => normalizar(s).toUpperCase().replace(/[^A-Z ]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 80);
const chaveFornecedor = (d) => `f${d.fornecedorId ?? 0}`;
const chaveDescricao = (d) => `${chaveFornecedor(d)}|${normDesc(d.obs) || '-'}`;

let regras = new Map();
let ajustesCache = new Map(); // ano → lista
let avisoRegras = '';

async function carregarRegras() {
  try {
    const lista = await db.listar(COL_REGRAS, { ordem: 'criadoLocal', limite: 2000 });
    regras = new Map(lista.map((r) => [r.id, r]));
    avisoRegras = '';
  } catch (e) {
    console.error(e);
    avisoRegras = `Não consegui ler as classificações salvas (${mensagemErro(e)}). Confira se as regras do Firestore foram publicadas.`;
  }
}

// Guarda a promessa (e não a lista) para o mês e o mês anterior do mesmo ano não lerem duas vezes
function ajustesDoAno(ano) {
  if (!ajustesCache.has(ano)) {
    ajustesCache.set(ano, db.listar(COL_AJUSTES, { ordem: 'mes', de: `${ano}-01`, ate: `${ano}-12`, desc: false, limite: 1000 }).catch((e) => {
      console.error(e);
      ajustesCache.delete(ano);
      avisoRegras ||= `Não consegui ler os lançamentos manuais (${mensagemErro(e)}). Confira se as regras do Firestore foram publicadas.`;
      return [];
    }));
  }
  return ajustesCache.get(ano);
}

function classe(d) {
  const porDesc = regras.get(chaveDescricao(d));
  if (porDesc) return { linha: porDesc.linha, origem: 'descricao' };
  const porForn = regras.get(chaveFornecedor(d));
  if (porForn) return { linha: porForn.linha, origem: 'fornecedor' };
  return { linha: PADRAO_TIPO[d.tipo] || 'outras', origem: 'padrao' };
}

// ---------- dados da ponte ----------
const cacheDados = new Map();
async function dados(de, ate) {
  const ch = `${de}_${ate}`;
  if (!cacheDados.has(ch)) cacheDados.set(ch, api(`/dre?de=${de}&ate=${ate}`).catch((e) => { cacheDados.delete(ch); throw e; }));
  return cacheDados.get(ch);
}

// Calcula o DRE e o caixa de um mês a partir da resposta da ponte e dos lançamentos manuais
function calcular(r, mes, ajustes) {
  const v = r.vendas.find((x) => x.mes === mes) || { notas: 0, bruto: 0, liquido: 0, devolucoes: 0 };
  const c = r.cmv.find((x) => x.mes === mes) || { valor: 0, itens: 0, ultimaCompra: 0, custoAtual: 0, semCusto: 0 };
  const ids = [...INICIO.recebida, ...INICIO.vendida, ...RESTO].map((e) => e.id);
  const val = Object.fromEntries(ids.map((id) => [id, 0]));
  const itens = Object.fromEntries([...ids, 'fora'].map((id) => [id, []]));
  val.fora = 0;
  const entradas = r.entradas.filter((e) => e.mes === mes);
  const somaEntradas = (f) => entradas.filter(f).reduce((s, e) => s + e.valor, 0);
  val.credRecebido = somaEntradas((e) => e.id === CAT_CREDIARIO);
  // Entrada não operacional (ex.: empréstimo) não é receita: aparece só no caixa
  val.aVista = somaEntradas((e) => e.id !== CAT_CREDIARIO && e.operacional !== false);
  val.receita = recebida() ? val.aVista + val.credRecebido : v.liquido;
  val.devolucoes = recebida() ? 0 : v.devolucoes;
  val.cmv = c.valor;
  for (const d of r.despesas) {
    if (d.vencimento?.slice(0, 7) !== mes) continue;
    const { linha, origem } = classe(d);
    val[linha] += d.valor;
    itens[linha].push({ ...d, origem });
  }
  for (const a of ajustes.filter((x) => x.mes === mes)) {
    val[a.linha] = (val[a.linha] || 0) + a.valor;
    (itens[a.linha] ||= []).push({ ajuste: true, ...a });
  }
  val.receitaLiquida = val.receita - val.devolucoes - val.impostos;
  val.lucroBruto = val.receitaLiquida - val.cmv;
  val.resultadoOperacional = val.lucroBruto - ['pessoal', 'ocupacao', 'operacionais', 'servicos', 'marketing', 'taxas', 'outras'].reduce((s, id) => s + val[id], 0);
  val.lucroLiquido = val.resultadoOperacional + val.outrasReceitas - val.financeiras - val.prolabore;
  for (const k of Object.keys(val)) val[k] = cent(val[k]);

  // Caixa: entradas baixadas no financeiro do Trier; saídas pelo dia do pagamento
  const fornecedores = r.fornecedores.find((f) => f.mes === mes) || { valor: 0, titulos: 0 };
  const pagas = {};
  const pagasItens = {};
  for (const d of r.despesas) {
    if (d.pagamento?.slice(0, 7) !== mes) continue;
    const { linha, origem } = classe(d);
    pagas[linha] = (pagas[linha] || 0) + (d.pago || 0);
    (pagasItens[linha] ||= []).push({ ...d, origem });
  }
  const totalEntradas = cent(entradas.reduce((s, e) => s + e.valor, 0));
  const totalPagas = cent(Object.values(pagas).reduce((s, x) => s + x, 0));
  const caixa = { entradas, totalEntradas, fornecedores, pagas, pagasItens, totalPagas, saldo: cent(totalEntradas - fornecedores.valor - totalPagas) };
  const pendentes = r.despesas.filter((d) => d.vencimento?.slice(0, 7) === mes && d.tipo === 9 && classe(d).origem === 'padrao').length;
  const vendidoCrediario = r.crediario?.meses.find((x) => x.mes === mes)?.vendido || 0;
  return { mes, val, itens, vendas: v, cmv: c, caixa, pendentes, vendidoCrediario };
}

// ---------- página ----------
const ABAS = [
  { id: 'mes', rot: 'Mês', icone: 'calendar-month' },
  { id: 'painel', rot: 'Painel', icone: 'chart-line' },
  { id: 'ano', rot: 'Ano', icone: 'calendar-stats' },
  { id: 'classificar', rot: 'Classificar despesas', icone: 'tags' },
];

async function pagina(main) {
  const q = new URLSearchParams(location.hash.slice(1));
  const aba = ABAS.some((a) => a.id === q.get('aba')) ? q.get('aba') : 'mes';
  for (const g of graficos.splice(0)) g.destroy();
  main.innerHTML = '';
  if (!ehAdmin()) {
    main.append(html(`<div class="pagina"><div class="alerta atencao">${icone('lock')}<span>O DRE é só para administradores.</span></div></div>`));
    return;
  }
  main.append(html(`<div class="pagina dre">
    <div class="pagina-topo">
      <h1>${icone('report-money')} DRE</h1>
      <div class="botoes dre-botoes"></div>
    </div>
    <div class="seg abas dre-abas" role="tablist">${ABAS.map((a) => `<label><input type="radio" name="dre-aba" value="${a.id}" ${a.id === aba ? 'checked' : ''}>
      <span>${icone(a.icone)} ${esc(a.rot)}</span></label>`).join('')}</div>
    ${aba === 'classificar' ? '' : `<div class="dre-modo"><span class="mudo">Receita:</span><div class="seg">
      <label title="À vista + crediário recebido no mês"><input type="radio" name="dre-modo" value="recebida" ${recebida() ? 'checked' : ''}><span>Recebida</span></label>
      <label title="Tudo o que foi vendido no mês, inclusive no crediário"><input type="radio" name="dre-modo" value="vendida" ${recebida() ? '' : 'checked'}><span>Vendida</span></label></div></div>`}
    <div class="dre-corpo"><div class="vazio">${icone('loader-2 girar')} Lendo o sistema…</div></div>
  </div>`));
  $$('input[name="dre-aba"]', main).forEach((r) => {
    r.onchange = () => { location.hash = r.value === 'mes' ? '' : `aba=${r.value}`; };
  });
  $$('input[name="dre-modo"]', main).forEach((r) => {
    r.onchange = () => {
      modo = r.value;
      try { localStorage.setItem(CHAVE_MODO, modo); } catch { /* sem armazenamento: vale só agora */ }
      recarregar();
    };
  });
  const corpo = $('.dre-corpo', main);
  const botoes = $('.dre-botoes', main);
  try {
    if (!regras.size && !avisoRegras) await carregarRegras();
    if (aba === 'painel') await abaPainel(corpo, botoes, Number(q.get('meses')) === 6 ? 6 : 12);
    else if (aba === 'ano') await abaAno(corpo, botoes, Number(q.get('ano')) || Number(mesAtual().slice(0, 4)));
    else if (aba === 'classificar') await abaClassificar(corpo);
    else await abaMes(corpo, botoes, /^\d{4}-\d{2}$/.test(q.get('mes') || '') ? q.get('mes') : somarMeses(mesAtual(), -1));
  } catch (e) {
    console.error(e);
    corpo.innerHTML = telaErro(e);
  }
}

const avisoTopo = () => (avisoRegras ? `<div class="alerta atencao">${icone('alert-triangle')}<span>${esc(avisoRegras)}</span></div>` : '');
const classeValor = (n) => (n < 0 ? 'negativo' : '');

const notaReceita = () => (recebida()
  ? 'Receita = à vista + crediário recebido no mês (com juros). O CMV é de tudo o que saiu da loja no mês, inclusive o vendido no crediário.'
  : 'Receita = tudo o que foi vendido no mês, inclusive o crediário que ainda vai ser recebido.');

// ---------- aba Mês ----------
async function abaMes(corpo, botoes, mes) {
  const anterior = somarMeses(mes, -1);
  const [r, ajA, ajB] = await Promise.all([dados(anterior, mes), ajustesDoAno(anterior.slice(0, 4)), ajustesDoAno(mes.slice(0, 4))]);
  const ajustes = [...new Map([...ajA, ...ajB].map((x) => [x.id, x])).values()];
  const m = calcular(r, mes, ajustes);
  const a = calcular(r, anterior, ajustes);
  const base = m.val.receitaLiquida;
  const parcial = mes >= mesAtual();

  const seguinte = somarMeses(mes, 1);
  botoes.innerHTML = `<div class="dre-navmes">
      <a class="btn icone" href="#mes=${anterior}" title="${esc(nomeMes(anterior, true))}" aria-label="Mês anterior">${icone('chevron-left')}</a>
      <input type="month" class="dre-mes" value="${mes}" max="${mesAtual()}" aria-label="Mês">
      ${seguinte <= mesAtual() ? `<a class="btn icone" href="#mes=${seguinte}" title="${esc(nomeMes(seguinte, true))}" aria-label="Próximo mês">${icone('chevron-right')}</a>`
    : `<button type="button" class="btn icone" disabled aria-label="Próximo mês">${icone('chevron-right')}</button>`}
    </div>
    <button type="button" class="btn" data-csv title="Planilha (CSV)">${icone('file-spreadsheet')}<span class="some-celular"> CSV</span></button>
    <button type="button" class="btn" data-imprimir title="Imprimir">${icone('printer')}<span class="some-celular"> Imprimir</span></button>`;
  $('.dre-mes', botoes).onchange = (e) => { if (e.target.value) location.hash = `mes=${e.target.value}`; };
  $('[data-imprimir]', botoes).onclick = () => window.print();
  $('[data-csv]', botoes).onclick = () => baixarCSV(`dre_${mes}`, [
    [`Receita ${modo}`], ['Linha', nomeMes(mes, true), '% receita líquida', nomeMes(anterior, true)],
    ...estrutura().map((e) => [e.nome, fmtNum(m.val[e.id]), base ? fmtNum(m.val[e.id] / base * 100, 1) : '', fmtNum(a.val[e.id])]),
    ['Não entra no DRE', fmtNum(m.val.fora), '', fmtNum(a.val.fora)],
    [], ['Fluxo de caixa', nomeMes(mes, true)],
    ...m.caixa.entradas.map((e) => [`(+) ${e.nome}`, fmtNum(e.valor)]),
    ['(−) Fornecedores de mercadoria', fmtNum(m.caixa.fornecedores.valor)],
    ...Object.entries(m.caixa.pagas).map(([l, v]) => [`(−) ${NOME_CLASSE[l]}`, fmtNum(v)]),
    ['= Saldo do mês', fmtNum(m.caixa.saldo)],
    ...csvCrediario(r, m),
  ]);

  const c = m.cmv;
  const variacao = (atual, ant) => (ant ? `${atual >= ant ? '▲' : '▼'} ${fmtNum(Math.abs((atual - ant) / Math.abs(ant)) * 100, 0)}%` : '');
  const linhaDre = (e) => {
    const v = m.val[e.id];
    const temItens = !e.total && (m.itens[e.id] || []).length;
    const sub = e.id === 'receita' && !recebida() && m.vendas.bruto > v
      ? `<small class="mudo">${fmtNum(m.vendas.notas, 0)} vendas · preço cheio ${moeda(m.vendas.bruto)} (desconto médio ${pct((1 - v / m.vendas.bruto) * 100)})</small>`
      : e.id === 'cmv' && c.itens ? `<small class="mudo">${pct(base ? v / base * 100 : NaN)} da receita líquida</small>` : '';
    return `<tr class="${e.total ? 'dre-total' : ''} ${temItens ? 'dre-abre' : ''}" ${temItens ? `data-linha="${e.id}"` : ''}>
      <td>${temItens ? icone('chevron-right') : ''}${esc(e.nome)}${sub}</td>
      <td class="num ${e.total ? classeValor(v) : ''}">${moeda(v)}</td>
      <td class="num mudo">${base ? pct(v / base * 100) : '—'}</td>
      <td class="num some-celular mudo">${moeda(a.val[e.id])}<small>${e.total ? variacao(v, a.val[e.id]) : ''}</small></td></tr>
      ${temItens ? `<tr class="dre-itens" data-itens="${e.id}" hidden><td colspan="4">${tabelaItens(m.itens[e.id], 'valor', 'vencimento')}</td></tr>` : ''}`;
  };
  const linhaCaixa = (rot, v, { total = false, linha = '' } = {}) => `<tr class="${total ? 'dre-total' : ''} ${linha ? 'dre-abre' : ''}" ${linha ? `data-linha="cx-${linha}"` : ''}>
      <td>${linha ? icone('chevron-right') : ''}${esc(rot)}</td><td class="num ${total ? classeValor(v) : ''}">${moeda(v)}</td></tr>
      ${linha ? `<tr class="dre-itens" data-itens="cx-${linha}" hidden><td colspan="2">${tabelaItens(m.caixa.pagasItens[linha], 'pago', 'pagamento')}</td></tr>` : ''}`;

  corpo.innerHTML = `${avisoTopo()}
    <p class="mudo dre-titulo-mes">${esc(NOME_FARMACIA || NOME_APP)} · <b>${esc(nomeMes(mes, true))}</b>${parcial ? ' · <span class="selo-texto atencao">mês em andamento</span>' : ''}</p>
    ${m.pendentes ? `<div class="alerta info">${icone('tags')}<span>${m.pendentes} ${m.pendentes === 1 ? 'despesa' : 'despesas'} do tipo "Despesas diversas" ainda ${m.pendentes === 1 ? 'está' : 'estão'} em "Outras despesas".</span>
      <a class="btn pequeno" href="#aba=classificar">Classificar</a></div>` : ''}
    <div class="metricas dre-metricas">
      <div class="metrica"><div class="metrica-rotulo">Receita líquida</div><div class="metrica-valor">${moeda(base)}</div>
        <div class="mudo pequeno">${recebida() ? 'do que foi recebido' : 'do que foi vendido'}</div></div>
      <div class="metrica"><div class="metrica-rotulo">Lucro bruto</div><div class="metrica-valor">${moeda(m.val.lucroBruto)}</div>
        <div class="mudo pequeno">margem ${base ? pct(m.val.lucroBruto / base * 100) : '—'}</div></div>
      <div class="metrica ${m.val.lucroLiquido < 0 ? 'perigo' : 'destaque'}"><div class="metrica-rotulo">Lucro líquido</div><div class="metrica-valor">${moeda(m.val.lucroLiquido)}</div>
        <div class="mudo pequeno">${base ? pct(m.val.lucroLiquido / base * 100) : '—'} da receita</div></div>
      <div class="metrica ${m.caixa.saldo < 0 ? 'perigo' : ''}"><div class="metrica-rotulo">Saldo do caixa</div><div class="metrica-valor">${moeda(m.caixa.saldo)}</div>
        <div class="mudo pequeno">entradas − pagamentos</div></div>
    </div>
    <div class="dre-grade">
      <section class="cartao dre-cartao">
        <h2>${icone('report-money')} Resultado (receita ${modo})</h2>
        <p class="mudo pequeno">${notaReceita()} Despesas pelo vencimento.</p>
        <table class="mini-tabela dre-tabela"><thead><tr><th>Linha</th><th class="num">${esc(nomeMes(mes))}</th><th class="num">%</th><th class="num some-celular">${esc(nomeMes(anterior))}</th></tr></thead>
          <tbody>${estrutura().map(linhaDre).join('')}</tbody></table>
        ${m.val.fora ? `<p class="mudo pequeno">Fora do DRE (retiradas, investimentos, empréstimos): <b>${moeda(m.val.fora)}</b>
          <button type="button" class="btn pequeno" data-ver-fora>Ver</button></p>
          <div data-fora hidden>${tabelaItens(m.itens.fora, 'valor', 'vencimento')}</div>` : ''}
      </section>
      <div class="dre-coluna">
      <section class="cartao dre-cartao">
        <h2>${icone('cash')} Fluxo de caixa</h2>
        <p class="mudo pequeno">O que entrou e o que foi pago no mês.</p>
        <table class="mini-tabela dre-tabela"><thead><tr><th>Movimento</th><th class="num">${esc(nomeMes(mes))}</th></tr></thead>
          <tbody>
            ${m.caixa.entradas.map((e) => linhaCaixa(`(+) ${e.nome}`, e.valor)).join('') || linhaCaixa('(+) Entradas', 0)}
            ${linhaCaixa('= Total de entradas', m.caixa.totalEntradas, { total: true })}
            ${linhaCaixa(`(−) Fornecedores de mercadoria (${m.caixa.fornecedores.titulos} títulos)`, m.caixa.fornecedores.valor)}
            ${CLASSES.filter((cl) => m.caixa.pagas[cl.id]).map((cl) => linhaCaixa(`(−) ${cl.nome}`, m.caixa.pagas[cl.id], { linha: cl.id })).join('')}
            ${linhaCaixa('= Saldo do mês', m.caixa.saldo, { total: true })}
          </tbody></table>
        <p class="mudo pequeno">Lançamentos manuais entram só no resultado.</p>
      </section>
      ${quadroCrediario(r, m)}
      </div>
    </div>
    <p class="mudo pequeno dre-nota">${icone('info-circle')} CMV pelo custo médio do mês no Trier${c.ultimaCompra ? `; ${fmtNum(c.ultimaCompra, 0)} de ${fmtNum(c.itens, 0)} itens vendidos usaram o custo da última compra antes da venda` : ''}${c.custoAtual ? `, ${fmtNum(c.custoAtual, 0)} o custo de aquisição atual` : ''}${c.semCusto ? ` e ${fmtNum(c.semCusto, 0)} ficaram sem custo` : ''}.
      Taxas de cartão não ficam no sistema: lance à mão abaixo.</p>
    <section class="cartao dre-ajustes">
      <div class="dre-ajustes-topo"><h2>${icone('pencil-plus')} Lançamentos manuais de ${esc(nomeMes(mes, true))}</h2>
        <button type="button" class="btn" data-novo-ajuste>${icone('plus')} Adicionar</button></div>
      ${ajustes.filter((x) => x.mes === mes).length ? `<table class="mini-tabela"><tbody>${ajustes.filter((x) => x.mes === mes).map((x) => `<tr>
        <td>${esc(x.descricao)}<small class="mudo">${esc(NOME_CLASSE[x.linha] || x.linha)}</small></td><td class="num">${moeda(x.valor)}</td>
        <td class="num"><button type="button" class="btn pequeno" data-apagar-ajuste="${esc(x.id)}" title="Apagar">${icone('trash')}</button></td></tr>`).join('')}</tbody></table>`
    : '<p class="mudo pequeno">Nenhum. Use para taxas de cartão, pró-labore pago por fora, bonificações etc.</p>'}
    </section>`;

  $$('tr.dre-abre', corpo).forEach((tr) => {
    tr.onclick = () => {
      const alvo = $(`[data-itens="${tr.dataset.linha}"]`, corpo);
      alvo.hidden = !alvo.hidden;
      tr.classList.toggle('aberta', !alvo.hidden);
    };
  });
  const verFora = $('[data-ver-fora]', corpo);
  if (verFora) verFora.onclick = () => { const f = $('[data-fora]', corpo); f.hidden = !f.hidden; };
  ligarReclassificar(corpo, r.despesas);
  $('[data-novo-ajuste]', corpo).onclick = () => novoAjuste(mes);
  $$('[data-apagar-ajuste]', corpo).forEach((b) => {
    b.onclick = async () => {
      if (!confirm('Apagar este lançamento manual?')) return;
      try {
        await db.apagar(COL_AJUSTES, b.dataset.apagarAjuste);
        ajustesCache.delete(mes.slice(0, 4));
        toast('Lançamento apagado');
        recarregar();
      } catch (e) { toast(mensagemErro(e), 'erro'); }
    };
  });
}

// ---------- quadro do crediário ----------
const FAIXAS = [['ate30', 'Até 30 dias'], ['ate90', '31 a 90 dias'], ['ate365', '91 dias a 1 ano'], ['mais365', 'Mais de 1 ano']];
const faixa = (r, id) => r.crediario.faixas.find((f) => f.faixa === id)?.valor || 0;

function quadroCrediario(r, m) {
  const titulo = `<h2>${icone('wallet')} Crediário</h2>`;
  if (!r.crediario) {
    return `<section class="cartao dre-cartao">${titulo}<p class="mudo pequeno">A ponte deste computador ainda não tem esta informação: ela aparece quando a ponte se atualizar para a versão 2.6.</p></section>`;
  }
  const { atraso } = r.crediario;
  const dif = cent(m.vendidoCrediario - m.val.credRecebido);
  const linha = (rot, v, cls = '') => `<tr class="${cls}"><td>${esc(rot)}</td><td class="num">${moeda(v)}</td></tr>`;
  return `<section class="cartao dre-cartao">${titulo}
    <table class="mini-tabela dre-tabela"><thead><tr><th>No mês</th><th class="num">${esc(nomeMes(m.mes))}</th></tr></thead><tbody>
      ${linha('Vendido no crediário', m.vendidoCrediario)}
      ${linha('Recebido do crediário (com juros)', m.val.credRecebido)}
      ${linha(dif >= 0 ? '= Vendido a mais do que recebido' : '= Recebido a mais do que vendido', Math.abs(dif), 'dre-total')}</tbody></table>
    <table class="mini-tabela dre-tabela"><thead><tr><th>Posição de hoje</th><th class="num">${fmtData(hoje())}</th></tr></thead><tbody>
      ${linha('A vencer (receita futura)', faixa(r, 'aVencer'))}
      <tr class="dre-total"><td>Em atraso<small class="mudo">${fmtNum(atraso.clientes, 0)} clientes</small></td>
        <td class="num negativo">${moeda(atraso.valor)}<small>${moeda(atraso.comJuros)} com juros</small></td></tr>
      ${FAIXAS.map(([id, rot]) => linha(rot, faixa(r, id), 'dre-faixa')).join('')}</tbody></table>
    <p class="mudo pequeno">O atraso não entra no resultado. <a href="crediario.html#aba=atrasados">Ver os clientes em atraso</a></p>
  </section>`;
}

function csvCrediario(r, m) {
  if (!r.crediario) return [];
  return [[], ['Crediário', nomeMes(m.mes, true)], ['Vendido no crediário', fmtNum(m.vendidoCrediario)], ['Recebido do crediário', fmtNum(m.val.credRecebido)],
    [], ['Crediário hoje', fmtData(hoje())], ['A vencer', fmtNum(faixa(r, 'aVencer'))], ['Em atraso', fmtNum(r.crediario.atraso.valor)],
    ['Em atraso com juros', fmtNum(r.crediario.atraso.comJuros)], ...FAIXAS.map(([id, rot]) => [`Em atraso: ${rot}`, fmtNum(faixa(r, id))])];
}

function tabelaItens(lista = [], campoValor, campoData) {
  if (!lista.length) return '<p class="mudo pequeno">Nada.</p>';
  return `<table class="mini-tabela compacta"><tbody>${lista.map((d) => (d.ajuste
    ? `<tr><td>${icone('pencil')} ${esc(d.descricao)}<small class="mudo">lançamento manual</small></td><td class="num">${moeda(d.valor)}</td><td></td></tr>`
    : `<tr><td>${esc(d.fornecedor || 'Sem fornecedor')}${d.obs ? ` · ${esc(d.obs)}` : ''}
        <small class="mudo">${fmtData(d[campoData])} · ${esc(d.tipoNome || 'sem tipo')}${d.origem !== 'padrao' ? ' · classificada' : ''}</small></td>
      <td class="num">${moeda(d[campoValor])}</td>
      <td class="num"><button type="button" class="btn pequeno" data-reclassificar="${esc(d.id)}" title="Mudar a linha">${icone('tags')}</button></td></tr>`)).join('')}</tbody></table>`;
}

function ligarReclassificar(raiz, despesas) {
  $$('[data-reclassificar]', raiz).forEach((b) => {
    b.onclick = (e) => {
      e.stopPropagation();
      const d = despesas.find((x) => x.id === b.dataset.reclassificar);
      if (d) dialogoClassificar(d);
    };
  });
}

function novoAjuste(mes) {
  const form = html(`<form class="grade">
    <div class="campo"><label class="rotulo">Linha do DRE</label><select name="linha">${LINHAS_AJUSTE.map((l) => `<option value="${l.id}" ${l.id === 'taxas' ? 'selected' : ''}>${esc(l.nome)}</option>`).join('')}</select></div>
    <div class="campo"><label class="rotulo">Descrição</label><input name="descricao" required placeholder="Ex.: taxas da maquininha"></div>
    <div class="campo"><label class="rotulo">Valor (R$)</label><input name="valor" inputmode="decimal" required placeholder="0,00"></div>
    <div class="acoes"><button type="submit" class="btn pri">${icone('check')} Salvar</button></div>
  </form>`);
  const { fechar } = abrirDialogo(`Lançamento manual · ${nomeMes(mes, true)}`, form);
  form.onsubmit = async (e) => {
    e.preventDefault();
    const valor = cent(numero(form.valor.value));
    if (!(valor > 0)) { toast('Informe um valor maior que zero.', 'erro'); return; }
    try {
      await db.criar(COL_AJUSTES, { mes, linha: form.linha.value, descricao: form.descricao.value.trim(), valor });
      ajustesCache.delete(mes.slice(0, 4));
      fechar();
      toast('Lançamento salvo');
      recarregar();
    } catch (err) { toast(mensagemErro(err), 'erro'); }
  };
}

// Escolhe a linha de uma despesa e grava a regra: só para a descrição ou para todo o fornecedor
function dialogoClassificar(d, aoSalvar = recarregar) {
  const atual = classe(d);
  const desc = normDesc(d.obs);
  const temRegra = atual.origem !== 'padrao';
  const form = html(`<form class="grade dre-classificar-form">
    <p class="mudo">${esc(d.fornecedor || 'Sem fornecedor')}${d.obs ? ` · ${esc(d.obs)}` : ''}<br>Tipo no Trier: <b>${esc(d.tipoNome || '—')}</b> · padrão: ${esc(NOME_CLASSE[PADRAO_TIPO[d.tipo] || 'outras'])}</p>
    <div class="campo"><label class="rotulo">Linha do DRE</label><select name="linha">${CLASSES.map((c) => `<option value="${c.id}" ${c.id === atual.linha ? 'selected' : ''}>${esc(c.nome)}</option>`).join('')}</select></div>
    <div class="campo"><label class="rotulo">Aplicar a</label><select name="alcance">
      ${desc ? `<option value="descricao" ${atual.origem !== 'fornecedor' ? 'selected' : ''}>Só às despesas com a descrição "${esc(desc)}"</option>` : ''}
      <option value="fornecedor" ${atual.origem === 'fornecedor' || !desc ? 'selected' : ''}>Todas as despesas de ${esc(d.fornecedor || 'este fornecedor')}</option></select></div>
    <div class="acoes">${temRegra ? `<button type="button" class="btn" data-remover>${icone('arrow-back-up')} Voltar ao padrão</button>` : ''}
      <button type="submit" class="btn pri">${icone('check')} Salvar</button></div>
  </form>`);
  const { fechar } = abrirDialogo('Classificar despesa', form);
  form.onsubmit = async (e) => {
    e.preventDefault();
    const porDesc = form.alcance.value === 'descricao';
    const id = porDesc ? chaveDescricao(d) : chaveFornecedor(d);
    const dadosRegra = { linha: form.linha.value, fornecedorId: d.fornecedorId ?? 0, fornecedor: d.fornecedor || '', descricao: porDesc ? desc : '' };
    try {
      await db.definir(COL_REGRAS, id, dadosRegra);
      regras.set(id, { id, ...dadosRegra });
      // A regra da descrição vale mais que a do fornecedor: ao classificar o fornecedor inteiro, tira a desta descrição
      if (!porDesc && regras.has(chaveDescricao(d))) {
        await db.apagar(COL_REGRAS, chaveDescricao(d));
        regras.delete(chaveDescricao(d));
      }
      fechar();
      toast('Classificação salva');
      aoSalvar();
    } catch (err) { toast(mensagemErro(err), 'erro'); }
  };
  const remover = $('[data-remover]', form);
  if (remover) remover.onclick = async () => {
    const id = atual.origem === 'descricao' ? chaveDescricao(d) : chaveFornecedor(d);
    try {
      await db.apagar(COL_REGRAS, id);
      regras.delete(id);
      fechar();
      toast('Voltou ao padrão do Trier');
      aoSalvar();
    } catch (err) { toast(mensagemErro(err), 'erro'); }
  };
}

const recarregar = () => window.dispatchEvent(new HashChangeEvent('hashchange'));

// ---------- aba Painel (gráficos) ----------
// Chart.js (o mesmo do Histórico de vendas). Cores: as 3 primeiras da paleta categórica validada (azul, laranja,
// verde-água; claro e escuro em consultas.css), sempre na mesma ordem; o que é o quê fica na legenda e no tooltip.
const graficos = [];

function coresGrafico() {
  const css = getComputedStyle(document.querySelector('.dre') || document.documentElement);
  const v = (n) => css.getPropertyValue(n).trim();
  return { s: [v('--dre-s1'), v('--dre-s2'), v('--dre-s3')], texto: v('--texto-2'), grade: v('--borda'), superficie: v('--superficie') };
}

const moedaCurta = (n) => {
  const a = Math.abs(n);
  if (a >= 1e6) return `R$ ${fmtNum(n / 1e6, 1)} mi`;
  if (a >= 1e3) return `R$ ${fmtNum(n / 1e3, 0)} mil`;
  return `R$ ${fmtNum(n, 0)}`;
};

async function abaPainel(corpo, botoes, qtd) {
  const ate = somarMeses(mesAtual(), -1); // último mês fechado
  const de = somarMeses(ate, -(qtd - 1));
  const meses = [];
  for (let m = de; m <= ate; m = somarMeses(m, 1)) meses.push(m);
  botoes.innerHTML = `<div class="seg dre-ano">${[6, 12].map((n) => `<label><input type="radio" name="dre-meses" value="${n}" ${n === qtd ? 'checked' : ''}><span>${n} meses</span></label>`).join('')}</div>`;
  $$('input[name="dre-meses"]', botoes).forEach((r) => { r.onchange = () => { location.hash = `aba=painel&meses=${r.value}`; }; });

  const anos = [...new Set([de.slice(0, 4), ate.slice(0, 4)])];
  const [r, ...listas] = await Promise.all([dados(de, ate), ...anos.map(ajustesDoAno)]);
  const ajustes = [...new Map(listas.flat().map((x) => [x.id, x])).values()];
  const calc = meses.map((m) => calcular(r, m, ajustes));
  const soma = (f) => cent(calc.reduce((s, c) => s + f(c), 0));
  const receita = soma((c) => c.val.receitaLiquida);
  const lucro = soma((c) => c.val.lucroLiquido);
  const bruto = soma((c) => c.val.lucroBruto);
  const notas = soma((c) => c.vendas.notas);
  const ult = calc.at(-1);
  const pen = calc.at(-2);
  const variacao = (a, b) => (b ? `<span class="${a >= b ? 'dre-sobe' : 'dre-desce'}">${a >= b ? '▲' : '▼'} ${fmtNum(Math.abs((a - b) / Math.abs(b)) * 100, 0)}%</span> vs ${esc(nomeMes(pen.mes))}` : '');
  const despesasLinhas = CLASSES.filter((c) => c.id !== 'fora')
    .map((c) => ({ ...c, valor: soma((x) => x.val[c.id]) })).filter((c) => c.valor > 0).sort((a, b) => b.valor - a.valor);

  corpo.innerHTML = `${avisoTopo()}
    <p class="mudo dre-titulo-mes">${esc(nomeMes(de, true))} a ${esc(nomeMes(ate, true))} · meses fechados · receita ${modo}</p>
    <p class="mudo pequeno">${notaReceita()}</p>
    <div class="metricas dre-metricas">
      <div class="metrica"><div class="metrica-rotulo">Receita líquida (${qtd} meses)</div><div class="metrica-valor">${moeda(receita)}</div>
        <div class="mudo pequeno">${esc(nomeMes(ate))}: ${moeda(ult.val.receitaLiquida)} · ${variacao(ult.val.receitaLiquida, pen?.val.receitaLiquida)}</div></div>
      <div class="metrica"><div class="metrica-rotulo">Margem bruta</div><div class="metrica-valor">${receita ? pct(bruto / receita * 100) : '—'}</div>
        <div class="mudo pequeno">lucro bruto ${moeda(bruto)}</div></div>
      <div class="metrica ${lucro < 0 ? 'perigo' : 'destaque'}"><div class="metrica-rotulo">Lucro líquido (${qtd} meses)</div><div class="metrica-valor">${moeda(lucro)}</div>
        <div class="mudo pequeno">${receita ? pct(lucro / receita * 100) : '—'} da receita · ${esc(nomeMes(ate))}: ${moeda(ult.val.lucroLiquido)}</div></div>
      <div class="metrica"><div class="metrica-rotulo">Ticket médio</div><div class="metrica-valor">${notas ? moeda((soma((c) => c.vendas.liquido)) / notas) : '—'}</div>
        <div class="mudo pequeno">${fmtNum(notas, 0)} vendas</div></div>
    </div>
    ${window.Chart ? `<div class="dre-graficos">
      <section class="cartao dre-grafico-cartao largo"><h2>Resultado por mês</h2>
        <p class="mudo pequeno">Receita líquida, lucro bruto e lucro líquido.</p><div class="dre-grafico"><canvas data-g="resultado" aria-label="Gráfico do resultado por mês"></canvas></div></section>
      <section class="cartao dre-grafico-cartao"><h2>Margens</h2>
        <p class="mudo pequeno">% da receita líquida.</p><div class="dre-grafico"><canvas data-g="margens" aria-label="Gráfico das margens por mês"></canvas></div></section>
      <section class="cartao dre-grafico-cartao"><h2>Para onde vão as despesas</h2>
        <p class="mudo pequeno">Soma dos ${qtd} meses, sem o CMV.</p><div class="dre-grafico" style="height:${Math.max(200, despesasLinhas.length * 34 + 40)}px"><canvas data-g="despesas" aria-label="Gráfico das despesas por linha"></canvas></div></section>
      <section class="cartao dre-grafico-cartao"><h2>Caixa: entradas e saídas</h2>
        <p class="mudo pequeno">Saídas = fornecedores + despesas pagas.</p><div class="dre-grafico"><canvas data-g="caixa" aria-label="Gráfico de entradas e saídas do caixa"></canvas></div></section>
      <section class="cartao dre-grafico-cartao"><h2>Ticket médio</h2>
        <p class="mudo pequeno">Receita de vendas ÷ número de vendas.</p><div class="dre-grafico"><canvas data-g="ticket" aria-label="Gráfico do ticket médio por mês"></canvas></div></section>
    </div>` : `<div class="alerta atencao">${icone('chart-off')}<span>Não consegui carregar a biblioteca de gráficos (sem internet?). Os números estão na aba Ano.</span></div>`}
    <p class="mudo pequeno">Passe o mouse (ou toque) nos gráficos para ver os valores. Os mesmos números em tabela: <a href="#aba=ano&ano=${ate.slice(0, 4)}">aba Ano</a>.</p>`;
  if (!window.Chart) return;

  const Chart = window.Chart;
  const c = coresGrafico();
  Chart.defaults.color = c.texto;
  Chart.defaults.borderColor = c.grade;
  Chart.defaults.font.family = 'system-ui, -apple-system, "Segoe UI", Roboto, sans-serif';
  const rotulos = meses.map((m) => nomeMes(m));
  const tooltip = (fmt) => ({ mode: 'index', intersect: false, callbacks: { label: (ctx) => ` ${ctx.dataset.label}: ${fmt(ctx.parsed.y ?? ctx.parsed.x)}` } });
  const legenda = { position: 'bottom', labels: { usePointStyle: true, pointStyle: 'circle', boxWidth: 8, boxHeight: 8 } };
  const linha = (label, data, cor) => ({ label, data, borderColor: cor, backgroundColor: cor, borderWidth: 2, tension: 0.25,
    pointRadius: 3, pointHoverRadius: 5, pointBorderColor: c.superficie, pointBorderWidth: 2, borderCapStyle: 'round', borderJoinStyle: 'round' });
  const barra = (label, data, cor) => ({ label, data, backgroundColor: cor, borderRadius: { topLeft: 4, topRight: 4 }, borderSkipped: 'bottom', maxBarThickness: 24, borderColor: c.superficie, borderWidth: 0 });
  const grade = { color: c.grade, drawTicks: false };
  // Meses na horizontal (sem inclinar); o Chart.js pula alguns quando não cabem
  const eixoX = { grid: { display: false }, ticks: { maxRotation: 0, autoSkipPadding: 10 } };
  const base = { maintainAspectRatio: false, interaction: { mode: 'index', intersect: false } };
  const novo = (nome, cfg) => graficos.push(new Chart($(`[data-g="${nome}"]`, corpo), cfg));

  novo('resultado', {
    type: 'line',
    data: { labels: rotulos, datasets: [
      linha('Receita líquida', calc.map((x) => x.val.receitaLiquida), c.s[0]),
      linha('Lucro bruto', calc.map((x) => x.val.lucroBruto), c.s[1]),
      linha('Lucro líquido', calc.map((x) => x.val.lucroLiquido), c.s[2])] },
    options: { ...base, plugins: { legend: legenda, tooltip: tooltip(moeda) },
      scales: { x: eixoX, y: { beginAtZero: true, grid: grade, ticks: { callback: moedaCurta, padding: 6 } } } },
  });
  const margem = (f) => calc.map((x) => (x.val.receitaLiquida ? cent(f(x) / x.val.receitaLiquida * 100) : null));
  novo('margens', {
    type: 'line',
    data: { labels: rotulos, datasets: [
      linha('Margem bruta', margem((x) => x.val.lucroBruto), c.s[0]),
      linha('Margem líquida', margem((x) => x.val.lucroLiquido), c.s[1])] },
    options: { ...base, plugins: { legend: legenda, tooltip: tooltip(pct) },
      scales: { x: eixoX, y: { beginAtZero: true, grid: grade, ticks: { callback: (v) => `${v}%`, padding: 6 } } } },
  });
  novo('despesas', {
    type: 'bar',
    data: { labels: despesasLinhas.map((d) => d.nome), datasets: [{ ...barra('Total', despesasLinhas.map((d) => d.valor), c.s[0]), borderRadius: { topRight: 4, bottomRight: 4 }, borderSkipped: 'left' }] },
    options: { maintainAspectRatio: false, indexAxis: 'y',
      plugins: { legend: { display: false }, tooltip: { callbacks: { label: (ctx) => ` ${moeda(ctx.parsed.x)} · ${receita ? pct(ctx.parsed.x / receita * 100) : ''} da receita` } } },
      scales: { x: { beginAtZero: true, grid: grade, ticks: { callback: moedaCurta, maxRotation: 0, autoSkipPadding: 10 } }, y: { grid: { display: false } } } },
  });
  novo('caixa', {
    type: 'bar',
    data: { labels: rotulos, datasets: [
      barra('Entradas', calc.map((x) => x.caixa.totalEntradas), c.s[0]),
      barra('Saídas', calc.map((x) => cent(x.caixa.fornecedores.valor + x.caixa.totalPagas)), c.s[1])] },
    options: { ...base, datasets: { bar: { categoryPercentage: 0.7, barPercentage: 0.9 } },
      plugins: { legend: legenda, tooltip: { ...tooltip(moeda), callbacks: { ...tooltip(moeda).callbacks, footer: (itens) => `Saldo: ${moeda(calc[itens[0].dataIndex].caixa.saldo)}` } } },
      scales: { x: eixoX, y: { beginAtZero: true, grid: grade, ticks: { callback: moedaCurta, padding: 6 } } } },
  });
  novo('ticket', {
    type: 'line',
    data: { labels: rotulos, datasets: [linha('Ticket médio', calc.map((x) => (x.vendas.notas ? cent(x.vendas.liquido / x.vendas.notas) : null)), c.s[0])] },
    options: { ...base, plugins: { legend: { display: false }, tooltip: tooltip(moeda) },
      scales: { x: eixoX, y: { grid: grade, ticks: { callback: (v) => moeda(v), padding: 6 } } } },
  });
}

// ---------- aba Ano ----------
async function abaAno(corpo, botoes, ano) {
  const ultimo = `${ano}-12` > mesAtual() ? mesAtual() : `${ano}-12`;
  const meses = [];
  for (let m = `${ano}-01`; m <= ultimo; m = somarMeses(m, 1)) meses.push(m);
  botoes.innerHTML = `<div class="seg dre-ano"><label><input type="radio" name="dre-ano" value="${ano - 1}"><span>${icone('chevron-left')} ${ano - 1}</span></label>
      <label><input type="radio" checked><span>${ano}</span></label>
      ${ano < Number(mesAtual().slice(0, 4)) ? `<label><input type="radio" name="dre-ano" value="${ano + 1}"><span>${ano + 1} ${icone('chevron-right')}</span></label>` : ''}</div>
    <button type="button" class="btn" data-csv title="Planilha (CSV)">${icone('file-spreadsheet')}<span class="some-celular"> CSV</span></button>
    <button type="button" class="btn" data-imprimir title="Imprimir">${icone('printer')}<span class="some-celular"> Imprimir</span></button>`;
  $$('input[name="dre-ano"]', botoes).forEach((r) => { r.onchange = () => { location.hash = `aba=ano&ano=${r.value}`; }; });
  $('[data-imprimir]', botoes).onclick = () => window.print();
  if (!meses.length) { corpo.innerHTML = '<div class="vazio cartao">Ano sem dados.</div>'; return; }

  const [r, ajustes] = await Promise.all([dados(meses[0], meses.at(-1)), ajustesDoAno(String(ano))]);
  const calc = meses.map((m) => calcular(r, m, ajustes));
  const total = (id) => cent(calc.reduce((s, c) => s + c.val[id], 0));
  const totalCaixa = cent(calc.reduce((s, c) => s + c.caixa.saldo, 0));
  const linhas = [
    ...estrutura().map((e) => ({ nome: e.nome, total: e.total, vals: calc.map((c) => c.val[e.id]), soma: total(e.id) })),
    { nome: 'Margem líquida', pct: true, vals: calc.map((c) => (c.val.receitaLiquida ? c.val.lucroLiquido / c.val.receitaLiquida * 100 : NaN)),
      soma: total('receitaLiquida') ? total('lucroLiquido') / total('receitaLiquida') * 100 : NaN },
    { nome: 'Saldo do caixa', total: true, caixa: true, vals: calc.map((c) => c.caixa.saldo), soma: totalCaixa },
  ];
  $('[data-csv]', botoes).onclick = () => baixarCSV(`dre_${ano}`, [
    [`Receita ${modo}`], ['Linha', ...meses.map((m) => nomeMes(m)), 'Total'],
    ...linhas.map((l) => [l.nome, ...l.vals.map((v) => (Number.isFinite(v) ? fmtNum(v, l.pct ? 1 : 2) : '')), Number.isFinite(l.soma) ? fmtNum(l.soma, l.pct ? 1 : 2) : '']),
  ]);
  corpo.innerHTML = `${avisoTopo()}
    <div class="metricas dre-metricas">
      <div class="metrica"><div class="metrica-rotulo">Receita líquida ${ano}</div><div class="metrica-valor">${moeda(total('receitaLiquida'))}</div></div>
      <div class="metrica"><div class="metrica-rotulo">Lucro bruto</div><div class="metrica-valor">${moeda(total('lucroBruto'))}</div></div>
      <div class="metrica ${total('lucroLiquido') < 0 ? 'perigo' : 'destaque'}"><div class="metrica-rotulo">Lucro líquido</div><div class="metrica-valor">${moeda(total('lucroLiquido'))}</div>
        <div class="mudo pequeno">${pct(linhas.at(-2).soma)} da receita</div></div>
      <div class="metrica"><div class="metrica-rotulo">Saldo do caixa</div><div class="metrica-valor">${moeda(totalCaixa)}</div></div>
    </div>
    <div class="cartao dre-rolagem"><table class="mini-tabela dre-tabela dre-anual">
      <thead><tr><th>Linha</th>${meses.map((m) => `<th class="num"><a href="#mes=${m}">${esc(nomeMes(m))}</a></th>`).join('')}<th class="num">Total</th></tr></thead>
      <tbody>${linhas.map((l) => `<tr class="${l.total ? 'dre-total' : ''} ${l.caixa ? 'dre-caixa' : ''}"><td>${esc(l.nome)}</td>
        ${l.vals.map((v) => `<td class="num ${l.total ? classeValor(v) : ''}">${l.pct ? pct(v) : moeda(v)}</td>`).join('')}
        <td class="num"><b>${l.pct ? pct(l.soma) : moeda(l.soma)}</b></td></tr>`).join('')}</tbody></table></div>
    <p class="mudo pequeno">Clique no mês para ver o detalhe. ${notaReceita()} Despesas pelo vencimento; o saldo do caixa é entradas − pagamentos.</p>`;
}

// ---------- aba Classificar ----------
const filtroClassificar = { texto: '', soPadrao: false };

async function abaClassificar(corpo) {
  const ate = mesAtual();
  const r = await dados(somarMeses(ate, -11), ate);
  // Agrupa por fornecedor + descrição normalizada (é o que a regra "só esta descrição" alcança)
  const grupos = new Map();
  for (const d of r.despesas) {
    const ch = chaveDescricao(d);
    const g = grupos.get(ch) || { ch, exemplo: d, n: 0, total: 0, ultimo: '' };
    g.n += 1;
    g.total += d.valor;
    if ((d.vencimento || '') > g.ultimo) { g.ultimo = d.vencimento; g.exemplo = d; }
    grupos.set(ch, g);
  }
  const lista = [...grupos.values()].sort((a, b) => b.total - a.total);

  corpo.innerHTML = `${avisoTopo()}
    <p class="mudo">Despesas dos últimos 12 meses agrupadas por fornecedor e descrição. Escolha em qual linha do DRE cada uma entra;
      o app lembra e aplica nos meses seguintes. Sem classificação, vale o tipo de despesa do Trier.</p>
    <div class="filtros"><div class="busca">${icone('search')}<input type="search" data-texto placeholder="Fornecedor ou descrição" value="${esc(filtroClassificar.texto)}"></div>
      <label class="check"><input type="checkbox" data-so-padrao ${filtroClassificar.soPadrao ? 'checked' : ''}> Só as que usam o padrão do Trier</label></div>
    <div data-lista></div>`;

  const desenhar = () => {
    const t = normalizar(filtroClassificar.texto);
    const vis = lista.filter((g) => (!t || normalizar(`${g.exemplo.fornecedor} ${g.exemplo.obs}`).includes(t))
      && (!filtroClassificar.soPadrao || classe(g.exemplo).origem === 'padrao'));
    $('[data-lista]', corpo).innerHTML = vis.length ? `<div class="cartao dre-rolagem"><table class="mini-tabela dre-class">
      <thead><tr><th>Fornecedor · descrição</th><th class="num some-celular">Lançamentos</th><th class="num">Total 12 meses</th><th>Linha do DRE</th></tr></thead>
      <tbody>${vis.map((g) => {
        const c = classe(g.exemplo);
        return `<tr><td>${esc(g.exemplo.fornecedor || 'Sem fornecedor')}${g.exemplo.obs ? ` · ${esc(g.exemplo.obs)}` : ''}
            <small class="mudo">${esc(g.exemplo.tipoNome || 'sem tipo')} · último ${fmtData(g.ultimo)}</small></td>
          <td class="num some-celular">${g.n}</td><td class="num">${moeda(g.total)}</td>
          <td><button type="button" class="btn pequeno dre-linha-btn" data-grupo="${esc(g.ch)}">${esc(NOME_CLASSE[c.linha])}</button>
            <small class="${c.origem === 'padrao' ? 'mudo' : 'dre-classificada'}">${c.origem === 'padrao' ? 'padrão do Trier' : c.origem === 'fornecedor' ? 'regra do fornecedor' : 'regra da descrição'}</small></td></tr>`;
      }).join('')}</tbody></table></div>` : '<div class="vazio cartao">Nenhuma despesa encontrada.</div>';
    $$('[data-grupo]', corpo).forEach((b) => {
      b.onclick = () => dialogoClassificar(grupos.get(b.dataset.grupo).exemplo, desenhar);
    });
  };
  $('[data-texto]', corpo).oninput = (e) => { filtroClassificar.texto = e.target.value; desenhar(); };
  $('[data-so-padrao]', corpo).onchange = (e) => { filtroClassificar.soPadrao = e.target.checked; desenhar(); };
  desenhar();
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
  atual: 'dre',
  modulos: ['dre'],
  titulo: 'o DRE',
  montar: async (main) => {
    window.addEventListener('hashchange', () => { window.scrollTo(0, 0); pagina(main); });
    await pagina(main);
  },
});
