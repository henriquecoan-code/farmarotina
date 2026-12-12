// Histórico de vendas mensais: lê as vendas por produto direto do sistema da farmácia (Trier), pela ponte
// (rota /vendas/mensal, ponte 2.5), e mostra receita, custo, margem, gráficos e top produtos com filtros.
// Antes era preciso importar o relatório "Totais por Produto" mês a mês; agora nada fica guardado na nuvem.
import { iniciar } from './comum.js';
import { api, telaErro } from '../../consultas/js/comum.js';
import { $, $$, esc, html, icone, toast, normalizar, fmtMoeda } from '../../js/util.js';

// Nomes dos grupos usados na farmácia (os outros vêm do cadastro do Trier)
const GRUPOS = { 10000: 'Conveniência', 4000: 'Genérico', 9000: 'Correlatos', 3000: 'Referência', 2000: 'Similar', 8000: 'Perfumaria' };
let gruposTrier = {};
const nomeGrupo = (g) => GRUPOS[g] || gruposTrier[g] || 'Outros';
const SEM_GRUPO = 'sem';
const MAX_MESES = 24;
const CHAVE_PERIODO = 'farmarotina-historico-periodo';
// Colunas que dá para ordenar na tabela de produtos
const COLUNAS = [
  { id: 'q', nome: 'Qtd' }, { id: 'vl', nome: 'Receita líquida' }, { id: 'r', nome: 'Rentabilidade' }, { id: 'm', nome: '%' },
];
let produtosTop = [];
let ordem = { col: null, dir: 'desc' };   // col null = neutro (maior receita líquida primeiro)


let meses = [];   // [{ id: 'AAAA-MM', itens: [{ c, d, l, g, q, cu, vb, vd, vl }] }]
let graficos = {};

// ---------- meses ----------
const mesLocal = (d = new Date()) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
function somarMeses(m, n) {
  const [a, b] = m.split('-').map(Number);
  return mesLocal(new Date(a, b - 1 + n, 1));
}
const contarMeses = (de, ate) => (Number(ate.slice(0, 4)) - Number(de.slice(0, 4))) * 12 + Number(ate.slice(5)) - Number(de.slice(5)) + 1;

function periodoSalvo() {
  try {
    const p = JSON.parse(localStorage.getItem(CHAVE_PERIODO) || 'null');
    if (/^\d{4}-\d{2}$/.test(p?.de) && /^\d{4}-\d{2}$/.test(p?.ate)) return p;
  } catch { /* usa o padrão */ }
  return { de: somarMeses(mesLocal(), -11), ate: mesLocal() };  // últimos 12 meses, contando o atual
}

// Resposta da ponte -> meses com a lista de produtos (mesmos campos que o relatório importado usava)
function montarMeses(r) {
  gruposTrier = Object.fromEntries(Object.entries(r.grupos || {}).map(([k, v]) => [k, v.replace(/\(não usar\)/i, '').trim()]));
  const porMes = new Map();
  for (const [mes, id, q, cu, vb, vl] of r.linhas) {
    const [d, lab, g] = r.produtos[id] || [`Produto ${id}`, null, null];
    if (!porMes.has(mes)) porMes.set(mes, []);
    porMes.get(mes).push({ c: String(id), d, l: (r.laboratorios[lab] || '').trim(), g: g || null, q, cu, vb, vd: vl - vb, vl });
  }
  return [...porMes.entries()].sort((a, b) => a[0].localeCompare(b[0])).map(([id, itens]) => ({ id, itens }));
}

// ---------- agregações (mesmas contas do sistema antigo) ----------
function filtrarItens(f) {
  const out = [];
  for (const m of meses) {
    if (!f.meses.has(m.id)) continue;
    for (const i of m.itens) {
      if (!f.grupos.has(i.g ?? SEM_GRUPO)) continue;
      if (f.labs.size && !f.labs.has(i.l)) continue;
      out.push({ ...i, mes: m.id });
    }
  }
  return out;
}

