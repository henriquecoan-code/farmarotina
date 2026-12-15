// Crediário: consulta ao banco do Trier pela ponte local (pasta ponte/), somente leitura.
// Abas: Cliente (o que tem em aberto), Histórico (compras do cliente no período), Recebimentos (conferência do caixa)
// e Em atraso.
// Navegação pelo endereço: crediario.html#cliente=123, #aba=historico&cliente=123, #aba=recebimentos, #aba=atrasados
import { NOME_FARMACIA } from '../../js/config.js';
import { linkWhatsapp } from '../../js/agenda.js';
import { imprimirFolha } from '../../js/export.js';
import { $, $$, esc, html, icone, fmtData, fmtMoeda, fmtNum, hoje, normalizar, abrirDialogo, toast } from '../../js/util.js';
import { iniciar, api as apiPonte, telaErro } from './comum.js';

const api = (caminho) => apiPonte(caminho, 'crediario');

const ABAS = [
  { id: 'cliente', rot: 'Cliente', icone: 'user-search' },
  { id: 'historico', rot: 'Histórico', icone: 'history' },
  { id: 'recebimentos', rot: 'Recebimentos', icone: 'receipt' },
  { id: 'atrasados', rot: 'Em atraso', icone: 'alert-triangle' },
];
const estado = { busca: '', de: '', ate: '', diasAtraso: '1', filtroAtraso: '', histDe: '', histAte: '' }; // lembra os filtros enquanto o app está aberto

const moeda = (n) => fmtMoeda(n || 0);
const soma = (l, f) => Math.round(l.reduce((s, x) => s + (typeof f === 'function' ? f(x) : x[f] || 0), 0) * 100) / 100;
const primeiroNome = (n) => String(n || '').trim().split(/\s+/)[0].toLowerCase().replace(/^./, (c) => c.toUpperCase());
const hora = (h) => String(h || '').slice(0, 5);

function textoAtraso(dias) {
  if (dias > 1) return `${dias} dias de atraso`;
  if (dias === 1) return 'venceu ontem';
  if (dias === 0) return 'vence hoje';
  return dias === -1 ? 'vence amanhã' : `vence em ${-dias} dias`;
}

const enderecoAba = (aba, clienteId) =>
  [aba === 'cliente' ? '' : `aba=${aba}`, clienteId ? `cliente=${clienteId}` : ''].filter(Boolean).join('&');

async function paginaCrediario(main) {
  const query = new URLSearchParams(location.hash.slice(1));
  const aba = ABAS.some((a) => a.id === query.get('aba')) ? query.get('aba') : 'cliente';
  const clienteId = query.get('cliente');

  main.innerHTML = '';
  main.append(html(`<div class="pagina crediario">
    <div class="pagina-topo">
      <h1>${icone('wallet')} Crediário</h1>
      <div class="botoes"><button type="button" class="btn" data-imprimir title="Imprimir">${icone('printer')}<span class="some-celular"> Imprimir</span></button></div>
    </div>
    <div class="seg abas cred-abas" role="tablist">${ABAS.map((a) => `<label><input type="radio" name="cred-aba" value="${a.id}" ${a.id === aba ? 'checked' : ''}>
      <span>${icone(a.icone)} ${esc(a.rot)}</span></label>`).join('')}</div>
    <div class="cred-corpo"><div class="vazio">${icone('loader-2 girar')} Carregando…</div></div>
  </div>`));

  const corpo = $('.cred-corpo', main);
  $$('input[name="cred-aba"]', main).forEach((r) => {
    // Entre Cliente e Histórico, continua no mesmo cliente
    r.onchange = () => { location.hash = enderecoAba(r.value, ['cliente', 'historico'].includes(r.value) ? clienteId : null); };
  });
  $('[data-imprimir]', main).onclick = () => window.print();

  try {
    if (aba === 'recebimentos') await abaRecebimentos(corpo);
    else if (aba === 'atrasados') await abaAtrasados(corpo);
    else if (aba === 'historico' && clienteId) await abaHistorico(corpo, Number(clienteId));
    else if (clienteId) await abaCliente(corpo, Number(clienteId));
    else abaBusca(corpo, aba);
  } catch (e) {
    console.error(e);
    corpo.innerHTML = telaErro(e);
  }
}

// ---------- Cliente: busca ----------
function linhaBusca(c, aba) {
  return `<div class="cred-linha"><button type="button" class="btn icone cred-info" data-info="${c.id}" title="Ver cadastro de ${esc(c.nome)}" aria-label="Ver cadastro de ${esc(c.nome)}">${icone('info-circle')}</button>
    <a class="linha ${c.vencido > 0 ? 'com-alerta perigo' : ''}" href="#${enderecoAba(aba, c.id)}">
    <div class="linha-texto"><div class="linha-titulo">${esc(c.nome)}
      ${c.bloqueado ? '<span class="selo-texto perigo">Bloqueado</span>' : ''}${!c.ativo ? ' <span class="selo-texto">Inativo</span>' : ''}</div>
      <div class="linha-sub">Cód. ${c.id}${c.cpf ? ` · ${esc(c.cpf)}` : ''}${c.telefone ? ` · ${esc(c.telefone)}` : ''}</div></div>
    <div class="linha-valor">${c.parcelas ? `<span><b>${moeda(c.aberto)}</b>${c.vencido > 0 ? `<small class="cred-vencido">${c.comJuros != null ? `${moeda(c.comJuros)} com juros` : `${moeda(c.vencido)} vencido`}</small>` : ''}</span>`
      : '<span class="mudo">nada em aberto</span>'}</div></a></div>`;
}

// Serve às abas Cliente e Histórico: `aba` diz qual das duas abre ao escolher o cliente
function abaBusca(corpo, aba) {
  corpo.innerHTML = `<div class="filtros"><div class="busca">${icone('search')}
      <input type="search" placeholder="Nome, código ou CPF do cliente" value="${esc(estado.busca)}" data-busca autocomplete="off" enterkeyhint="search"></div></div>
    <div class="lista" data-resultado></div>`;
  const input = $('[data-busca]', corpo);
  const resultado = $('[data-resultado]', corpo);
  let timer, pedido = 0;

  async function buscar() {
    estado.busca = input.value;
    const termo = input.value.trim();
    if (termo.length < 2) {
      resultado.innerHTML = `<div class="vazio">${icone('user-search')} Digite pelo menos 2 letras do nome, o código ou o CPF.</div>`;
      return;
    }
    const meu = ++pedido;
    resultado.innerHTML = `<div class="vazio">${icone('loader-2 girar')} Buscando…</div>`;
    try {
      const lista = await api(`/clientes?busca=${encodeURIComponent(termo)}`);
      if (meu !== pedido) return;
      resultado.innerHTML = lista.length
        ? lista.map((c) => linhaBusca(c, aba)).join('') + (lista.length >= 30 ? '<div class="vazio mudo">Mostrando os 30 primeiros. Digite mais do nome para filtrar.</div>' : '')
        : '<div class="vazio">Nenhum cliente encontrado.</div>';
    } catch (e) {
      if (meu === pedido) resultado.innerHTML = telaErro(e);
    }
  }
  input.addEventListener('input', () => { clearTimeout(timer); timer = setTimeout(buscar, 350); });
  resultado.addEventListener('click', (e) => {
    const b = e.target.closest('[data-info]');
    if (b) abrirCadastro(Number(b.dataset.info));
  });
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') { const primeiro = $('a.linha', resultado); if (primeiro) location.hash = primeiro.getAttribute('href'); }
  });
  input.focus();
  buscar();
}

