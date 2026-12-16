// Dados fictícios da Contagem geral para o modo demonstração. Mesmo formato da rota /contagem/estoque da ponte.
const NOMES = ['DIPIRONA 500MG 10CP', 'SHAMPOO NEUTRO 350ML', 'PARACETAMOL 750MG 20CP', 'FRALDA M 30UN', 'PROTETOR SOLAR FPS30',
  'LOSARTANA 50MG 30CP', 'GAZE ESTERIL 10UN', 'CHICLETE MENTA', 'OMEPRAZOL 20MG 28CAP', 'ESCOVA DENTAL MACIA'];
const GRUPOS = [4000, 8000, 4000, 8000, 8000, 2000, 9000, 10000, 4000, 8000];
const PRODUTOS = Array.from({ length: 900 }, (_, k) => ({
  id: 20000 + k, nome: `${NOMES[k % 10]} ${String(Math.floor(k / 10) + 1).padStart(2, '0')} (DEMO)`, lab: `LABORATORIO ${'ABCDE'[k % 5]}`,
  grupo: GRUPOS[k % 10], saldoAtual: k % 9 === 8 ? 0 : 1 + (k * 7) % 12, codigos: [`78900000${20000 + k}`], lotes: [],
}));

export function demoContagem(caminho) {
  const grupo = Number(new URL(caminho, 'http://demo').searchParams.get('grupo')) || 0;
  const lista = PRODUTOS.filter((p) => !grupo || p.grupo === grupo);
  return { produtos: lista.filter((p) => p.saldoAtual), zerados: lista.filter((p) => !p.saldoAtual) };
}
