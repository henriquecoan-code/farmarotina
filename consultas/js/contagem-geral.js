// Contagem geral do estoque: todos os produtos que NÃO são controlados (esses têm a contagem por lote em controlados.html).
// Um total por produto, porque fora dos controlados o Trier não acompanha lote. Conta por grupo, para dar para dividir em dias.
// O motor (em andamento, celular, finalizar, reabrir) é o mesmo dos controlados: contagem.js. Rota da ponte: /contagem/estoque (3.0).
import { $, esc, html, icone } from '../../js/util.js';
import { iniciar } from './comum.js';
import { criarContagem } from './contagem.js';

// Grupos de produto do Trier (cadgrpro) que têm estoque
const GRUPOS = [
  { id: 0, nome: 'Todos os grupos' }, { id: 3000, nome: 'RX (referência)' }, { id: 4000, nome: 'Genéricos' }, { id: 2000, nome: 'Similares' },
  { id: 8000, nome: 'Perfumaria' }, { id: 9000, nome: 'Correlatos' }, { id: 10000, nome: 'Conveniência' },
];
const GUARDADO = 'farmarotina-contagem-geral-grupo';
const ultimoGrupo = () => { try { return Number(localStorage.getItem(GUARDADO)) || 0; } catch { return 0; } };

const contagem = criarContagem({
  tipo: 'geral', nome: 'Geral', colecao: 'contagens_gerais', guardado: 'farmarotina-contagem-geral',
  pendentes: 'farmarotina-contagem-geral-pendentes', demo: 'contagem',
  unidade: 'produtos', semLotes: true, compacta: true, versaoPonte: '3.0',
  rota: (c) => `/contagem/estoque?grupo=${Number(c.classe) || 0}`,
  titulo: (c) => GRUPOS.find((g) => g.id === Number(c.classe))?.nome || `Grupo ${c.classe}`,
  campos: () => `<div class="campo"><label class="rotulo">Nova contagem: grupo</label>
      <select name="grupo">${GRUPOS.map((g) => `<option value="${g.id}" ${g.id === ultimoGrupo() ? 'selected' : ''}>${esc(g.nome)}</option>`).join('')}</select></div>`,
  lerFiltros: (form) => {
    const classe = Number(form.elements.grupo.value);
    try { localStorage.setItem(GUARDADO, String(classe)); } catch { /* ignora */ }
    return { classe, lista: '' };
  },
});

iniciar({
  atual: 'contagem',
  modulos: ['contagem'],
  titulo: 'a Contagem geral',
  montar: async (main) => {
    const pagina = () => {
      contagem.parar();
      main.innerHTML = '';
      main.append(html(`<div class="pagina ctrl">
        <div class="pagina-topo"><h1>${icone('packages')} Contagem geral</h1><div class="botoes ctrl-botoes"></div></div>
        <p class="mudo so-tela">Todos os produtos, menos os controlados. Dá para contar um grupo por vez e continuar outro dia.</p>
        <div class="ctrl-corpo"></div></div>`));
      contagem.aba($('.ctrl-corpo', main), $('.ctrl-botoes', main));
    };
    window.addEventListener('hashchange', pagina); // "Tentar de novo" do telaErro
    pagina();
  },
});
