// Dados fictícios dos Controlados para o modo demonstração (sem ponte nem banco).
// Mesmo formato das rotas /controlados e /controlados/estoque da ponte. Nomes e números inventados.

// [id, nome, lista, classe, dcb, lab, saldo atual, lotes [[lote, qtd, validade]]]
const PRODUTOS = [
  [9101, 'CLONAZEPAM 2MG 30CP (DEMO)', 'B1', 2, 'CLONAZEPAM', 'LABORATORIO A', 14, [['CZ2301', 4, '2027-03-31'], ['CZ2410', 10, '2027-10-31']]],
  [9102, 'SERTRALINA 50MG 30CP (DEMO)', 'C1', 2, 'CLORIDRATO DE SERTRALINA', 'LABORATORIO B', 22, [['ST1188', 22, '2028-01-31']]],
  [9103, 'ESCITALOPRAM 10MG 30CP (DEMO)', 'C1', 2, 'OXALATO DE ESCITALOPRAM', 'LABORATORIO C', 9, [['ES0451', 6, '2027-06-30'], ['ES0502', 3, '2027-08-31']]],
  [9104, 'ZOLPIDEM 10MG 20CP (DEMO)', 'B1', 2, 'HEMITARTARATO DE ZOLPIDEM', 'LABORATORIO A', 5, [['ZP7710', 5, '2027-02-28']]],
  [9105, 'AMOXICILINA 500MG 21CAP (DEMO)', 'T', 1, 'AMOXICILINA', 'LABORATORIO D', 18, [['AM3320', 18, '2027-12-31']]],
  [9106, 'AZITROMICINA 500MG 3CP (DEMO)', 'T', 1, 'AZITROMICINA', 'LABORATORIO B', 7, [['AZ9001', 7, '2027-05-31']]],
  [9107, 'SEMAGLUTIDA 1MG CANETA (DEMO)', 'G', 3, 'SEMAGLUTIDA', 'LABORATORIO E', 2, [['SG0042', 2, '2027-01-31']]],
  // A2 com adendo no cadastro: vale C1
  [9109, 'PARACETAMOL+CODEINA 500MG+30MG 12CP (DEMO)', 'C1', 2, 'PARACETAMOL + CODEINA', 'LABORATORIO D', 12, [['PC1200', 12, '2027-09-30']]],
  [9108,'FLUOXETINA 20MG 30CAP (DEMO)', 'C1', 2, 'CLORIDRATO DE FLUOXETINA', 'LABORATORIO C', 0, []],
];
const MEDICOS = [['CRM', '12345', 'SC', 'DRA. EXEMPLO UM'], ['CRM', '67890', 'SC', 'DR. EXEMPLO DOIS'], ['CRO', '4321', 'SC', 'DR. DENTISTA EXEMPLO']];

const CLIENTES = ['CLIENTE EXEMPLO UM', 'CLIENTE EXEMPLO DOIS', 'CLIENTE EXEMPLO TRES'];

const somarDias =(d, n) => new Date(Date.parse(d) + n * 864e5).toISOString().slice(0, 10);

// Movimentos fictícios de um produto num dia (estável: depende só do id e da data)
function movimentosDoDia(p, dia, n) {
  const [id, , lista] = p;
  const semente = (id * 31 + Number(dia.replaceAll('-', ''))) % 97;
  const movs = [];
  if (semente % 5 === 0) {
    movs.push({ coluna: 'entrada', historico: 'ENTRADA MERCADORIAS', qtd: 10, tipoDoc: 'NF', documento: 30000 + semente, fornecedor: 'DISTRIBUIDORA EXEMPLO' });
  }
  if (semente % 3 === 0 || semente % 7 === 0) {
    const m = MEDICOS[semente % MEDICOS.length];
    movs.push({
      coluna: 'saida', historico: 'VENDA', qtd: lista === 'G' ? 1 : 1 + (semente % 2), tipoDoc: 'CF', documento: 400000 + semente * 13,
      receita: lista === 'B1' ? `SC${String(1000000 + semente * 911).slice(0, 7)}` : String(semente * 37), dataReceita: somarDias(dia, -2),
      temReceita: true, crm: `${m[0]} ${m[1]}/${m[2]}`, medico: m[3],
      cliente: semente % 2 ? CLIENTES[semente % CLIENTES.length] : null, paciente: semente % 2 ? null : CLIENTES[(semente + 1) % CLIENTES.length],
      docPaciente: String(1000000 + semente * 37),
      // antibiótico vendido na mesma nota de um C1 (a receita fica com a do C1)
      controladoNaNota: lista === 'T' && semente % 2 ? 'SERTRALINA 50MG 30CP (DEMO)' : null,
    });
  }
  if (semente === 41) movs.push({ coluna: 'perda', historico: 'QUEBRAS', qtd: 1, tipoDoc: 'NV', documento: 9000 + semente });
  return movs.map((m, i) => ({ ...m, chave: `demo-${id}-${dia}-${i}`, id, data: `${dia}T${String(9 + i * 3).padStart(2, '0')}:${String(semente % 60).padStart(2, '0')}`, lote: p[7][0]?.[0] || '' }));
}

const filtrar = (q) => PRODUTOS.filter((p) => {
  const classe = Number(q.get('classe')) || 0;
  const listas = (q.get('lista') || '').toUpperCase().split(',').filter(Boolean);
  return (!classe || p[3] === classe) && (!listas.length || listas.includes(p[2]));
});

export function demoControlados(caminho) {
  const url = new URL(caminho, 'http://demo');
  const q = url.searchParams;
  if (url.pathname === '/controlados/estoque') {
    return {
      produtos: filtrar(q).filter((p) => p[6] || p[7].length).map((p) => ({
        id: p[0], nome: p[1], lista: p[2], classe: p[3], dcb: p[4], lab: p[5], saldoAtual: p[6],
        codigos: [`789000000${p[0]}`],
        lotes: p[7].map(([lote, qtd, validade]) => ({ lote, qtd, validade })),
      })),
      zerados: filtrar(q).filter((p) => !p[6] && !p[7].length).map((p) => ({ id: p[0], nome: p[1], lista: p[2], dcb: p[4], lab: p[5], codigos: [`789000000${p[0]}`] })),
    };
  }
  const de = q.get('de');
  const ate = q.get('ate') || de;
  const produtos = [];
  const movimentos = [];
  for (const p of filtrar(q)) {
    // Movimentos do período; o saldo anterior é o final menos o que entrou e saiu, e a coluna Estoque acompanha
    const movs = [];
    for (let d = de, n = 0; d <= ate && n < 400; d = somarDias(d, 1), n++) movs.push(...movimentosDoDia(p, d, n));
    const liquido = movs.reduce((s, m) => s + (m.coluna === 'entrada' ? m.qtd : -m.qtd), 0);
    const saldoAnterior = p[6] + movs.filter((m) => m.coluna !== 'entrada').reduce((s, m) => s + m.qtd, 0);
    const saldoFinal = saldoAnterior + liquido;
    let estoque = saldoAnterior;
    for (const m of movs) { estoque += m.coluna === 'entrada' ? m.qtd : -m.qtd; movimentos.push({ ...m, estoque }); }
    produtos.push({ id: p[0], nome: p[1], ativo: true, lista: p[2], classe: p[3], dcb: p[4], codDcb: String(p[0] - 6000), lab: p[5], saldoAtual: p[6], saldoAnterior, saldoFinal });
  }
  return { de, ate, produtos, movimentos };
}