// Mensagem de WhatsApp da tela do cliente: cobrança amigável, conforme a situação do crediário.
// Usa o valor das parcelas (sem os juros estimados, que podem diferir do caixa do Trier).
function mensagemCobranca(c, parcelas) {
  const nome = primeiroNome(c.nome);
  const farmacia = NOME_FARMACIA ? `da ${NOME_FARMACIA}` : 'da farmácia';
  const ola = `Olá, ${nome}! Tudo bem? Aqui é ${farmacia} 😊`;
  const vencidas = parcelas.filter((p) => p.dias > 0);
  const aVencer = parcelas.filter((p) => p.dias <= 0);

  if (vencidas.length) {
    const desde = vencidas.reduce((m, p) => (p.vencimento < m ? p.vencimento : m), vencidas[0].vencimento);
    const qtd = vencidas.length === 1 ? 'uma parcela' : `${vencidas.length} parcelas`;
    return `${ola}\n\nPassando para lembrar que há ${qtd} do seu crediário em aberto desde ${fmtData(desde)}, `
      + `no valor de ${moeda(soma(vencidas, 'valor'))}.\n\n`
      + 'Sabemos que a correria do dia a dia faz a gente esquecer. Quando puder, passe aqui na farmácia '
      + 'ou responda esta mensagem para combinarmos a melhor forma de acertar.\n\n'
      + 'Se já tiver pago, pode desconsiderar. Obrigado pela confiança!';
  }
  if (aVencer.length) {
    const prox = aVencer[0];
    const quando = prox.dias === 0 ? 'vence hoje' : `vence em ${fmtData(prox.vencimento)}`;
    return `${ola}\n\nSó um lembrete: a próxima parcela do seu crediário, de ${moeda(prox.valor)}, ${quando}.\n\n`
      + 'Quando puder, é só passar aqui na farmácia. Qualquer dúvida, estamos à disposição. Obrigado!';
  }
  return `${ola}\n\nSeu crediário está em dia. Obrigado pela confiança! Qualquer coisa, estamos à disposição.`;
}

