// Parte comum das consultas ao sistema da farmácia (Trier): lê o banco pela ponte local (pasta ponte/),
// só nos computadores da farmácia em que a ponte estiver aberta. Usa o login e as permissões do FarmaRotina.
import { db } from '../../js/db.js';
import { DEMO, PONTE_URL } from '../../js/config.js';
import { iniciarSubsite } from '../../js/subsite.js';
import { esc, icone } from '../../js/util.js';
import { demoCrediario } from './crediario-demo.js';
import { demoProdutos } from './produtos-demo.js';
import { demoOrcamento } from './orcamento-demo.js';
import { demoDre } from './dre-demo.js';
import { demoControlados } from './controlados-demo.js';
import { demoContagem } from './contagem-demo.js';
import { demoPedido } from '../../compras/js/pedido-demo.js';
import { demoHistorico } from '../../compras/js/historico-demo.js';

// Módulos de consulta. Para criar um novo: página .html + js nesta pasta, rota na ponte e um item aqui
// (e o módulo em js/perm.js com grupo: 'consultas').
export const CONSULTAS = [
  { id: 'crediario', modulo: 'crediario', href: 'crediario.html', icone: 'wallet', nome: 'Crediário',
    desc: 'O que o cliente tem em aberto, histórico de compras, conferência dos recebimentos e clientes em atraso.' },
  { id: 'produtos', modulo: 'produtos', href: 'produtos.html', icone: 'pill', nome: 'Produtos',
    desc: 'Preço, custo, margem e estoque, produtos com o mesmo DCB e as compras e vendas de cada um.' },
  { id: 'orcamento', modulo: 'orcamento', href: 'orcamento.html', icone: 'file-dollar', nome: 'Orçamento',
    desc: 'Monte um orçamento com os preços do sistema, valores no crediário e à vista, e envie pelo WhatsApp.' },
  // Pedido e Histórico de vendas: os arquivos .js e o .css continuam em compras/ (os .html antigos de lá redirecionam)
  { id: 'pedido', modulo: 'pedido', href: 'pedido.html', icone: 'shopping-cart', nome: 'Pedido',
    desc: 'Pedido de compras com a sugestão pelas vendas do período, pedido curto, por indústria, parados e cobertura.' },
  { id: 'historico', modulo: 'historico', href: 'historico.html', icone: 'chart-line', nome: 'Histórico de vendas',
    desc: 'Receita, custo e margem mês a mês, com gráficos e os produtos mais vendidos, direto do sistema.' },
  { id: 'controlados', modulo: 'controlados', href: 'controlados.html', icone: 'clipboard-check', nome: 'Controlados',
    desc: 'Conferência dos produtos controlados (entradas, vendas com receita, perdas e saldo) e contagem do estoque por lote.' },
  { id: 'contagem', modulo: 'contagem', href: 'contagem.html', icone: 'packages', nome: 'Contagem geral',
    desc: 'Contagem do estoque dos outros produtos (menos os controlados), por grupo, digitando ou pela câmera do celular.' },
  // Para o celular: não usa a ponte (a lista vem do computador pelo Firebase)
  { id: 'contar', modulo: ['controlados', 'contagem'], href: 'contar.html', icone: 'barcode', nome: 'Contar estoque',
    desc: 'No celular: conta as caixas lendo o código de barras com a câmera. A contagem é aberta no computador, em Controlados ou na Contagem geral.' },
  // Só administradores: o módulo 'dre' não existe em js/perm.js, então ninguém mais o recebe
  { id: 'dre', modulo: 'dre', href: 'dre.html', icone: 'report-money', nome: 'DRE',
    desc: 'Resultado do mês (vendas, CMV e despesas) e o fluxo de caixa lado a lado. Só administradores.' },
];

const PAGINAS = [
  { id: 'inicio', href: 'consulta.html', icone: 'database-search', nome: 'Consultas' },
  ...CONSULTAS,
];

export function iniciar({ atual, modulos, titulo, montar }) {
  iniciarSubsite({ paginas: PAGINAS, atual, modulos, titulo, montar });
}

export class PonteDesligada extends Error {}

// Dados fictícios no modo demonstração, para testar sem a ponte
const DEMOS = { crediario: demoCrediario, produtos: demoProdutos, orcamento: demoOrcamento, dre: demoDre, pedido: demoPedido, historico: demoHistorico, controlados: demoControlados, contagem: demoContagem };

export async function api(caminho, demo) {
  if (DEMO) {
    if (caminho === '/saude') return { ok: true, versao: 'demo', filial: 3, banco: true };
    return DEMOS[demo](caminho);
  }
  const token = await db.tokenAcesso();
  let r;
  try {
    r = await fetch(PONTE_URL + caminho, { headers: { Authorization: `Bearer ${token}` }, cache: 'no-store' });
  } catch {
    throw new PonteDesligada();
  }
  const dados = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(dados.erro || `Erro ${r.status} na ponte do sistema.`);
  return dados;
}

export function telaErro(e) {
  if (e instanceof PonteDesligada) {
    return `<div class="alerta atencao cred-ponte">${icone('plug-connected-x')}<span>
      <b>O programa de consultas não está rodando neste computador.</b><br>
      Estas telas leem o sistema da farmácia por um programa instalado no próprio computador (a "ponte").
      Abra o atalho <b>Ponte do FarmaRotina</b> (ou o arquivo <code>ponte\\iniciar.bat</code>) e tente de novo.
      Só funciona nos computadores da farmácia em que a ponte foi instalada.</span>
      <button type="button" class="btn" data-recarregar>${icone('refresh')} Tentar de novo</button></div>`;
  }
  return `<div class="alerta perigo">${icone('alert-triangle')}<span>${esc(e.message)}</span>
    <button type="button" class="btn" data-recarregar>${icone('refresh')} Tentar de novo</button></div>`;
}

// "Tentar de novo" e linhas de tabela clicáveis (tr[data-href]) em qualquer consulta
document.addEventListener('click', (e) => {
  if (e.target.closest('[data-recarregar]')) { window.dispatchEvent(new HashChangeEvent('hashchange')); return; }
  const tr = e.target.closest('tr[data-href]');
  if (tr && !e.target.closest('a, button, input')) location.hash = tr.dataset.href;
});
