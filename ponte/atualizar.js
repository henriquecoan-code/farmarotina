// Atualização automática da ponte: instala a versão publicada no GitHub (branch main) quando ela é mais nova E
// está ASSINADA com a chave do dono (ponte/manifesto.json, gerado pelo ponte/assinar.js).
// Usado pelo servidor.js (compara no máximo 1 vez por dia; se atualizou, a ponte fecha e o iniciar.bat a reabre em
// 10 segundos já com os arquivos novos). Também dá para rodar à mão: node atualizar.js
//
// Cuidados:
//  - só instala se a assinatura do manifesto bater com CHAVE_PUBLICA (abaixo) e o SHA-256 de cada arquivo baixado
//    bater com o do manifesto: quem conseguir mexer no GitHub, mas não tiver a chave privada, não instala nada;
//  - só troca os arquivos da lista ARQUIVOS (nunca os .bat/.vbs, que podem estar rodando, nem o config.json);
//  - antes de trocar, cada .js passa pelo "node --check"; depois de trocar, a ponte nova é aberta num teste (sem usar
//    a porta de verdade). Se o teste falhar, a versão anterior volta sozinha;
//  - a versão anterior fica guardada em ponte/versao-anterior/;
//  - não roda dentro de uma cópia do repositório (pasta com .git), para não apagar alterações em andamento;
//  - desligar: "atualizarSozinha": false no C:\FarmaRotinaPonte\config.json.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';

const PASTA = path.dirname(fileURLToPath(import.meta.url));
const ORIGEM_PADRAO = 'https://raw.githubusercontent.com/henriquecoan-code/farmarotina/main/ponte/';
// Chave pública do dono (a privada fica só no computador dele, fora do repositório). Trocar esta chave só vale
// depois de instalada: uma versão nova assinada com a chave antiga pode trazer a chave nova.
const CHAVE_PUBLICA = `-----BEGIN PUBLIC KEY-----
MCowBQYDK2VwAyEA+EemQ/pf9TwGnzuoieicEZzFMGgTejwPnWgMazjFZ9A=
-----END PUBLIC KEY-----`;
// Arquivos que a atualização troca (ao criar um arquivo novo na ponte/, acrescente aqui e em js/ponte-zip.js)
export const ARQUIVOS = ['servidor.js', 'consultas.js', 'banco.js', 'porta.js', 'explorar.js', 'atualizar.js', 'assinar.js',
  'package.json', 'package-lock.json', 'config.exemplo.json', 'LEIA-ME.txt'];

// SHA-256 com fim de linha normalizado (o Git do Windows grava CRLF na pasta e LF no GitHub)
export const hashArquivo = (bytes) => crypto.createHash('sha256').update(Buffer.from(bytes).toString('utf8').replace(/\r\n/g, '\n')).digest('hex');
// Texto exato que é assinado: chaves em ordem, sem espaços
export function textoManifesto(m) {
  const arquivos = Object.fromEntries(Object.keys(m.arquivos).sort().map((k) => [k, m.arquivos[k]]));
  return JSON.stringify({ versao: m.versao, arquivos, assinadoEm: m.assinadoEm });
}

// Data da última comparação com o GitHub (para comparar no máximo 1 vez por dia, mesmo reiniciando a ponte)
const ARQ_VERIFICACAO = path.join(PASTA, 'ultima-verificacao.txt');
export function jaPassouUmDia() {
  try { return Date.now() - Number(fs.readFileSync(ARQ_VERIFICACAO, 'utf8')) >= 24 * 60 * 60 * 1000; } catch { return true; }
}
export function marcarVerificacao() {
  try { fs.writeFileSync(ARQ_VERIFICACAO, String(Date.now())); } catch { /* sem permissão: compara de novo na próxima */ }
}

const lerVersao = (texto) => /const VERSAO = '([\d.]+)'/.exec(texto)?.[1] || null;
export function versaoMaior(a, b) {
  const x = String(a).split('.').map(Number);
  const y = String(b).split('.').map(Number);
  for (let i = 0; i < Math.max(x.length, y.length); i++) {
    if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) > (y[i] || 0);
  }
  return false;
}

async function baixar(url) {
  const r = await fetch(url, { cache: 'no-store', signal: AbortSignal.timeout(20000) });
  if (!r.ok) throw new Error(`HTTP ${r.status} em ${url}`);
  return Buffer.from(await r.arrayBuffer());
}

// Confere a assinatura do manifesto. Devolve o manifesto ou lança erro.
export function conferirManifesto(conteudo, chavePublica = CHAVE_PUBLICA) {
  const { manifesto, assinatura } = JSON.parse(conteudo);
  if (!manifesto?.versao || !manifesto.arquivos || !assinatura) throw new Error('manifesto incompleto');
  const ok = crypto.verify(null, Buffer.from(textoManifesto(manifesto)), crypto.createPublicKey(chavePublica), Buffer.from(assinatura, 'base64'));
  if (!ok) throw new Error('assinatura do manifesto NÃO confere — atualização recusada');
  for (const nome of ARQUIVOS) if (!/^[0-9a-f]{64}$/.test(manifesto.arquivos[nome] || '')) throw new Error(`manifesto sem o hash de ${nome}`);
  return manifesto;
}

// Abre a ponte (já com os arquivos novos) num teste: o servidor.js com PONTE_TESTE=1 escuta numa porta qualquer e sai
function testarPonte() {
  const r = spawnSync(process.execPath, ['servidor.js'], {
    cwd: PASTA, env: { ...process.env, PONTE_TESTE: '1' }, encoding: 'utf8', timeout: 30000,
  });
  if (r.status !== 0 || !String(r.stdout).includes('PONTE-TESTE-OK')) {
    throw new Error(`a versão nova não abriu: ${(r.stderr || r.stdout || r.error?.message || '').split('\n').slice(0, 3).join(' ')}`);
  }
}