// ---------- Cliente: o que tem em aberto ----------
async function abaCliente(corpo, id) {
  const { cliente: c, parcelas, pagamentos, carencia } = await api(`/clientes/${id}`);
  const total = (p) => p.valor + (p.juros || 0) + (p.multa || 0);
  const vencidas = parcelas.filter((p) => p.dias > 0);
  const zap = linkWhatsapp(c.telefone, mensagemCobranca(c, parcelas));
  const obs = [c.obs1, c.obs2].filter((o) => o && o.trim());

  corpo.innerHTML = `<a class="voltar so-tela" href="#">${icone('arrow-left')} Buscar outro cliente</a>
    <section class="cartao cred-cliente">
      <div class="cred-cliente-topo">
        <div><h2>${esc(c.nome)}</h2>
          <div class="mudo">Cód. ${c.id}${c.cpf ? ` · ${esc(c.cpf)}` : ''}${c.telefone ? ` · ${esc(c.telefone)}` : ''}</div></div>
        <div class="botoes so-tela"><a class="btn" href="#${enderecoAba('historico', c.id)}">${icone('history')} Histórico de compras</a>
          ${zap ? `<a class="btn whats" href="${esc(zap)}" target="_blank" rel="noopener">${icone('brand-whatsapp')} WhatsApp</a>` : ''}</div>
      </div>
      ${c.bloqueado ? `<div class="alerta perigo">${icone('lock')}<span>Cliente <b>bloqueado</b> no Trier.</span></div>` : ''}
      ${!c.ativo ? `<div class="alerta atencao">${icone('user-off')}<span>Cadastro inativo no Trier.</span></div>` : ''}
      ${obs.length ? `<div class="alerta info">${icone('info-circle')}<span>${obs.map(esc).join('<br>')}</span></div>` : ''}
      <div class="metricas cred-metricas">
        <div class="metrica"><div class="metrica-rotulo">Em aberto</div><div class="metrica-valor">${moeda(soma(parcelas, 'valor'))}</div>
          <div class="mudo pequeno">${parcelas.filter((p) => !p.saldo).length} parcela(s)${parcelas.some((p) => p.saldo) ? ` + ${parcelas.filter((p) => p.saldo).length} saldo(s)` : ''}</div></div>
        <div class="metrica ${vencidas.length ? 'perigo' : ''}"><div class="metrica-rotulo">Total + juros</div><div class="metrica-valor">${moeda(soma(parcelas, total))}</div>
          <div class="mudo pequeno">${vencidas.length ? `${vencidas.length} vencida(s): ${moeda(soma(vencidas, 'valor'))}` : 'para quitar hoje'}</div></div>
        <div class="metrica"><div class="metrica-rotulo">Juros e multa (estimado)</div><div class="metrica-valor">${moeda(soma(parcelas, (p) => (p.juros || 0) + (p.multa || 0)))}</div>
          <div class="mudo pequeno">${c.prcJuros ? `${String(c.prcJuros).replace('.', ',')}% ao dia após ${carencia} dias` : 'sem juros no cadastro'}</div></div>
        <div class="metrica"><div class="metrica-rotulo">Limite</div><div class="metrica-valor">${c.limite ? moeda(c.limite) : '—'}</div>
          <div class="mudo pequeno">${c.ultimoPagamento ? `último pagamento ${fmtData(c.ultimoPagamento)}` : ''}</div></div>
      </div>
    </section>

    ${parcelas.length ? `<section class="temp-dia cred-parcelas">
      <div class="temp-dia-titulo"><b>Parcelas em aberto</b>
        <span class="botoes so-tela"><button type="button" class="btn pequeno" data-marcar="vencidas">Marcar vencidas</button>
        <button type="button" class="btn pequeno" data-marcar="todas">Todas</button>
        <button type="button" class="btn pequeno" data-marcar="nenhuma">Limpar</button>
        <button type="button" class="btn pequeno" data-produtos title="Produtos vendidos nas parcelas e saldos marcados (sem marcar nenhum: tudo em aberto)">${icone('list-details')} <span data-produtos-rot>Produtos das notas</span></button></span></div>
      <table class="mini-tabela">
        <thead><tr><th class="so-tela"></th><th>Vencimento</th><th>Nota / parcela</th><th class="some-celular">Emissão</th>
          <th class="num">Valor</th><th class="num some-celular">Juros</th><th class="num">Total hoje</th></tr></thead>
        <tbody>${parcelas.map((p, i) => `<tr class="${p.dias > 0 ? 'com-alerta vencida' : p.dias === 0 ? 'hoje' : ''}">
          <td class="so-tela"><input type="checkbox" data-i="${i}" aria-label="Marcar parcela"></td>
          <td><b>${fmtData(p.vencimento)}</b><small>${textoAtraso(p.dias)}</small></td>
          <td>${p.saldo ? `<span class="cred-saldo">Saldo devedor</span><small>restou do pagamento de ${fmtData(p.emissao).slice(0, 5)}</small>`
            : `${p.nota}${p.totalParcelas > 1 ? ` · ${p.parcela}/${p.totalParcelas}` : ''}${p.tipo === 'D' ? ' <span class="selo-texto">D</span>' : ''}`}</td>
          <td class="some-celular">${fmtData(p.emissao)}</td>
          <td class="num">${moeda(p.valor)}</td>
          <td class="num some-celular">${p.juros || p.multa ? moeda((p.juros || 0) + (p.multa || 0)) : '<span class="mudo">—</span>'}</td>
          <td class="num"><b>${moeda(total(p))}</b></td></tr>`).join('')}</tbody>
        <tfoot>
          <tr class="cred-marcadas so-tela" hidden><td></td><td colspan="2"><b data-qtd-marcadas></b></td><td class="some-celular"></td>
            <td class="num" data-marc-valor></td><td class="num some-celular" data-marc-juros></td><td class="num"><b data-marc-total></b></td></tr>
          <tr><td class="so-tela"></td><td colspan="2"><b>Total em aberto</b></td><td class="some-celular"></td>
            <td class="num">${moeda(soma(parcelas, 'valor'))}</td><td class="num some-celular">${moeda(soma(parcelas, (p) => (p.juros || 0) + (p.multa || 0)))}</td>
            <td class="num"><b>${moeda(soma(parcelas, total))}</b></td></tr>
        </tfoot>
      </table>
    </section>
    <p class="mudo pequeno">Juros calculados até hoje como estimativa (${c.prcJuros ? `${String(c.prcJuros).replace('.', ',')}% ao dia` : 'sem juros'}, só depois de ${carencia} dias de atraso). O valor final é o do caixa do Trier.</p>`
    : `<div class="vazio cartao">${icone('circle-check')} Nada em aberto no crediário.</div>`}

    ${pagamentos.length ? `<section class="temp-dia">
      <div class="temp-dia-titulo"><b>Últimos pagamentos</b></div>
      <table class="mini-tabela"><thead><tr><th>Data</th><th class="num some-celular">Itens</th><th class="num some-celular">Baixado</th>
        <th class="num">Ficou saldo</th><th class="num">Pago</th></tr></thead>
      <tbody>${pagamentos.map((g) => `<tr><td>${fmtData(g.data)}<small>${hora(g.hora)}</small></td>
        <td class="num some-celular">${g.parcelas + (g.saldosPagos || 0)}</td>
        <td class="num some-celular">${moeda(g.baixado)}${g.juros + g.multa ? `<small>juros ${moeda(g.juros + g.multa)}</small>` : ''}</td>
        <td class="num">${g.saldoGerado ? `<span class="cred-saldo">${moeda(g.saldoGerado)}</span>` : '<span class="mudo">—</span>'}</td>
        <td class="num"><b>${moeda(g.recebido)}</b></td></tr>`).join('')}</tbody></table>
    </section>` : ''}`;

  // Marcar parcelas para somar o que o cliente vai pagar
  const caixas = $$('input[data-i]', corpo);
  const atualizar = () => {
    const marcadas = caixas.filter((x) => x.checked).map((x) => parcelas[x.dataset.i]);
    caixas.forEach((x) => x.closest('tr').classList.toggle('marcada', x.checked));
    const rot = $('[data-produtos-rot]', corpo);
    if (rot) rot.textContent = marcadas.length ? 'Produtos das marcadas' : 'Produtos das notas';
    const linha = $('.cred-marcadas', corpo);
    if (!linha) return;
    linha.hidden = !marcadas.length;
    $('[data-qtd-marcadas]', corpo).textContent = `${marcadas.length} marcada(s)`;
    $('[data-marc-valor]', corpo).textContent = moeda(soma(marcadas, 'valor'));
    $('[data-marc-juros]', corpo).textContent = moeda(soma(marcadas, (p) => (p.juros || 0) + (p.multa || 0)));
    $('[data-marc-total]', corpo).textContent = moeda(soma(marcadas, total));
  };
  caixas.forEach((x) => { x.onchange = atualizar; });
  $$('[data-marcar]', corpo).forEach((b) => {
    b.onclick = () => {
      caixas.forEach((x) => { x.checked = b.dataset.marcar === 'todas' || (b.dataset.marcar === 'vencidas' && parcelas[x.dataset.i].dias > 0); });
      atualizar();
    };
  });
  $$('tbody tr', corpo).forEach((tr) => {
    const x = $('input[data-i]', tr);
    if (x) tr.addEventListener('click', (e) => { if (e.target !== x) { x.checked = !x.checked; atualizar(); } });
  });
  const btnProdutos = $('[data-produtos]', corpo);
  if (btnProdutos) btnProdutos.onclick = () => {
    const marcadas = caixas.filter((x) => x.checked).map((x) => parcelas[x.dataset.i]);
    relatorioProdutos(c, marcadas.length ? marcadas : parcelas, !!marcadas.length);
  };
}

// ---------- Histórico de compras do cliente ----------
// Todas as compras do período (à vista e no crediário), agrupadas por nota, com os produtos. Padrão: últimos 3 meses.
function mesesAtras(n) {
  const [a, m, d] = hoje().split('-').map(Number);
  const ultimoDia = new Date(a, m - n, 0).getDate(); // 31/05 menos 3 meses = 28/02, não 03/03
  const alvo = new Date(a, m - 1 - n, Math.min(d, ultimoDia), 12);
  return `${alvo.getFullYear()}-${String(alvo.getMonth() + 1).padStart(2, '0')}-${String(alvo.getDate()).padStart(2, '0')}`;
}
const PERIODOS_HIST = [[3, '3 meses'], [6, '6 meses'], [12, '1 ano']];
const FORMA_PAGTO = { 1: 'À vista', 4: 'Crediário' };
const formasTxt = (formas) => [...new Set((formas || []).map((f) => FORMA_PAGTO[f] || 'Outra forma'))].join(' + ');

