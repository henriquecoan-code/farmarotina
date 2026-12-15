// Dados fictícios do crediário para o modo demonstração (sem ponte nem banco)
import { diasAtras } from '../../js/util.js';

const CARENCIA = 10;
const dia = (n) => diasAtras(n); // n > 0 = passado, n < 0 = futuro

const CLIENTES = [
  { id: 1201, nome: 'MARIA APARECIDA DA SILVA', cpf: '123.456.789-00', telefone: '(11) 98888-1111', prcJuros: 0.16, prcMulta: 0, limite: 500,
    parcelas: [[35, 89.9, 4021, 2, 2], [5, 64.5, 4188, 1, 1], [-25, 120.4, 4302, 1, 2], [-55, 120.4, 4302, 2, 2], [20, 36.28, 'saldo']] },
  { id: 877, nome: 'JOSE CARLOS PEREIRA', cpf: '987.654.321-00', telefone: '(11) 97777-2222', prcJuros: 0.16, prcMulta: 0, limite: 800,
    parcelas: [[95, 210, 3650, 1, 1], [64, 45.8, 3810, 1, 1]] },
  { id: 1530, nome: 'ANA PAULA SOUZA', cpf: '111.222.333-44', telefone: '(11) 96666-3333', prcJuros: 0.1, prcMulta: 0, limite: 300,
    parcelas: [[-12, 75.3, 4410, 1, 1]] },
  { id: 342, nome: 'ANTONIO MARCOS OLIVEIRA', cpf: '555.666.777-88', telefone: '', prcJuros: 0.16, prcMulta: 0, limite: 400, bloqueado: true,
    parcelas: [[210, 152.75, 2911, 1, 1], [180, 98.4, 3001, 1, 1]] },
  { id: 990, nome: 'MARIA JOSE FERREIRA', cpf: '222.333.444-55', telefone: '(11) 95555-4444', prcJuros: 0.16, prcMulta: 0, limite: 600, parcelas: [] },
];

function parcelasDe(c) {
  return c.parcelas.map(([atraso, valor, nota, parcela, total]) => {
    const dias = atraso;
    const juros = dias > CARENCIA ? Math.round(valor * c.prcJuros / 100 * dias * 100) / 100 : 0;
    // Saldo devedor: o que sobrou de um pagamento parcial
    if (nota === 'saldo') return { saldo: true, emissao: dia(atraso), vencimento: dia(atraso), valor, dias, juros, multa: 0, reciboOrigem: 85990 };
    return { saldo: false, nota, parcela, totalParcelas: total, tipo: 'V', emissao: dia(atraso + 30 * parcela), vencimento: dia(atraso), valor, dias, juros, multa: 0 };
  }).sort((a, b) => a.vencimento.localeCompare(b.vencimento));
}

function resumo(c) {
  const ps = parcelasDe(c);
  const soma = (l) => Math.round(l.reduce((s, p) => s + p.valor, 0) * 100) / 100;
  return { id: c.id, nome: c.nome, cpf: c.cpf, telefone: c.telefone, bloqueado: !!c.bloqueado, ativo: true,
    aberto: soma(ps), vencido: soma(ps.filter((p) => p.dias > 0)), parcelas: ps.length,
    comJuros: Math.round(ps.reduce((s, p) => s + p.valor + p.juros + p.multa, 0) * 100) / 100 };
}

const RECEBIMENTOS = [
  ['08:12', 1530, 1, 75.3, 0, 75.3], ['09:40', 877, 2, 180.5, 6.2, 186.7], ['11:05', 990, 1, 54.9, 0, 54.9],
  ['14:22', 1201, 3, 210.0, 12.48, 222.48], ['16:50', 342, 1, 40, 0, 40, true], ['18:31', 1530, 1, 33.1, 0, 33.1],
];

