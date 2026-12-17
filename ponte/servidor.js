// Ponte local entre o FarmaRotina (navegador) e o banco do Trier — SOMENTE LEITURA.
// Escuta só neste computador (127.0.0.1). Cada pedido precisa do login do FarmaRotina:
// o token do Firebase é conferido aqui e o usuário precisa ser admin ou ter o módulo da consulta (ROTAS abaixo).
import http from 'node:http';
import crypto from 'node:crypto';
import { lerConfig, criarPool, CAMINHO_CONFIG } from './banco.js';
import * as consultas from './consultas.js';
import { verificarAtualizacao, jaPassouUmDia, marcarVerificacao } from './atualizar.js';

const VERSAO = '3.1';
const cfg = lerConfig();
// PONTE_TESTE=1: teste da atualização automática (abre numa porta qualquer, avisa que abriu e fecha)
const TESTE = process.env.PONTE_TESTE === '1';
const PORTA = TESTE ? 0 : cfg.portaPonte || 3790;
const PROJETO = cfg.projetoFirebase || 'farmarotina-ed7c3';
const ORIGENS = cfg.origens || ['https://henriquecoan-code.github.io'];
const opcoes = { rede: cfg.rede ?? 1, filial: cfg.filial ?? 3, carencia: cfg.carenciaJuros ?? 10 };
const pool = criarPool(cfg);

class ErroHttp extends Error {
  constructor(status, msg) { super(msg); this.status = status; }
}

// ---------- login do Firebase ----------
let chaves = { expira: 0, certs: {} };
async function certificados() {
  if (Date.now() < chaves.expira) return chaves.certs;
  const r = await fetch('https://www.googleapis.com/robot/v1/metadata/x509/securetoken@system.gserviceaccount.com');
  if (!r.ok) throw new ErroHttp(503, 'Não consegui baixar as chaves do Google para conferir o login.');
  const idade = Number(/max-age=(\d+)/.exec(r.headers.get('cache-control') || '')?.[1] || 3600);
  chaves = { certs: await r.json(), expira: Date.now() + idade * 1000 };
  return chaves.certs;
}

const b64 = (s) => Buffer.from(s, 'base64url');

async function verificarToken(token) {
  const [cab, corpo, assinatura] = String(token).split('.');
  if (!assinatura) throw new ErroHttp(401, 'Entre no FarmaRotina para usar as consultas.');
  let h, d;
  try { h = JSON.parse(b64(cab)); d = JSON.parse(b64(corpo)); } catch { throw new ErroHttp(401, 'Login inválido.'); }
  const pem = h.alg === 'RS256' && (await certificados())[h.kid];
  if (!pem) throw new ErroHttp(401, 'Login inválido.');
  const ok = crypto.verify('RSA-SHA256', Buffer.from(`${cab}.${corpo}`), new crypto.X509Certificate(pem).publicKey, b64(assinatura));
  const agora = Date.now() / 1000;
  if (!ok || d.aud !== PROJETO || d.iss !== `https://securetoken.google.com/${PROJETO}` || !d.sub || d.exp < agora || d.iat > agora + 300) {
    throw new ErroHttp(401, 'Login inválido ou expirado. Atualize a página.');
  }
  return d;
}

// Permissão lida do perfil do usuário no Firestore (com o próprio token dele); guardada por 5 minutos
const permissoes = new Map();
async function autorizar(req, modulo, nomeModulo) {
  const token = (req.headers.authorization || '').replace(/^Bearer\s+/i, '');
  const { sub: uid } = await verificarToken(token);
  let p = permissoes.get(uid);
  if (!p || p.ate < Date.now()) {
    const r = await fetch(`https://firestore.googleapis.com/v1/projects/${PROJETO}/databases/(default)/documents/usuarios/${encodeURIComponent(uid)}`,
      { headers: { Authorization: `Bearer ${token}` } });
    const f = r.ok ? (await r.json()).fields || {} : {};
    const modulos = (f.modulos?.arrayValue?.values || []).map((v) => v.stringValue);
    p = { ativo: f.ativo?.booleanValue === true, admin: f.papel?.stringValue === 'admin', modulos, ate: Date.now() + 5 * 60 * 1000 };
    permissoes.set(uid, p);
  }
  if (!p.ativo || !(p.admin || p.modulos.includes(modulo))) {
    throw new ErroHttp(403, `Seu usuário não tem acesso a ${nomeModulo}. Peça ao administrador.`);
  }
}