async function abaHistorico(corpo, id) {
  estado.histDe ||= mesesAtras(3);
  estado.histAte ||= hoje();
  corpo.innerHTML = `<a class="voltar so-tela" href="#aba=historico">${icone('arrow-left')} Buscar outro cliente</a>
    <div class="filtros so-tela">
      <label class="filtro-data">De <input type="date" value="${estado.histDe}" data-f="histDe"></label>
      <label class="filtro-data">Até <input type="date" value="${estado.histAte}" data-f="histAte"></label>
      ${PERIODOS_HIST.map(([n, rot]) => `<button type="button" class="btn" data-meses="${n}">${rot}</button>`).join('')}
    </div>
    <div class="cred-corpo" data-resultado></div>`;
  const resultado = $('[data-resultado]', corpo);
  let pedido = 0;

  const carregar = async () => {
    const meu = ++pedido;
    const { histDe: de, histAte: ate } = estado;
    if (!de || !ate || ate < de) {
      resultado.innerHTML = `<div class="alerta atencao">${icone('calendar')}<span>Informe as duas datas, com a inicial antes da final.</span></div>`;
      return;
    }
    resultado.innerHTML = `<div class="vazio">${icone('loader-2 girar')} Carregando…</div>`;
    try {
      const r = await api(`/clientes/${id}/compras?de=${de}&ate=${ate}`);
      if (meu !== pedido) return;
      // Ponte antiga (antes da 2.7) não conhece a rota e devolve a tela do cliente, sem os itens
      resultado.innerHTML = r.itens ? desenharHistorico(r, de, ate)
        : `<div class="alerta atencao">${icone('plug-connected-x')}<span>A ponte deste computador está desatualizada (precisa da versão 2.7). Feche a janela da ponte e abra de novo.</span></div>`;
      if (r.itens?.length) ligarSelecao(resultado, r, de, ate);
    } catch (e) {
      if (meu === pedido) resultado.innerHTML = telaErro(e);
    }
  };
  $$('[data-f]', corpo).forEach((el) => { el.onchange = () => { estado[el.dataset.f] = el.value; carregar(); }; });
  $$('[data-meses]', corpo).forEach((b) => {
    b.onclick = () => {
      estado.histDe = mesesAtras(Number(b.dataset.meses));
      estado.histAte = hoje();
      $$('[data-f]', corpo).forEach((el) => { el.value = estado[el.dataset.f]; });
      carregar();
    };
  });
  await carregar();
}

function desenharHistorico({ cliente: c, itens }, de, ate) {
  const notas = new Map();
  const indice = new Map(itens.map((i, k) => [i, k]));
  for (const i of itens) {
    const chave = `${i.filial}-${i.nota}`;
    if (!notas.has(chave)) notas.set(chave, { ...i, itens: [] });
    notas.get(chave).itens.push(i);
  }
  const lista = [...notas.values()].map((n) => ({ ...n, total: soma(n.itens, 'total') }));
  const compras = lista.filter((n) => !n.devolucao);
  const devolucoes = lista.filter((n) => n.devolucao);
  const comprado = soma(compras, 'total');
  const devolvido = soma(devolucoes, 'total');

  return `<section class="cartao cred-cliente">
      <div class="cred-cliente-topo">
        <div><h2>${esc(c.nome)}</h2>
          <div class="mudo">Cód. ${c.id}${c.cpf ? ` · ${esc(c.cpf)}` : ''}${c.telefone ? ` · ${esc(c.telefone)}` : ''}</div>
          <div class="mudo">Compras de ${fmtData(de)} a ${fmtData(ate)}</div></div>
        <div class="botoes so-tela">${itens.length ? `<button type="button" class="btn" data-selecionar aria-pressed="false">${icone('list-check')} Selecionar para relatório</button>` : ''}
          <a class="btn" href="#cliente=${c.id}">${icone('wallet')} Ver crediário</a></div>
      </div>
      <div class="metricas cred-metricas">
        <div class="metrica"><div class="metrica-rotulo">Total comprado</div><div class="metrica-valor">${moeda(comprado - devolvido)}</div>
          <div class="mudo pequeno">${devolvido ? `já sem ${moeda(devolvido)} devolvidos` : 'à vista e no crediário'}</div></div>
        <div class="metrica"><div class="metrica-rotulo">Compras</div><div class="metrica-valor">${compras.length}</div>
          <div class="mudo pequeno">${devolucoes.length ? `${devolucoes.length} devolução(ões)` : ''}</div></div>
        <div class="metrica"><div class="metrica-rotulo">Média por compra</div><div class="metrica-valor">${compras.length ? moeda(comprado / compras.length) : '—'}</div></div>
        <div class="metrica"><div class="metrica-rotulo">Última compra</div><div class="metrica-valor">${compras.length ? fmtData(compras[0].data) : '—'}</div>
          <div class="mudo pequeno">no período</div></div>
      </div>
    </section>
    ${lista.length ? `<section class="temp-dia"><table class="mini-tabela cred-historico">
      <thead><tr><th>Produto</th><th class="num">Qtd.</th><th class="num">Valor</th></tr></thead>
      ${lista.map((n) => {
        const sinal = n.devolucao ? -1 : 1;
        return `<tbody><tr class="cred-grupo"><td colspan="2"><input type="checkbox" class="cred-sel so-tela" data-nota aria-label="Marcar a nota ${n.nota} inteira"><b>${fmtData(n.data)}</b> ${hora(n.hora)} · nota ${n.nota}${n.devolucao
          ? ' <span class="selo-texto atencao">Devolução</span>' : formasTxt(n.formas) ? ` · ${formasTxt(n.formas)}` : ''}</td>
          <td class="num"><b>${moeda(n.total * sinal)}</b></td></tr>
          ${n.itens.map((i) => `<tr><td><input type="checkbox" class="cred-sel so-tela" data-item="${indice.get(i)}" aria-label="Marcar ${esc(i.produto || `Produto ${i.produtoId}`)}">${esc(i.produto || `Produto ${i.produtoId}`)}</td><td class="num">${qtdTxt(i.quantidade * sinal)}</td>
            <td class="num">${moeda(i.total * sinal)}</td></tr>`).join('')}</tbody>`;
      }).join('')}</table></section>
      <p class="mudo pequeno">Só aparecem as compras em que o cliente foi identificado na venda.</p>
      <div class="cred-barra-sel so-tela" data-barra hidden>
        <div><b data-sel-resumo></b><small data-sel-aviso class="cred-saldo"></small></div>
        <span class="botoes"><button type="button" class="btn" data-sel="todas">Marcar todas</button>
          <button type="button" class="btn" data-sel="nenhuma">Limpar</button>
          <button type="button" class="btn pri" data-sel-imprimir disabled>${icone('printer')} Imprimir relatório</button></span>
      </div>`
    : '<div class="vazio cartao">Nenhuma compra deste cliente nesse período.</div>'}`;
}

// ---------- Relatório de compras para o cliente (seleção no Histórico) ----------
// O botão "Selecionar para relatório" liga os quadradinhos: marca a nota inteira ou só alguns produtos.
const nomeItem = (i) => i.produto || `Produto ${i.produtoId}`;
const valorItem = (i) => (i.devolucao ? -i.total : i.total);