export function demoCrediario(caminho) {
  const url = new URL(caminho, 'http://demo');
  const [p0, p1, p2] = url.pathname.split('/').filter(Boolean);
  if (p0 === 'saude') return { ok: true, versao: 'demo', filial: 3, banco: true };
  if (p0 === 'clientes' && !p1) {
    const termo = (url.searchParams.get('busca') || '').toUpperCase();
    return CLIENTES.filter((c) => c.nome.includes(termo) || String(c.id) === termo || c.cpf.replace(/\D/g, '').startsWith(termo.replace(/\D/g, '') || 'x'))
      .map(resumo).sort((a, b) => (b.parcelas > 0) - (a.parcelas > 0) || a.nome.localeCompare(b.nome));
  }
  if (p0 === 'clientes' && p2 === 'compras') {
    const c = CLIENTES.find((x) => x.id === Number(p1));
    if (!c) throw new Error('Cliente não encontrado.');
    const de = url.searchParams.get('de'), ate = url.searchParams.get('ate');
    // Fictício: [dias atrás, nota, formas, devolução, itens]; o cliente 990 não tem compras
    const COMPRAS = [
      [4, 4420, [4], false, [[25352, 'LOSARTANA POT 50MG 30CP REV', 2, 13.36], [40100, 'DIPIRONA 500MG/ML GTS 20ML', 1, 5.59]]],
      [30, 4290, [1], true, [[40200, 'PROTETOR SOLAR FPS50 120ML', 1, 64.9]]],
      [33, 4281, [1], false, [[40200, 'PROTETOR SOLAR FPS50 120ML', 1, 64.9]]],
      [70, 4102, [1, 4], false, [[12001, 'COZAAR 50MG 30CP REV', 1, 98.4], [40101, 'DIPIRONA 1G 10CP', 2, 16.84]]],
      [150, 3720, [4], false, [[25352, 'LOSARTANA POT 50MG 30CP REV', 3, 20.04]]],
    ];
    return {
      farmacia: { nome: 'FARMACIA EXEMPLO', razaoSocial: 'FARMACIA EXEMPLO LTDA', cnpj: '12.345.678/0001-90', inscEstadual: '123456789', endereco: 'RUA DAS FLORES',
        numero: '10', complemento: 'SALA 01', bairro: 'CENTRO', cidade: 'SAO PAULO', uf: 'SP', cep: '01001000', telefone: '(11) 3333-1234', email: 'contato@exemplo.com' },
      cliente: { id: c.id, nome: c.nome, cpf: c.cpf, telefone: c.telefone, bloqueado: !!c.bloqueado, ativo: true },
      itens: (c.id === 990 ? [] : COMPRAS).filter(([d]) => dia(d) >= de && dia(d) <= ate)
        .flatMap(([d, nota, formas, devolucao, itens]) => itens.map(([produtoId, produto, quantidade, total]) => (
          { filial: 3, nota, data: dia(d), hora: '10:32:00', devolucao, formas, produtoId, produto, quantidade, total }))),
    };
  }
  if (p0 === 'clientes' && p2 === 'itens') {
    const c = CLIENTES.find((x) => x.id === Number(p1));
    const notas = new Set((url.searchParams.get('notas') || '').split(',').map(Number));
    const PROD = [[25352, 'LOSARTANA POT 50MG 30CP REV', 6.68], [40100, 'DIPIRONA 500MG/ML GTS 20ML', 5.59], [40200, 'PROTETOR SOLAR FPS50 120ML', 64.9],
      [40101, 'DIPIRONA 1G 10CP', 8.42], [12001, 'COZAAR 50MG 30CP REV', 98.4]];
    // Para cada nota marcada: 2 ou 3 itens fictícios, emitidos no dia da 1ª parcela
    return [...new Map(parcelasDe(c || { parcelas: [] }).filter((p) => notas.has(p.nota)).map((p) => [p.nota, p])).values()]
      .sort((a, b) => a.emissao.localeCompare(b.emissao))
      .flatMap((p) => PROD.filter((_, j) => (p.nota + j) % 2 === 0).slice(0, 3).map(([produtoId, produto, preco], j) => {
        const quantidade = 1 + ((p.nota + j) % 3);
        return { nota: p.nota, data: p.emissao, produtoId, produto, quantidade, total: Math.round(preco * quantidade * 100) / 100 };
      }));
  }
  if (p0 === 'clientes' && p2 === 'saldo') {
    const c = CLIENTES.find((x) => x.id === Number(p1));
    const s = parcelasDe(c || { parcelas: [] }).find((p) => p.saldo && p.reciboOrigem === Number(url.searchParams.get('recibo')));
    if (!s) throw new Error('Saldo devedor não encontrado.');
    // Fictício: uma compra rastreada (fecha parte) e a anterior completa o valor, entrando só em parte
    const itens = [
      { nota: 3977, data: dia(70), produtoId: 40101, produto: 'DIPIRONA 1G 10CP', quantidade: 2, total: 16.84, aproximado: false },
      { nota: 3977, data: dia(70), produtoId: 12001, produto: 'COZAAR 50MG 30CP REV', quantidade: 1, total: 98.4, aproximado: false },
    ];
    let falta = s.valor;
    const usados = itens.map((i) => { const considerado = Math.round(Math.min(i.total, falta) * 100) / 100; falta = Math.round((falta - considerado) * 100) / 100; return { ...i, considerado }; })
      .filter((i) => i.considerado > 0);
    return { valor: s.valor, data: s.emissao, itens: usados, semItens: 0 };
  }
  if (p0 === 'clientes' && p2 === 'cadastro') {
    const c = CLIENTES.find((x) => x.id === Number(p1));
    if (!c) throw new Error('Cliente não encontrado.');
    return { id: c.id, nome: c.nome, cpf: c.cpf, rg: '12.345.678-9', rgOrgao: 'SSP', rgUf: 'SP', nascimento: '1968-03-14',
      sexo: c.nome.startsWith('MARIA') || c.nome.startsWith('ANA') ? 'F' : 'M', mae: 'BENEDITA DA SILVA',
      celular: c.telefone || null, fone: '(11) 3333-1234', email: null, trabalho: c.id === 877 ? 'MERCADO BOA COMPRA' : null,
      endereco: 'RUA DAS FLORES', numero: '120', complemento: 'CASA 2', bairro: 'CENTRO', cidade: 'SAO PAULO', uf: 'SP', cep: '01001000', };
  }
  if (p0 === 'clientes') {
    const c = CLIENTES.find((x) => x.id === Number(p1));
    if (!c) throw new Error('Cliente não encontrado.');
    return {
      cliente: { id: c.id, nome: c.nome, cpf: c.cpf, telefone: c.telefone, bloqueado: !!c.bloqueado, ativo: true, limite: c.limite,
        prcJuros: c.prcJuros, prcMulta: c.prcMulta, ultimoPagamento: dia(20), obs1: c.bloqueado ? 'SÓ À VISTA ATÉ ACERTAR' : '' },
      parcelas: parcelasDe(c),
      pagamentos: [
        { recibo: 85990, data: dia(20), hora: '10:15:00', parcelas: 2, saldosPagos: 0, baixado: 136.28, juros: 0, multa: 0, saldoGerado: 36.28, recebido: 100 },
        { recibo: 85512, data: dia(52), hora: '17:02:00', parcelas: 1, saldosPagos: 0, baixado: 96.1, juros: 3.4, multa: 0, saldoGerado: 0, recebido: 96.1 }],
      carencia: CARENCIA,
    };
  }
  if (p0 === 'recebimentos') {
    const data = url.searchParams.get('de') || dia(0);
    const nomes = new Map(CLIENTES.map((c) => [c.id, c.nome]));
    return {
      recebimentos: RECEBIMENTOS.map(([hora, cli, parcelas, original, juros, recebido, cancelado], i) => ({
        recibo: 86000 + i, data, hora: `${hora}:00`, caixa: 3640, clienteId: cli, cliente: nomes.get(cli), parcelas, saldosPagos: i === 5 ? 1 : 0,
        original, juros, multa: 0, desconto: 0, baixado: recebido, saldoGerado: i === 3 ? 22.48 : 0, recebido: i === 3 ? recebido - 22.48 : recebido,
        cancelado: !!cancelado })),
      caixas: [{ caixa: 3640, abertoEm: diasAtras(1), abertoAs: '20:58:10', fechadoEm: null, fechadoAs: null }],
    };
  }
  if (p0 === 'atrasados') {
    const min = Number(url.searchParams.get('dias')) || 1;
    return CLIENTES.map((c) => {
      const v = parcelasDe(c).filter((p) => p.dias >= min);
      if (!v.length) return null;
      return { id: c.id, nome: c.nome, telefone: c.telefone, bloqueado: !!c.bloqueado, parcelas: v.length, saldos: v.filter((p) => p.saldo).length,
        vencido: Math.round(v.reduce((s, p) => s + p.valor, 0) * 100) / 100,
        comJuros: Math.round(v.reduce((s, p) => s + p.valor + p.juros + p.multa, 0) * 100) / 100, maisAntigo: v[0].vencimento, dias: v[0].dias, ultimoPagamento: dia(20) };
    }).filter(Boolean).sort((a, b) => b.dias - a.dias);
  }
  throw new Error('Endereço não encontrado.');
}