// Confere e, se tiver versão nova e assinada, troca os arquivos. Devolve { atualizou, de, para, motivo }.
export async function verificarAtualizacao({ cfg = {}, log = console.log, chavePublica = CHAVE_PUBLICA } = {}) {
  if (cfg.atualizarSozinha === false) return { atualizou: false, motivo: 'desligada no config.json' };
  if (fs.existsSync(path.join(PASTA, '..', '.git')) || fs.existsSync(path.join(PASTA, '.git'))) {
    return { atualizou: false, motivo: 'pasta do repositório (atualize com git pull)' };
  }
  const origem = cfg.atualizacaoOrigem || ORIGEM_PADRAO;
  if (!/^https:\/\//.test(origem) && !cfg.atualizacaoTeste) throw new Error('a origem da atualização precisa ser https://');
  const local = lerVersao(fs.readFileSync(path.join(PASTA, 'servidor.js'), 'utf8'));
  const manifesto = conferirManifesto((await baixar(`${origem}manifesto.json?t=${Date.now()}`)).toString('utf8'), chavePublica);
  const remota = manifesto.versao;
  if (!versaoMaior(remota, local)) return { atualizou: false, de: local, para: remota, motivo: 'já está na versão mais nova' };

  log(`[${new Date().toLocaleString('pt-BR')}] Atualização da ponte: ${local} -> ${remota} (assinatura conferida). Baixando…`);
  const novos = new Map();
  for (const nome of ARQUIVOS) {
    const bytes = await baixar(`${origem}${nome}?t=${Date.now()}`);
    if (hashArquivo(bytes) !== manifesto.arquivos[nome]) throw new Error(`${nome} não confere com o manifesto assinado — atualização recusada`);
    novos.set(nome, nome.endsWith('.txt') ? Buffer.from(bytes.toString('utf8').replace(/\r?\n/g, '\r\n'), 'utf8') : bytes);
  }
  if (lerVersao(novos.get('servidor.js').toString('utf8')) !== remota) throw new Error('VERSAO do servidor.js diferente do manifesto');

  // Confere tudo numa pasta temporária antes de trocar
  const tmp = path.join(PASTA, 'atualizacao-tmp');
  const anterior = path.join(PASTA, 'versao-anterior');
  fs.rmSync(tmp, { recursive: true, force: true });
  fs.mkdirSync(tmp);
  try {
    for (const [nome, bytes] of novos) fs.writeFileSync(path.join(tmp, nome), bytes);
    for (const nome of ARQUIVOS.filter((n) => n.endsWith('.js'))) {
      const r = spawnSync(process.execPath, ['--check', path.join(tmp, nome)], { encoding: 'utf8' });
      if (r.status !== 0) throw new Error(`${nome} com erro de sintaxe: ${(r.stderr || '').split('\n').slice(0, 3).join(' ')}`);
    }
    for (const nome of ARQUIVOS.filter((n) => n.endsWith('.json'))) JSON.parse(novos.get(nome).toString('utf8'));

    // Guarda a versão atual
    fs.rmSync(anterior, { recursive: true, force: true });
    fs.mkdirSync(anterior);
    for (const nome of ARQUIVOS) {
      if (fs.existsSync(path.join(PASTA, nome))) fs.copyFileSync(path.join(PASTA, nome), path.join(anterior, nome));
    }
    const depsAntes = JSON.stringify(JSON.parse(fs.readFileSync(path.join(PASTA, 'package.json'), 'utf8')).dependencies || {});

    // Troca: cada arquivo vai primeiro como .novo ao lado e depois é renomeado; se algo falhar, tudo volta
    try {
      for (const nome of ARQUIVOS) fs.copyFileSync(path.join(tmp, nome), path.join(PASTA, `${nome}.novo`));
      for (const nome of ARQUIVOS) fs.renameSync(path.join(PASTA, `${nome}.novo`), path.join(PASTA, nome));
      const depsDepois = JSON.stringify(JSON.parse(novos.get('package.json').toString('utf8')).dependencies || {});
      if (depsAntes !== depsDepois) {
        log('Dependências mudaram: rodando npm install (sem scripts de instalação)…');
        const r = spawnSync('npm', ['install', '--omit=dev', '--ignore-scripts', '--no-audit', '--no-fund'], { cwd: PASTA, shell: true, encoding: 'utf8' });
        if (r.status !== 0) throw new Error(`npm install falhou: ${(r.stderr || '').slice(0, 300)}`);
      }
      testarPonte();
    } catch (e) {
      log(`Atualização falhou (${e.message}). Voltando para a versão ${local}…`);
      for (const nome of ARQUIVOS) {
        fs.rmSync(path.join(PASTA, `${nome}.novo`), { force: true });
        if (fs.existsSync(path.join(anterior, nome))) fs.copyFileSync(path.join(anterior, nome), path.join(PASTA, nome));
      }
      throw e;
    }
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
  log(`Ponte atualizada para a versão ${remota}.`);
  return { atualizou: true, de: local, para: remota };
}

// Rodando direto: node atualizar.js
if (import.meta.url === pathToFileURL(process.argv[1] || '').href) {
  let cfg = {};
  try { cfg = (await import('./banco.js')).lerConfig(); } catch { /* sem config: usa o padrão */ }
  try {
    const r = await verificarAtualizacao({ cfg });
    console.log(r.atualizou ? 'Reinicie a ponte (parar.bat e iniciar) para usar a versão nova.' : `Nada a fazer: ${r.motivo}${r.de ? ` (versão ${r.de})` : ''}.`);
  } catch (e) {
    console.error('Não consegui atualizar:', e.message);
    process.exitCode = 1;
  }
}