function somar(lista, chave) {
  const mapa = new Map();
  for (const i of lista) {
    const k = chave(i);
    const a = mapa.get(k) || { chave: k, q: 0, vb: 0, vd: 0, vl: 0, custo: 0, amostra: i };
    a.q += i.q; a.vb += i.vb; a.vd += i.vd; a.vl += i.vl; a.custo += i.cu * i.q;
    mapa.set(k, a);
  }
  return [...mapa.values()];
}

// ---------- tela ----------
iniciar({
  modulo: 'historico',
  titulo: 'Histórico de vendas',
  async montar(main) {
    const p = periodoSalvo();
    main.append(html(`<div class="pagina larga">
      <div class="pagina-topo">
        <h1>${icone('chart-line')} Histórico de vendas</h1>
        <form class="periodo-historico" data-periodo>
          <label>De <input type="month" data-de value="${p.de}" max="${mesLocal()}" required></label>
          <label>até <input type="month" data-ate value="${p.ate}" max="${mesLocal()}" required></label>
          <button type="submit" class="btn pri">${icone('refresh')} Buscar</button>
        </form>
      </div>
      <p class="mudo pequeno">Vendas lidas direto do sistema da farmácia, como o relatório <b>Totais por Produto</b>. Até ${MAX_MESES} meses por vez.</p>
      <div data-situacao></div>
      <div class="historico" data-painel hidden>
        <aside class="cartao filtros-historico">
          <div class="filtro-bloco"><h3>Mês</h3><div data-f-meses></div></div>
          <div class="filtro-bloco"><h3>Grupo</h3><div data-f-grupos></div></div>
          <div class="filtro-bloco"><h3>Laboratório <span class="mudo" data-labs-sel></span></h3>
            <div class="busca">${icone('search')}<input type="search" placeholder="Buscar laboratório" data-busca-lab></div>
            <div class="lista-labs" data-f-labs></div>
            <p class="mudo pequeno">Nenhum marcado = todos.</p></div>
          <button type="button" class="btn largo" data-limpar>${icone('filter-off')} Limpar filtros</button>
        </aside>
        <div class="historico-conteudo">
          <div class="metricas" data-cartoes></div>
          <section class="cartao"><h2>Receita líquida por mês</h2><div class="grafico alto"><canvas data-g-mes></canvas></div></section>
          <div class="lado-a-lado">
            <section class="cartao"><h2>Receita por grupo</h2><div class="grafico"><canvas data-g-grupo></canvas></div></section>
            <section class="cartao"><h2>Top 10 laboratórios</h2><div class="grafico"><canvas data-g-lab></canvas></div></section>
          </div>
          <section class="cartao"><h2>Top 20 produtos <span class="mudo pequeno" data-top-sub></span></h2>
            <div class="busca top-busca">${icone('search')}<input type="search" placeholder="Buscar produto pelo nome ou código" data-busca-prod></div>
            <div class="tabela-rolagem"><table class="tabela-simples tabela-top"><thead><tr><th>Código</th><th>Produto</th><th>Laboratório</th><th>Grupo</th>
              ${COLUNAS.map((c) => `<th class="num" data-col="${c.id}"><button type="button" class="ordenar" data-ordenar="${c.id}">${c.nome} <span data-seta></span></button></th>`).join('')}</tr></thead>
              <tbody data-top></tbody></table></div>
          </section>
        </div>
      </div>
    </div>`));

    $('[data-periodo]', main).onsubmit = (e) => { e.preventDefault(); carregar(main); };
    $('[data-busca-prod]', main).addEventListener('input', () => desenharTop(main));
    $('.tabela-top thead', main).addEventListener('click', (e) => {
      const b = e.target.closest('[data-ordenar]');
      if (!b) return;
      // Cada clique: do maior para o menor → do menor para o maior → neutro (por receita líquida)
      const col = b.dataset.ordenar;
      if (ordem.col !== col) ordem = { col, dir: 'desc' };
      else if (ordem.dir === 'desc') ordem.dir = 'asc';
      else ordem = { col: null, dir: 'desc' };
      desenharTop(main);
    });
    // "Tentar de novo" da tela de erro da ponte
    window.addEventListener('hashchange', () => carregar(main));
    await carregar(main);
  },
});