function ligarSelecao(el, dados, de, ate) {
  const { itens } = dados;
  const tabela = $('.cred-historico', el);
  const barra = $('[data-barra]', el);
  const botao = $('[data-selecionar]', el);
  const btnImprimir = $('[data-sel-imprimir]', el);
  const caixas = $$('[data-item]', tabela);
  const marcados = () => caixas.filter((x) => x.checked).map((x) => itens[x.dataset.item]);

  const atualizar = () => {
    for (const grupo of tabela.tBodies) {
      const doGrupo = $$('[data-item]', grupo);
      const n = doGrupo.filter((x) => x.checked).length;
      const daNota = $('[data-nota]', grupo);
      daNota.checked = n === doGrupo.length;
      daNota.indeterminate = n > 0 && n < doGrupo.length;
      doGrupo.forEach((x) => x.closest('tr').classList.toggle('marcada', x.checked));
    }
    const sel = marcados();
    $('[data-sel-resumo]', barra).textContent = sel.length ? `${sel.length} produto(s) · ${moeda(soma(sel, valorItem))}` : 'Marque as compras ou os produtos';
    // Compra marcada com devolução do mesmo produto de fora: o relatório sairia com valor a mais
    const comprados = new Set(sel.filter((i) => !i.devolucao).map((i) => i.produtoId));
    const faltando = itens.filter((i) => i.devolucao && comprados.has(i.produtoId) && !sel.includes(i));
    $('[data-sel-aviso]', barra).textContent = faltando.length ? `Há devolução não marcada: ${[...new Set(faltando.map(nomeItem))].join(', ')}`
      : dados.farmacia ? '' : 'Ponte desatualizada: o cabeçalho sai só com o nome da farmácia. Atualize para a versão 2.8.';
    btnImprimir.disabled = !sel.length;
  };
  const marcar = (xs, valor) => { xs.forEach((x) => { x.checked = valor; }); atualizar(); };

  botao.onclick = () => {
    const ligado = tabela.classList.toggle('selecionando');
    barra.hidden = !ligado;
    botao.setAttribute('aria-pressed', ligado);
    botao.innerHTML = ligado ? `${icone('x')} Cancelar seleção` : `${icone('list-check')} Selecionar para relatório`;
    marcar(caixas, false);
  };
  // A linha inteira marca; a linha da nota marca todos os produtos dela
  tabela.addEventListener('click', (e) => {
    const tr = e.target.closest('tbody tr');
    if (!tr || !tabela.classList.contains('selecionando')) return;
    const x = $('.cred-sel', tr);
    if (e.target !== x) x.checked = !x.checked;
    if ('nota' in x.dataset) marcar($$('[data-item]', tr.parentElement), x.checked);
    else atualizar();
  });
  $$('[data-sel]', barra).forEach((b) => { b.onclick = () => marcar(caixas, b.dataset.sel === 'todas'); });
  btnImprimir.onclick = () => imprimirRelatorioCompras(dados, marcados(), de, ate);
}

// Dados da filial em uso no cadastro do Trier (a ponte manda em farmacia)
function cabecalhoFarmacia(f) {
  if (!f) return `<header class="rel-farmacia"><b>${esc(NOME_FARMACIA)}</b></header>`;
  const linha = (...partes) => { const t = partes.filter(Boolean).join(' · '); return t ? `<div>${esc(t)}</div>` : ''; };
  return `<header class="rel-farmacia"><b>${esc(NOME_FARMACIA || f.nome)}</b>
    ${linha(f.razaoSocial, f.cnpj && `CNPJ ${f.cnpj}`, f.inscEstadual && `IE ${f.inscEstadual}`)}
    ${linha(...enderecoCompleto(f))}
    ${linha(f.telefone && `Telefone ${f.telefone}`, f.email)}</header>`;
}

function imprimirRelatorioCompras({ farmacia, cliente: c, itens }, sel, de, ate) {
  const ordem = [...sel].sort((a, b) => `${a.data}${a.hora}`.localeCompare(`${b.data}${b.hora}`)); // da mais antiga para a mais nova
  const corpo = `<div class="rel-cliente">
      <div><b>Cliente:</b> ${esc(c.nome)}</div>
      ${c.cpf ? `<div><b>CPF/CNPJ:</b> ${esc(c.cpf)}</div>` : ''}
      <div><b>Período:</b> ${fmtData(de)} a ${fmtData(ate)}</div></div>
    <table class="rel-compras">
      <thead><tr><th>Data</th><th>Venda nº</th><th>Produto</th><th>Pagamento</th><th class="num">Qtd.</th><th class="num">Valor</th></tr></thead>
      <tbody>${ordem.map((i) => `<tr><td>${fmtData(i.data)}</td><td>${i.nota}</td><td>${esc(nomeItem(i))}</td>
        <td>${i.devolucao ? 'Devolução' : esc(formasTxt(i.formas))}</td>
        <td class="num">${qtdTxt(i.devolucao ? -i.quantidade : i.quantidade)}</td><td class="num">${moeda(valorItem(i))}</td></tr>`).join('')}
        <tr class="rel-total"><td colspan="5">Total</td><td class="num">${moeda(soma(ordem, valorItem))}</td></tr></tbody>
    </table>
    <p class="rel-nota">${sel.length < itens.length ? 'Este relatório contém somente os itens selecionados do período. ' : ''}Documento sem valor fiscal.</p>`;
  const emitido = new Date().toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' });
  imprimirFolha('Relatório de compras', '', corpo, `<div class="rel-assinatura"><div>Emitido em ${esc(emitido)}</div>
    <div class="rel-linha">${esc(NOME_FARMACIA || farmacia?.nome || '')}<br>Carimbo e assinatura</div></div>`, cabecalhoFarmacia(farmacia));
}

// ---------- Produtos das notas (relatório Data | Produto | Qtd. | Valor total) ----------
// Uma nota com várias parcelas entra uma vez só. Saldo devedor não tem nota própria: a ponte (2.3) segue os
// pagamentos parciais até as notas de origem e devolve os itens mais recentes até fechar o valor do saldo
// (o último item pode entrar só em parte). Sem origem rastreável, usa as últimas compras no crediário (aproximado).
const qtdTxt = (n) => fmtNum(n, n % 1 ? 2 : 0);
const linhaItem = (i, valor, extra = '') => `<tr><td>${fmtData(i.data)}<small>nota ${i.nota}</small></td>
  <td>${esc(i.produto || `Produto ${i.produtoId}`)}${extra}</td>
  <td class="num">${qtdTxt(i.quantidade)}</td><td class="num">${moeda(valor)}</td></tr>`;

