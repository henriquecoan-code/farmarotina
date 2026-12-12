// Dados fictícios do Histórico de vendas para o modo demonstração (sem ponte nem banco do Trier).
// Mesmo formato da rota /vendas/mensal da ponte.
const LABS = { 1: 'EMS', 2: 'MEDLEY', 3: 'NEO QUIMICA', 4: 'EUROFARMA', 5: 'HYPERA', 6: 'NIVEA', 7: 'CIMED' };
const GRUPOS = { 2000: 'SIMILARES', 3000: 'RX', 4000: 'GENERICOS', 8000: 'PERFUMARIA', 9000: 'CORRELATOS', 10000: 'CONVENIÊNCIA' };
const PRODUTOS = [
  ['DIPIRONA 500MG 10CP', 3, 4000, 4.5, 2.1], ['LOSARTANA 50MG 30CP', 1, 4000, 12.9, 4.8], ['AMOXICILINA 500MG 21CP', 2, 4000, 24.9, 11.2],
  ['BENEGRIPE 20CP', 5, 3000, 19.9, 12.4], ['DORFLEX 36CP', 5, 3000, 22.5, 14.9], ['NEOSALDINA 20DRG', 5, 3000, 21.9, 13.1],
  ['OMEPRAZOL 20MG 28CP', 4, 2000, 18.9, 6.3], ['IBUPROFENO 600MG 20CP', 7, 2000, 15.9, 5.9], ['PROTETOR SOLAR FPS50 200ML', 6, 8000, 69.9, 41.2],
  ['SHAMPOO ANTICASPA 200ML', 6, 8000, 29.9, 17.5], ['TERMOMETRO DIGITAL', 4, 9000, 34.9, 18.0], ['SERINGA 5ML C/AGULHA', 7, 9000, 1.5, 0.45],
  ['AGUA MINERAL 500ML', 4, 10000, 3.0, 1.2], ['CHOCOLATE 90G', 1, 10000, 7.9, 4.6],
];

function semente(n) { const x = Math.sin(n) * 10000; return x - Math.floor(x); }

export function demoHistorico(caminho) {
  const u = new URL(caminho, 'http://demo');
  const de = u.searchParams.get('de');
  const ate = u.searchParams.get('ate');
  const linhas = [];
  let [a, m] = de.split('-').map(Number);
  for (let k = 0; k < 24; k++) {
    const mes = `${a}-${String(m).padStart(2, '0')}`;
    if (mes > ate) break;
    PRODUTOS.forEach(([, , , preco, custo], i) => {
      const q = Math.round(20 + semente(a * 100 + m * 7 + i) * 180 * (1 + (i % 3)));
      const vb = Math.round(q * preco * 100) / 100;
      const vl = Math.round(vb * (0.82 + semente(i + m) * 0.12) * 100) / 100;
      linhas.push([mes, i + 1, q, custo, vb, vl]);
    });
    if (++m > 12) { m = 1; a++; }
  }
  return Promise.resolve({
    de, ate, linhas, laboratorios: LABS, grupos: GRUPOS,
    produtos: Object.fromEntries(PRODUTOS.map(([nome, lab, grupo], i) => [i + 1, [nome, lab, grupo]])),
  });
}