// ---------- rotas ----------
const FORMATO_DATA = /^\d{4}-\d{2}-\d{2}$/;
const DATA = { test: (d) => { const t = FORMATO_DATA.test(d) ? Date.parse(`${d}T00:00:00Z`) : NaN; return !Number.isNaN(t) && new Date(t).toISOString().slice(0, 10) === d; } };
const MES = /^\d{4}-(0[1-9]|1[0-2])$/;
const hojeLocal = () => new Date(Date.now() - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 10);

// Filtros da conferência de controlados: classe 0 todas, 1 antimicrobianos, 2 controle especial, 3 GLP-1
function filtrosControlados(url) {
  const classe = Number(url.searchParams.get('classe')) || 0;
  const lista = (url.searchParams.get('lista') || '').toUpperCase();
  const situacao = url.searchParams.get('situacao') || 'todos';
  if (![0, 1, 2, 3].includes(classe) || !/^([A-Z0-9]{1,3}(,[A-Z0-9]{1,3}){0,19})?$/.test(lista) || !['todos', 'ativos', 'inativos'].includes(situacao)) {
    throw new ErroHttp(400, 'Filtros inválidos.');
  }
  return { classe, lista, situacao };
}

async function responder(url, req) {
  const partes = url.pathname.split('/').filter(Boolean);
  if (partes[0] === 'saude') {
    let banco = false;
    try { await pool.query('SELECT 1'); banco = true; } catch { /* informa abaixo */ }
    return { ok: true, versao: VERSAO, filial: opcoes.filial, banco };
  }
  // Permissão exigida por cada rota (módulo do FarmaRotina)
  const ROTAS = { clientes: 'crediario', recebimentos: 'crediario', atrasados: 'crediario', produtos: 'produtos', orcamento: 'orcamento', dre: 'dre', compras: 'pedido', vendas: 'historico', controlados: 'controlados', contagem: 'contagem' };
  const NOMES = { crediario: 'o Crediário', produtos: 'a consulta de Produtos', orcamento: 'o Orçamento', dre: 'o DRE', pedido: 'o Pedido de compras', historico: 'o Histórico de vendas', controlados: 'os Controlados', contagem: 'a Contagem geral' };
  // O módulo 'dre' não existe em js/perm.js (ninguém o recebe): na prática só o administrador passa
  const modulo = ROTAS[partes[0]];
  if (!modulo) throw new ErroHttp(404, 'Endereço não encontrado.');
  await autorizar(req, modulo, NOMES[modulo]);
  if (partes[0] === 'orcamento' && partes[1] === 'produtos') {
    return consultas.buscarProdutosOrcamento(pool, opcoes, url.searchParams.get('busca') || '');
  }
  if (partes[0] === 'produtos' && !partes[1]) {
    return consultas.buscarProdutos(pool, opcoes, url.searchParams.get('busca') || '', url.searchParams.get('inativos') === '1');
  }
  if (partes[0] === 'produtos' && /^\d+$/.test(partes[1])) {
    const id = Number(partes[1]);
    if (partes[2] === 'info') {
      const dias = Math.max(1, Math.min(3650, Number(url.searchParams.get('dias')) || 90));
      return consultas.produtoInfo(pool, opcoes, id, dias);
    }
    const r = await consultas.produto(pool, opcoes, id);
    if (!r) throw new ErroHttp(404, 'Produto não encontrado.');
    return r;
  }
  if (partes[0] === 'clientes' && !partes[1]) return consultas.buscarClientes(pool, opcoes, url.searchParams.get('busca') || '');
  if (partes[0] === 'clientes' && /^\d+$/.test(partes[1]) && partes[2] === 'itens') {
    const notas = String(url.searchParams.get('notas') || '').split(',').filter((n) => /^\d{1,9}$/.test(n)).map(Number);
    if (!notas.length || notas.length > 300) throw new ErroHttp(400, 'Informe de 1 a 300 notas.');
    return consultas.itensNotas(pool, opcoes, Number(partes[1]), [...new Set(notas)]);
  }
  if (partes[0] === 'clientes' && /^\d+$/.test(partes[1]) && partes[2] === 'saldo') {
    const recibo = String(url.searchParams.get('recibo') || '');
    if (!/^\d{1,9}$/.test(recibo)) throw new ErroHttp(400, 'Recibo inválido.');
    const r = await consultas.itensSaldo(pool, opcoes, Number(partes[1]), Number(recibo));
    if (!r) throw new ErroHttp(404, 'Saldo devedor não encontrado.');
    return r;
  }
  if (partes[0] === 'clientes' && /^\d+$/.test(partes[1]) && partes[2] === 'compras') {
    // Histórico de compras do cliente no período (ponte 2.7)
    const de = url.searchParams.get('de') || '';
    const ate = url.searchParams.get('ate') || '';
    if (!DATA.test(de) || !DATA.test(ate) || ate < de) throw new ErroHttp(400, 'Datas inválidas.');
    const r = await consultas.comprasCliente(pool, opcoes, Number(partes[1]), de, ate);
    if (!r) throw new ErroHttp(404, 'Cliente não encontrado.');
    return r;
  }
  if (partes[0] === 'clientes' && /^\d+$/.test(partes[1]) && partes[2] === 'cadastro') {
    const r = await consultas.cadastroCliente(pool, opcoes, Number(partes[1]));
    if (!r) throw new ErroHttp(404, 'Cliente não encontrado.');
    return r;
  }
  if (partes[0] === 'clientes' && /^\d+$/.test(partes[1])) {
    const r = await consultas.cliente(pool, opcoes, Number(partes[1]));
    if (!r) throw new ErroHttp(404, 'Cliente não encontrado.');
    return r;
  }
  if (partes[0] === 'recebimentos') {
    const de = url.searchParams.get('de') || hojeLocal();
    const ate = url.searchParams.get('ate') || de;
    if (!DATA.test(de) || !DATA.test(ate)) throw new ErroHttp(400, 'Datas inválidas.');
    return consultas.recebimentos(pool, opcoes, de, ate);
  }
  if (partes[0] === 'dre') {
    const de = url.searchParams.get('de') || '';
    const ate = url.searchParams.get('ate') || de;
    if (!MES.test(de) || !MES.test(ate) || ate < de) throw new ErroHttp(400, 'Meses inválidos.');
    const meses = (Number(ate.slice(0, 4)) - Number(de.slice(0, 4))) * 12 + Number(ate.slice(5)) - Number(de.slice(5)) + 1;
    if (meses > 12) throw new ErroHttp(400, 'Escolha no máximo 12 meses.');
    return consultas.dre(pool, opcoes, de, ate);
  }
  if (partes[0] === 'controlados' && partes[1] === 'estoque') {
    return consultas.controladosEstoque(pool, opcoes, filtrosControlados(url));
  }
  if (partes[0] === 'contagem' && partes[1] === 'estoque') {
    const grupo = url.searchParams.get('grupo') || '0';
    if (!/^\d{1,9}$/.test(grupo)) throw new ErroHttp(400, 'Grupo inválido.');
    return consultas.contagemEstoque(pool, opcoes, Number(grupo));
  }
  if (partes[0] === 'controlados' && !partes[1]) {
    const de = url.searchParams.get('de') || hojeLocal();
    const ate = url.searchParams.get('ate') || de;
    if (!DATA.test(de) || !DATA.test(ate) || ate < de) throw new ErroHttp(400, 'Datas inválidas.');
    if (Date.parse(ate) - Date.parse(de) > 366 * 864e5) throw new ErroHttp(400, 'Escolha um período de no máximo 1 ano.');
    return consultas.controlados(pool, opcoes, { de, ate, ...filtrosControlados(url) });
  }
  if (partes[0] === 'compras' && partes[1] === 'produtos') {
    // Período das vendas usado na sugestão (padrão: últimos 30 dias). No máximo 1 ano.
    const ate = url.searchParams.get('ate') || hojeLocal();
    const de = url.searchParams.get('de') || new Date(Date.parse(ate) - 29 * 864e5).toISOString().slice(0, 10);
    if (!DATA.test(de) || !DATA.test(ate) || ate < de) throw new ErroHttp(400, 'Datas inválidas.');
    if (Date.parse(ate) - Date.parse(de) > 366 * 864e5) throw new ErroHttp(400, 'Escolha um período de no máximo 1 ano.');
    // Horário opcional (HH:MM) no começo e no fim do período (ponte 2.4)
    const HORA = /^([01]\d|2[0-3]):[0-5]\d$/;
    const horaDe = url.searchParams.get('horaDe') || '00:00';
    const horaAte = url.searchParams.get('horaAte') || '23:59';
    if (!HORA.test(horaDe) || !HORA.test(horaAte)) throw new ErroHttp(400, 'Horário inválido.');
    if (`${de}T${horaDe}` > `${ate}T${horaAte}`) throw new ErroHttp(400, 'O início do período está depois do fim.');
    return consultas.comprasProdutos(pool, opcoes, de, ate, horaDe, horaAte);
  }
  if (partes[0] === 'vendas' && partes[1] === 'mensal') {
    // Histórico de vendas por produto, mês a mês (ponte 2.5). No máximo 24 meses por vez.
    const de = url.searchParams.get('de') || '';
    const ate = url.searchParams.get('ate') || de;
    if (!MES.test(de) || !MES.test(ate) || ate < de) throw new ErroHttp(400, 'Meses inválidos.');
    const meses = (Number(ate.slice(0, 4)) - Number(de.slice(0, 4))) * 12 + Number(ate.slice(5)) - Number(de.slice(5)) + 1;
    if (meses > 24) throw new ErroHttp(400, 'Escolha no máximo 24 meses.');
    return consultas.historicoVendas(pool, opcoes, de, ate);
  }
  if (partes[0] === 'atrasados') {
    const dias = Math.max(1, Math.min(3650, Number(url.searchParams.get('dias')) || 1));
    return consultas.atrasados(pool, opcoes, dias);
  }
  throw new ErroHttp(404, 'Endereço não encontrado.');
}