let pedidoAtual = 0;
async function carregar(main) {
  const de = $('[data-de]', main).value;
  const ate = $('[data-ate]', main).value;
  const situacao = $('[data-situacao]', main);
  if (!de || !ate || ate < de) { toast('Confira os meses: o início precisa vir antes do fim.', 'erro'); return; }
  if (contarMeses(de, ate) > MAX_MESES) { toast(`Escolha no máximo ${MAX_MESES} meses.`, 'erro'); return; }
  localStorage.setItem(CHAVE_PERIODO, JSON.stringify({ de, ate }));
  const meu = ++pedidoAtual;
  const botao = $('[data-periodo] button', main);
  botao.disabled = true;
  situacao.innerHTML = `<div class="vazio cartao">${icone('loader-2 girar')} Lendo as vendas de ${rotuloMes(de)} a ${rotuloMes(ate)}…</div>`;
  try {
    const r = await api(`/vendas/mensal?de=${de}&ate=${ate}`, 'historico');
    if (meu !== pedidoAtual) return;
    meses = montarMeses(r);
    situacao.innerHTML = meses.length ? '' : '<div class="vazio cartao">Nenhuma venda no período escolhido.</div>';
  } catch (e) {
    if (meu !== pedidoAtual) return;
    console.error(e);
    meses = [];
    situacao.innerHTML = telaErro(e);
  } finally {
    if (meu === pedidoAtual) botao.disabled = false;
  }
  $('[data-painel]', main).hidden = meses.length === 0;
  if (!meses.length) return;
  montarFiltros(main);
  atualizar(main);
}

function montarFiltros(main) {
  const atual = mesLocal();
  $('[data-f-meses]', main).innerHTML = meses.map((m) => `<label class="check pequeno"><input type="checkbox" value="${m.id}" checked>
    <span>${rotuloMes(m.id)}${m.id === atual ? ' <small class="mudo">(até hoje)</small>' : ''} <small class="mudo">${m.itens.length} itens</small></span></label>`).join('');

  const grupos = new Map();
  for (const m of meses) for (const i of m.itens) grupos.set(i.g ?? SEM_GRUPO, i.g ? nomeGrupo(i.g) : 'Sem grupo');
  $('[data-f-grupos]', main).innerHTML = [...grupos.entries()].sort((a, b) => a[1].localeCompare(b[1], 'pt-BR'))
    .map(([k, n]) => `<label class="check pequeno"><input type="checkbox" value="${k}" checked><span>${esc(n)}</span></label>`).join('');

  // Mantém os laboratórios que já estavam marcados ao trocar o período
  const antes = marcados(main, '[data-f-labs]');
  const labs = new Set();
  for (const m of meses) for (const i of m.itens) if (i.l) labs.add(i.l);
  $('[data-f-labs]', main).innerHTML = [...labs].sort((a, b) => a.localeCompare(b, 'pt-BR'))
    .map((l) => `<label class="check pequeno" data-lab="${esc(normalizar(l))}"><input type="checkbox" value="${esc(l)}"${antes.has(l) ? ' checked' : ''}><span>${esc(l)}</span></label>`).join('');
  const busca = $('[data-busca-lab]', main);
  if (busca.value) busca.dispatchEvent(new Event('input'));

  const aside = $('.filtros-historico', main);
  if (!aside.dataset.ligado) {
    aside.dataset.ligado = '1';
    aside.addEventListener('change', () => atualizar(main));
    busca.addEventListener('input', (e) => {
      const t = normalizar(e.target.value);
      for (const el of $$('[data-lab]', main)) el.hidden = t && !el.dataset.lab.includes(t);
    });
    $('[data-limpar]', main).onclick = () => {
      for (const c of $$('[data-f-meses] input, [data-f-grupos] input', main)) c.checked = true;
      for (const c of $$('[data-f-labs] input', main)) c.checked = false;
      atualizar(main);
    };
  }
}