async function relatorioProdutos(c, escolhidas, soMarcadas) {
  const notas = [...new Set(escolhidas.filter((p) => !p.saldo && p.nota).map((p) => p.nota))];
  const saldos = escolhidas.filter((p) => p.saldo && p.reciboOrigem);
  const conteudo = html(`<div class="cred-produtos"><div data-dados><div class="vazio">${icone('loader-2 girar')} Carregando…</div></div></div>`);
  abrirDialogo(`Produtos ${soMarcadas ? 'das parcelas marcadas' : 'do que está em aberto'}`, conteudo);
  const dados = $('[data-dados]', conteudo);
  let itens = [];
  let grupos = [];
  try {
    if (notas.length) itens = await api(`/clientes/${c.id}/itens?notas=${notas.join(',')}`);
    grupos = await Promise.all(saldos.map(async (p) => {
      try { return { p, r: await api(`/clientes/${c.id}/saldo?recibo=${p.reciboOrigem}`) }; } catch (e) { return { p, erro: e }; }
    }));
  } catch (e) { dados.innerHTML = telaErro(e); return; }

  // Saldos: um bloco por saldo, com os itens que fecham o valor
  let totalSaldos = 0, qtdSaldos = 0, temAproximado = false, falhou = false;
  const blocos = grupos.map(({ p, r, erro }) => {
    const titulo = `<tr class="cred-grupo"><td colspan="4"><b>Saldo devedor de ${fmtData(p.emissao)}</b> · ${moeda(p.valor)}</td></tr>`;
    if (erro || !r) {
      falhou = true;
      totalSaldos += p.valor;
      return `${titulo}<tr><td colspan="3" class="mudo">Não consegui buscar os itens deste saldo${erro ? ` (${esc(erro.message)})` : ''}.</td><td class="num">${moeda(p.valor)}</td></tr>`;
    }
    totalSaldos += r.valor;
    qtdSaldos += soma(r.itens, 'quantidade');
    temAproximado ||= r.itens.some((i) => i.aproximado);
    return titulo + r.itens.map((i) => linhaItem(i, i.considerado,
      `${i.considerado < i.total - 0.004 ? `<small>parte de ${moeda(i.total)}</small>` : ''}${i.aproximado ? '<small>* compra anterior ao saldo</small>' : ''}`)).join('')
      + (r.semItens > 0 ? `<tr><td colspan="3" class="mudo">Sem itens identificados</td><td class="num">${moeda(r.semItens)}</td></tr>` : '');
  }).join('');

  const partes = [notas.length ? `${notas.length} nota(s): ${notas.join(', ')}` : '', saldos.length ? `${saldos.length} saldo(s) devedor(es)` : ''].filter(Boolean);
  const descricao = `${c.nome} · ${partes.join(' + ') || 'nada marcado'}`;
  const tabela = `<table class="mini-tabela cred-produtos-tabela">
      <thead><tr><th>Data</th><th>Nome do produto</th><th class="num">Quantidade</th><th class="num">Valor total</th></tr></thead>
      <tbody>${notas.length && saldos.length ? '<tr class="cred-grupo"><td colspan="4"><b>Notas</b></td></tr>' : ''}
        ${itens.map((i) => linhaItem(i, i.total)).join('')}
        ${notas.length && !itens.length ? '<tr><td colspan="4" class="vazio-cel">Nenhum produto encontrado nessas notas.</td></tr>' : ''}
        ${blocos}</tbody>
      <tfoot><tr><td colspan="2"><b>Total</b></td><td class="num"><b>${qtdTxt(soma(itens, 'quantidade') + qtdSaldos)}</b></td>
        <td class="num"><b>${moeda(soma(itens, 'total') + totalSaldos)}</b></td></tr></tfoot></table>`;
  dados.innerHTML = `<p class="mudo pequeno">${esc(descricao)}</p>
    ${notas.length || saldos.length ? `<div class="tabela-rolagem">${tabela}</div>` : `<div class="vazio">Nada para mostrar.</div>`}
    <p class="mudo pequeno">Valores da venda (com desconto). O total das notas pode diferir do que está em aberto se parte já foi paga ou se houve entrada.
      ${saldos.length ? ' No saldo devedor entram os itens mais recentes das compras que ele carrega, até fechar o valor; o último pode entrar só em parte.' : ''}
      ${temAproximado ? ' * Sem como rastrear a origem, foram usadas as últimas compras no crediário antes do saldo.' : ''}
      ${falhou ? ' Atualize a ponte para ver os itens dos saldos.' : ''}</p>
    <div class="botoes"><button type="button" class="btn primario" data-imprimir-produtos>${icone('printer')} Imprimir</button></div>`;
  $('[data-imprimir-produtos]', dados).onclick = () => imprimirFolha('Produtos comprados no crediário', `${NOME_FARMACIA} · ${descricao}`, tabela, ' ');
}

// ---------- Ficha de cadastro (botão "i") ----------
const SEXO = { F: 'Feminino', M: 'Masculino' };

function idade(nasc) {
  const [a, m, d] = String(nasc).split('-').map(Number);
  const h = new Date();
  const anos = h.getFullYear() - a - ((h.getMonth() + 1 < m || (h.getMonth() + 1 === m && h.getDate() < d)) ? 1 : 0);
  return anos > 0 && anos < 120 ? anos : null;
}
const cepFmt = (c) => (/^\d{8}$/.test(c || '') ? `${c.slice(0, 5)}-${c.slice(5)}` : c);

function enderecoCompleto(f) {
  const l1 = [f.endereco, f.numero].filter(Boolean).join(', ') + (f.complemento ? ` - ${f.complemento}` : '');
  const l2 = [f.bairro, [f.cidade, f.uf].filter(Boolean).join('/')].filter(Boolean).join(' - ');
  return [l1, l2, f.cep ? `CEP ${cepFmt(f.cep)}` : ''].filter(Boolean);
}

function fichaHtml(f) {
  const linha = (rot, val) => (val || val === 0 ? `<div><dt>${esc(rot)}</dt><dd>${val}</dd></div>` : '');
  const secao = (titulo, ic, conteudo) => (conteudo.trim() ? `<section class="ficha-secao"><h3>${icone(ic)} ${esc(titulo)}</h3><dl class="campos">${conteudo}</dl></section>` : '');
  const anos = f.nascimento && idade(f.nascimento);
  const zap = linkWhatsapp(f.celular || f.fone, `Olá, ${primeiroNome(f.nome)}! Aqui é ${NOME_FARMACIA ? `da ${NOME_FARMACIA}` : 'da farmácia'}.`);
  const tel = (n) => (n ? `<a href="tel:${esc(n.replace(/\D/g, ''))}">${esc(n)}</a>` : '');
  const end = enderecoCompleto(f);
  const mapa = end.length ? `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(end.join(', '))}` : '';

  return `<div class="ficha">
    ${secao('Identificação', 'id', linha('Código', f.id) + linha('CPF', esc(f.cpf)) +
      linha('RG', f.rg ? esc([f.rg, [f.rgOrgao, f.rgUf].filter(Boolean).join('/')].filter(Boolean).join(' · ')) : '') +
      linha('Nascimento', f.nascimento ? `${fmtData(f.nascimento)}${anos ? ` · ${anos} anos` : ''}` : '') +
      linha('Sexo', SEXO[f.sexo] || '') + linha('Mãe', esc(f.mae)) + linha('Pai', esc(f.pai)) + linha('Cônjuge', esc(f.conjuge)) +
      linha('Responsável legal', esc(f.responsavel)) + linha('Profissão', esc(f.profissao)))}
    ${secao('Contato', 'phone', linha('Celular', tel(f.celular)) + linha('Telefone', tel(f.fone)) +
      linha('Tel. trabalho', tel(f.foneTrabalho)) + linha('Trabalha em', esc(f.trabalho)) +
      linha('E-mail', f.email ? `<a href="mailto:${esc(f.email)}">${esc(f.email)}</a>` : ''))}
    ${end.length ? `<section class="ficha-secao"><h3>${icone('map-pin')} Endereço</h3>
      <p class="ficha-endereco">${end.map(esc).join('<br>')}</p>
      <a class="link" href="${esc(mapa)}" target="_blank" rel="noopener">${icone('map')} Ver no mapa</a></section>` : ''}
    <div class="acoes">
      ${zap ? `<a class="btn whats" href="${esc(zap)}" target="_blank" rel="noopener">${icone('brand-whatsapp')} WhatsApp</a>` : ''}
      <button type="button" class="btn" data-copiar>${icone('copy')} Copiar dados</button>
    </div>
  </div>`;
}