function origemPermitida(origem) {
  // localhost só quando o config.json tiver "dev": true (testes do site no próprio computador)
  return !!origem && (ORIGENS.includes(origem) || (cfg.dev === true && /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origem)));
}

const servidor = http.createServer(async (req, res) => {
  const origem = req.headers.origin;
  if (origemPermitida(origem)) {
    res.setHeader('Access-Control-Allow-Origin', origem);
    res.setHeader('Vary', 'Origin');
    res.setHeader('Access-Control-Allow-Headers', 'Authorization');
    res.setHeader('Access-Control-Allow-Methods', 'GET');
    res.setHeader('Access-Control-Allow-Private-Network', 'true');
    res.setHeader('Access-Control-Max-Age', '600');
  } else if (origem) {
    res.writeHead(403).end();
    return;
  }
  if (req.method === 'OPTIONS') { res.writeHead(204).end(); return; }
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  if (req.method !== 'GET') { res.writeHead(405).end('{}'); return; }
  try {
    const dados = await responder(new URL(req.url, 'http://127.0.0.1'), req);
    res.writeHead(200).end(JSON.stringify(dados));
  } catch (e) {
    const status = e.status || 500;
    if (status === 500) console.error(new Date().toLocaleString('pt-BR'), e.message);
    // o detalhe do erro do banco fica só no ponte.log
    res.writeHead(status).end(JSON.stringify({ erro: status === 500 ? 'Erro ao consultar o banco do Trier. Tente de novo; se continuar, veja o ponte.log.' : e.message }));
  }
});