const marcados = (main, sel) => new Set($$(`${sel} input:checked`, main).map((c) => c.value));
const rotuloMes = (id) => { const [a, m] = id.split('-'); return `${['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez'][m - 1]}/${a}`; };
const pct = (v) => `${v.toLocaleString('pt-BR', { minimumFractionDigits: 1, maximumFractionDigits: 1 })}%`;

function atualizar(main) {
  const grupos = new Set([...marcados(main, '[data-f-grupos]')].map((g) => (g === SEM_GRUPO ? g : Number(g))));
  const f = { meses: marcados(main, '[data-f-meses]'), grupos, labs: marcados(main, '[data-f-labs]') };
  $('[data-labs-sel]', main).textContent = f.labs.size ? `(${f.labs.size})` : '';
  const lista = filtrarItens(f);

  // Cartões
  const t = somar(lista, () => 'total')[0] || { q: 0, vb: 0, vd: 0, vl: 0, custo: 0 };
  const rent = t.vl - t.custo;
  const margem = t.vl > 0 ? (rent / t.vl) * 100 : 0;
  const cartao = (rot, val, cls = '') => `<div class="metrica"><div class="metrica-rotulo">${rot}</div><div class="metrica-valor ${cls}">${val}</div></div>`;
  $('[data-cartoes]', main).innerHTML = [
    cartao('Receita líquida', fmtMoeda(t.vl)),
    cartao('Receita bruta', fmtMoeda(t.vb)),
    cartao('Desconto médio', t.vb > 0 ? pct(Math.abs(t.vd / t.vb) * 100) : '—'),
    cartao('Custo total', fmtMoeda(t.custo)),
    cartao('Rentabilidade', fmtMoeda(rent), rent < 0 ? 'negativo' : 'positivo'),
    cartao('Margem', pct(margem), margem < 0 ? 'negativo' : 'positivo'),
    cartao('Itens vendidos', Math.round(t.q).toLocaleString('pt-BR')),
  ].join('');

  // Gráficos
  const porMes = somar(lista, (i) => i.mes).sort((a, b) => a.chave.localeCompare(b.chave));
  const porGrupo = somar(lista, (i) => (i.g ? nomeGrupo(i.g) : 'Sem grupo')).sort((a, b) => b.vl - a.vl);
  const porLab = somar(lista, (i) => i.l || '(sem laboratório)').sort((a, b) => b.vl - a.vl).slice(0, 10);
  desenharGraficos(main, porMes, porGrupo, porLab);

  // Top 20 produtos
  produtosTop = somar(lista, (i) => `${i.c}|${i.d}|${i.l}|${i.g}`).map((p) => {
    const r = p.vl - p.custo;
    return { ...p, r, m: p.vl ? (r / p.vl) * 100 : 0, nome: normalizar(`${p.amostra.d} ${p.amostra.c}`) };
  });
  desenharTop(main);
}