async function abrirCadastro(id) {
  const conteudo = html(`<div class="ficha-carregando"><div class="vazio">${icone('loader-2 girar')} Buscando o cadastro no Trier…</div></div>`);
  const { dlg, fechar } = abrirDialogo('Cadastro do cliente', conteudo);
  // Clique fora da janela (no fundo escuro) fecha
  dlg.addEventListener('click', (e) => { if (e.target === dlg) fechar(); });
  try {
    const f = await api(`/clientes/${id}/cadastro`);
    conteudo.innerHTML = fichaHtml(f);
    $('[data-copiar]', conteudo).onclick = async () => {
      const texto = [f.nome, f.cpf && `CPF: ${f.cpf}`, (f.celular || f.fone) && `Tel.: ${[f.celular, f.fone].filter(Boolean).join(' / ')}`,
        ...enderecoCompleto(f)].filter(Boolean).join('\n');
      try { await navigator.clipboard.writeText(texto); toast('Dados copiados', 'ok'); } catch { toast('Não consegui copiar', 'erro'); }
    };
  } catch (e) {
    // Ponte antiga (antes da 1.5) não tem a rota do cadastro
    conteudo.innerHTML = /Endereço não encontrado/.test(e.message || '')
      ? `<div class="alerta atencao">${icone('plug-connected-x')}<span>A ponte deste computador está desatualizada (precisa da versão 1.5). Feche a janela da ponte e abra de novo.</span></div>`
      : telaErro(e);
  }
}

// ---------- Recebimentos (conferência) ----------
async function abaRecebimentos(corpo) {
  estado.de ||= hoje();
  estado.ate ||= estado.de;
  corpo.innerHTML = `<div class="filtros">
      <label class="filtro-data">De <input type="date" value="${estado.de}" data-f="de"></label>
      <label class="filtro-data">Até <input type="date" value="${estado.ate}" data-f="ate"></label>
      <button type="button" class="btn" data-hoje>Hoje</button>
      <button type="button" class="btn" data-ontem>Ontem</button>
    </div>
    <div data-resultado><div class="vazio">${icone('loader-2 girar')} Carregando…</div></div>`;
  const resultado = $('[data-resultado]', corpo);

  const carregar = async () => {
    resultado.innerHTML = `<div class="vazio">${icone('loader-2 girar')} Carregando…</div>`;
    try {
      const { recebimentos, caixas } = await api(`/recebimentos?de=${estado.de}&ate=${estado.ate}`);
      resultado.innerHTML = desenharRecebimentos(recebimentos, caixas);
    } catch (e) {
      resultado.innerHTML = telaErro(e);
    }
  };
  $$('[data-f]', corpo).forEach((el) => {
    el.onchange = () => {
      estado[el.dataset.f] = el.value;
      if (el.dataset.f === 'de' && (!estado.ate || estado.ate < el.value)) { estado.ate = el.value; $('[data-f="ate"]', corpo).value = el.value; }
      if (estado.de && estado.ate) carregar();
    };
  });
  const definirDia = (d) => { estado.de = estado.ate = d; $('[data-f="de"]', corpo).value = d; $('[data-f="ate"]', corpo).value = d; carregar(); };
  $('[data-hoje]', corpo).onclick = () => definirDia(hoje());
  $('[data-ontem]', corpo).onclick = () => { const d = new Date(`${hoje()}T12:00`); d.setDate(d.getDate() - 1); definirDia(d.toISOString().slice(0, 10)); };
  await carregar();
}

function desenharRecebimentos(lista, caixas) {
  const validos = lista.filter((r) => !r.cancelado);
  const cancelados = lista.filter((r) => r.cancelado);
  if (!lista.length) return '<div class="vazio cartao">Nenhum recebimento de crediário nesse período.</div>';
  const encargos = (r) => (r.juros || 0) + (r.multa || 0);
  const infoCaixa = new Map(caixas.map((c) => [c.caixa, c]));
  const porCaixa = new Map();
  for (const r of lista) {
    if (!porCaixa.has(r.caixa)) porCaixa.set(r.caixa, []);
    porCaixa.get(r.caixa).push(r);
  }
  const variosDias = new Set(lista.map((r) => r.data)).size > 1;

  return `<div class="metricas cred-metricas">
      <div class="metrica"><div class="metrica-rotulo">Total recebido</div><div class="metrica-valor">${moeda(soma(validos, 'recebido'))}</div>
        <div class="mudo pequeno">${validos.length} recebimento(s)</div></div>
      <div class="metrica"><div class="metrica-rotulo">Parcelas e saldos baixados</div><div class="metrica-valor">${moeda(soma(validos, 'original'))}</div>
        <div class="mudo pequeno">${soma(validos, 'parcelas')} parcela(s)${soma(validos, 'saldosPagos') ? ` + ${soma(validos, 'saldosPagos')} saldo(s)` : ''}</div></div>
      <div class="metrica"><div class="metrica-rotulo">Juros e multa</div><div class="metrica-valor">${moeda(soma(validos, encargos))}</div>
        <div class="mudo pequeno">${soma(validos, 'desconto') ? `descontos ${moeda(soma(validos, 'desconto'))}` : 'sem descontos'}</div></div>
      <div class="metrica"><div class="metrica-rotulo">Ficou de saldo devedor</div><div class="metrica-valor">${moeda(soma(validos, 'saldoGerado'))}</div>
        <div class="mudo pequeno">pagamentos parciais (fora do total)</div></div>
      ${cancelados.length ? `<div class="metrica perigo"><div class="metrica-rotulo">Cancelados</div><div class="metrica-valor">${moeda(soma(cancelados, 'recebido'))}</div>
        <div class="mudo pequeno">${cancelados.length} — fora do total</div></div>` : ''}
    </div>
    ${[...porCaixa.entries()].map(([num, rs]) => {
      const cx = infoCaixa.get(num);
      const ok = rs.filter((r) => !r.cancelado);
      return `<section class="temp-dia">
        <div class="temp-dia-titulo"><b>Caixa ${num ?? '—'}</b>
          <span class="mudo">${cx ? `aberto ${fmtData(cx.abertoEm).slice(0, 5)} ${hora(cx.abertoAs)}${cx.fechadoEm ? ` · fechado ${fmtData(cx.fechadoEm).slice(0, 5)} ${hora(cx.fechadoAs)}` : ' · aberto agora'}` : ''}</span>
          <span class="cred-subtotal">${moeda(soma(ok, 'recebido'))}</span></div>
        <table class="mini-tabela">
          <thead><tr><th>Hora</th><th>Cliente</th><th class="num some-celular">Itens</th><th class="num some-celular">Valor</th><th class="num">Juros</th>
            <th class="num some-celular">Ficou saldo</th><th class="num">Recebido</th></tr></thead>
          <tbody>${rs.map((r) => `<tr class="${r.cancelado ? 'cancelado' : ''}" data-href="#cliente=${r.clienteId}">
            <td>${variosDias ? `${fmtData(r.data).slice(0, 5)} ` : ''}${hora(r.hora)}</td>
            <td><a href="#cliente=${r.clienteId}">${esc(r.cliente || `Cliente ${r.clienteId}`)}</a>
              ${r.cancelado ? '<small class="cred-vencido">recebimento cancelado</small>' : ''}</td>
            <td class="num some-celular" title="${r.parcelas} parcela(s)${r.saldosPagos ? `, ${r.saldosPagos} saldo(s) devedor(es)` : ''}">${r.parcelas + (r.saldosPagos || 0)}</td>
            <td class="num some-celular">${moeda(r.original)}</td>
            <td class="num">${encargos(r) ? moeda(encargos(r)) : '<span class="mudo">—</span>'}</td>
            <td class="num some-celular">${r.saldoGerado ? `<span class="cred-saldo">${moeda(r.saldoGerado)}</span>` : '<span class="mudo">—</span>'}</td>
            <td class="num"><b>${moeda(r.recebido)}</b>${r.saldoGerado ? '<small class="so-celular cred-saldo">parcial</small>' : ''}</td></tr>`).join('')}</tbody>
        </table></section>`;
    }).join('')}`;
}