servidor.listen(PORTA, '127.0.0.1', () => {
  if (TESTE) { console.log(`PONTE-TESTE-OK v${VERSAO}`); process.exit(0); }
  console.log(`Ponte do FarmaRotina v${VERSAO} rodando em http://127.0.0.1:${PORTA} (filial ${opcoes.filial}, config: ${CAMINHO_CONFIG})`);
  console.log('Deixe esta janela aberta (pode minimizar).');
});

// Atualização automática (atualizar.js): compara a versão com o GitHub no máximo 1 vez por dia (a data da última
// comparação fica em ultima-verificacao.txt, então reiniciar a ponte não compara de novo). Se baixou uma versão
// nova, fecha a ponte; o iniciar.bat reabre em 10 segundos já com os arquivos novos.
async function conferirAtualizacao() {
  try {
    if (!jaPassouUmDia()) return;
    marcarVerificacao();
    const r = await verificarAtualizacao({ cfg });
    if (r.atualizou) {
      console.log(`Reiniciando com a versão ${r.para}…`);
      setTimeout(() => process.exit(0), 500);
    }
  } catch (e) {
    console.error(new Date().toLocaleString('pt-BR'), 'Não consegui conferir atualização da ponte:', e.message);
  }
}
if (!TESTE) {
  setTimeout(conferirAtualizacao, 60 * 1000);       // ao abrir, se a última comparação já tem 1 dia
  setInterval(conferirAtualizacao, 60 * 60 * 1000);  // de hora em hora olha se já deu 1 dia
}

servidor.on('error', (e) => {
  console.error(e.code === 'EADDRINUSE' ? `A porta ${PORTA} já está em uso — a ponte já deve estar aberta.` : e.message);
  process.exit(1);
});