function desenharTop(main) {
  const termos = normalizar($('[data-busca-prod]', main).value).split(/\s+/).filter(Boolean);
  const col = ordem.col || 'vl';
  const sinal = ordem.col && ordem.dir === 'asc' ? 1 : -1;
  const lista = produtosTop.filter((p) => termos.every((t) => p.nome.includes(t)))
    .sort((a, b) => sinal * (a[col] - b[col]) || b.vl - a.vl);
  const top = lista.slice(0, 20);

  const nomeCol = COLUNAS.find((c) => c.id === col).nome.toLowerCase().replace('%', 'margem (%)');
  $('[data-top-sub]', main).textContent = `${ordem.col ? `por ${nomeCol}, ${ordem.dir === 'desc' ? 'do maior para o menor' : 'do menor para o maior'}` : 'por receita líquida'}`
    + `, no período e filtros${termos.length ? ` · ${lista.length} produto(s) com a busca` : ''}`;
  for (const th of $$('[data-col]', main)) {
    const ativo = th.dataset.col === ordem.col;
    th.setAttribute('aria-sort', ativo ? (ordem.dir === 'desc' ? 'descending' : 'ascending') : 'none');
    th.classList.toggle('ativa', ativo);
    $('[data-seta]', th).innerHTML = icone(ativo ? (ordem.dir === 'desc' ? 'arrow-down' : 'arrow-up') : 'arrows-sort');
  }

  $('[data-top]', main).innerHTML = top.map((p) => {
    const cls = p.r < 0 ? 'negativo' : 'positivo';
    return `<tr><td>${esc(p.amostra.c)}</td><td>${esc(p.amostra.d)}</td><td>${esc(p.amostra.l)}</td><td>${esc(p.amostra.g ? nomeGrupo(p.amostra.g) : '')}</td>
      <td class="num">${Math.round(p.q).toLocaleString('pt-BR')}</td><td class="num">${fmtMoeda(p.vl)}</td>
      <td class="num ${cls}">${fmtMoeda(p.r)}</td><td class="num ${cls}">${pct(p.m)}</td></tr>`;
  }).join('') || `<tr><td colspan="8" class="vazio">${termos.length ? 'Nenhum produto encontrado com essa busca.' : 'Nenhum dado para os filtros selecionados.'}</td></tr>`;
}

function cores() {
  const css = getComputedStyle(document.documentElement);
  const v = (n, padrao) => css.getPropertyValue(n).trim() || padrao;
  return {
    pri: v('--pri', '#0f6e56'), texto: v('--texto-2', '#4f5c57'), borda: v('--borda', '#dfe5e2'),
    serie: [v('--pri', '#0f6e56'), v('--c-azul', '#185fa5'), v('--c-ambar', '#854f0b'), v('--c-roxo', '#534ab7'), v('--perigo', '#a32d2d'), v('--c-verde', '#3b6d11'), '#888780'],
  };
}

function desenharGraficos(main, porMes, porGrupo, porLab) {
  const Chart = window.Chart;
  if (!Chart) return;
  const c = cores();
  Chart.defaults.color = c.texto;
  Chart.defaults.borderColor = c.borda;
  Chart.defaults.font.family = 'system-ui, -apple-system, "Segoe UI", Roboto, sans-serif';
  const moeda = (v) => Number(v).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL', maximumFractionDigits: 0 });
  const dica = { callbacks: { label: (ctx) => ` ${moeda(ctx.parsed.y ?? ctx.parsed.x ?? ctx.parsed)}` } };
  for (const g of Object.values(graficos)) g.destroy();

  graficos.mes = new Chart($('[data-g-mes]', main), {
    type: 'line',
    data: { labels: porMes.map((m) => rotuloMes(m.chave)), datasets: [{ data: porMes.map((m) => m.vl), borderColor: c.pri, backgroundColor: `${c.pri}22`, fill: true, tension: 0.25, pointRadius: 4 }] },
    options: { maintainAspectRatio: false, plugins: { legend: { display: false }, tooltip: dica }, scales: { y: { beginAtZero: true, ticks: { callback: moeda } } } },
  });
  graficos.grupo = new Chart($('[data-g-grupo]', main), {
    type: 'doughnut',
    data: { labels: porGrupo.map((g) => g.chave), datasets: [{ data: porGrupo.map((g) => g.vl), backgroundColor: c.serie, borderWidth: 1 }] },
    options: { maintainAspectRatio: false, plugins: { legend: { position: 'bottom' }, tooltip: { callbacks: { label: (ctx) => ` ${ctx.label}: ${moeda(ctx.parsed)}` } } } },
  });
  graficos.lab = new Chart($('[data-g-lab]', main), {
    type: 'bar',
    data: { labels: porLab.map((l) => l.chave), datasets: [{ data: porLab.map((l) => l.vl), backgroundColor: c.pri, borderRadius: 4 }] },
    options: { indexAxis: 'y', maintainAspectRatio: false, plugins: { legend: { display: false }, tooltip: dica }, scales: { x: { ticks: { callback: moeda } } } },
  });
}