// ---------- Em atraso ----------
async function abaAtrasados(corpo) {
  corpo.innerHTML = `<div class="filtros">
      <div class="busca">${icone('search')}<input type="search" placeholder="Filtrar por nome" value="${esc(estado.filtroAtraso)}" data-filtro></div>
      <label class="filtro-data">Atrasado há
        <select data-dias>${[['1', '1 dia ou mais'], ['30', '30+ dias'], ['60', '60+ dias'], ['90', '90+ dias'], ['180', '180+ dias'], ['365', '1 ano ou mais']]
          .map(([v, t]) => `<option value="${v}" ${estado.diasAtraso === v ? 'selected' : ''}>${t}</option>`).join('')}</select></label>
    </div>
    <div data-resultado><div class="vazio">${icone('loader-2 girar')} Carregando…</div></div>`;
  const resultado = $('[data-resultado]', corpo);
  let lista = [];

  const desenhar = () => {
    const termo = normalizar(estado.filtroAtraso.trim());
    const vis = termo ? lista.filter((c) => normalizar(c.nome).includes(termo)) : lista;
    if (!lista.length) { resultado.innerHTML = '<div class="vazio cartao">Nenhum cliente em atraso. 🎉</div>'; return; }
    const farmacia = NOME_FARMACIA ? `da ${NOME_FARMACIA}` : 'da farmácia';
    // Ponte antiga (antes da 1.3) não manda o total com juros
    const comJuros = lista.some((c) => c.comJuros != null);
    resultado.innerHTML = `<div class="metricas cred-metricas">
        <div class="metrica perigo"><div class="metrica-rotulo">Total vencido</div><div class="metrica-valor">${moeda(soma(vis, 'vencido'))}</div></div>
        ${comJuros ? `<div class="metrica perigo"><div class="metrica-rotulo">Total com juros</div><div class="metrica-valor">${moeda(soma(vis, 'comJuros'))}</div></div>` : ''}
        <div class="metrica"><div class="metrica-rotulo">Clientes</div><div class="metrica-valor">${vis.length}</div></div>
        <div class="metrica"><div class="metrica-rotulo">Parcelas vencidas</div><div class="metrica-valor">${soma(vis, 'parcelas')}</div></div>
      </div>
      <section class="temp-dia"><table class="mini-tabela">
        <thead><tr><th>Cliente</th><th>Mais antiga</th><th class="num some-celular">Parcelas</th><th class="num">Vencido</th><th class="some-celular">Último pagto.</th><th class="so-tela"></th></tr></thead>
        <tbody>${vis.map((c) => {
          const zap = linkWhatsapp(c.telefone, `Olá, ${primeiroNome(c.nome)}! Aqui é ${farmacia}. Consta no seu crediário um valor em aberto desde ${fmtData(c.maisAntigo)}. Quando puder, passe na farmácia ou fale com a gente por aqui para combinarmos. Obrigado!`);
          return `<tr data-href="#cliente=${c.id}">
            <td><a href="#cliente=${c.id}">${esc(c.nome || `Cliente ${c.id}`)}</a>${c.bloqueado ? ' <span class="selo-texto perigo">Bloqueado</span>' : ''}<small>Cód. ${c.id}${c.saldos ? ` · ${c.saldos} saldo(s) devedor(es)` : ''}</small></td>
            <td>${fmtData(c.maisAntigo)}<small>${c.dias} dias</small></td>
            <td class="num some-celular">${c.parcelas}</td>
            <td class="num"><b>${moeda(c.vencido)}</b>${c.comJuros != null ? `<small class="cred-vencido">${moeda(c.comJuros)} com juros</small>` : ''}</td>
            <td class="some-celular">${c.ultimoPagamento ? fmtData(c.ultimoPagamento) : '<span class="mudo">—</span>'}</td>
            <td class="so-tela">${zap ? `<a class="btn icone whats" href="${esc(zap)}" target="_blank" rel="noopener" title="Cobrar pelo WhatsApp" aria-label="Cobrar pelo WhatsApp">${icone('brand-whatsapp')}</a>` : ''}</td></tr>`;
        }).join('')}</tbody></table></section>`;
  };

  const carregar = async () => {
    resultado.innerHTML = `<div class="vazio">${icone('loader-2 girar')} Carregando…</div>`;
    try {
      lista = await api(`/atrasados?dias=${estado.diasAtraso}`);
      desenhar();
    } catch (e) {
      resultado.innerHTML = telaErro(e);
    }
  };
  $('[data-dias]', corpo).onchange = (e) => { estado.diasAtraso = e.target.value; carregar(); };
  $('[data-filtro]', corpo).oninput = (e) => { estado.filtroAtraso = e.target.value; desenhar(); };
  await carregar();
}

iniciar({
  atual: 'crediario',
  modulos: ['crediario'],
  titulo: 'o Crediário',
  montar: async (main) => {
    window.addEventListener('hashchange', () => { window.scrollTo(0, 0); paginaCrediario(main); });
    await paginaCrediario(main);
  },
});
