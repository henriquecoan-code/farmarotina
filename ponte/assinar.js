// Assina uma versão da ponte para a atualização automática (roda só no computador do dono, ANTES do commit).
//
//   node ponte/assinar.js              gera ponte/manifesto.json (versão + SHA-256 de cada arquivo + assinatura)
//   node ponte/assinar.js --gerar-chave  cria o par de chaves (uma vez só); mostra a chave PÚBLICA para pôr no atualizar.js
//
// A chave PRIVADA fica em C:\FarmaRotinaChave\ponte-privada.pem (ou no caminho de PONTE_CHAVE_PRIVADA): fora do
// repositório e fora do OneDrive. Guarde uma cópia num pendrive. Sem ela não dá para publicar atualização da ponte;
// se ela vazar, gere outra e reinstale o atualizar.js à mão nos computadores.
// Os computadores da farmácia só instalam uma versão se a assinatura bater com a chave pública do atualizar.js.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { ARQUIVOS, hashArquivo, textoManifesto } from './atualizar.js';

const PASTA = path.dirname(fileURLToPath(import.meta.url));
const CHAVE = process.env.PONTE_CHAVE_PRIVADA || 'C:\\FarmaRotinaChave\\ponte-privada.pem';

if (process.argv.includes('--gerar-chave')) {
  if (fs.existsSync(CHAVE)) {
    console.error(`Já existe uma chave em ${CHAVE}. Não vou sobrescrever.`);
    process.exit(1);
  }
  const { privateKey, publicKey } = crypto.generateKeyPairSync('ed25519');
  fs.mkdirSync(path.dirname(CHAVE), { recursive: true });
  fs.writeFileSync(CHAVE, privateKey.export({ type: 'pkcs8', format: 'pem' }), { mode: 0o600 });
  console.log(`Chave privada gravada em ${CHAVE} (NÃO vai para o GitHub; guarde uma cópia num pendrive).`);
  console.log('Chave pública (vai no CHAVE_PUBLICA do ponte/atualizar.js):');
  console.log(publicKey.export({ type: 'spki', format: 'pem' }));
  process.exit(0);
}

const versao = /const VERSAO = '([\d.]+)'/.exec(fs.readFileSync(path.join(PASTA, 'servidor.js'), 'utf8'))?.[1];
if (!versao) { console.error('Não achei o VERSAO no servidor.js.'); process.exit(1); }
let privada;
try { privada = crypto.createPrivateKey(fs.readFileSync(CHAVE)); } catch (e) {
  console.error(`Não consegui ler a chave privada em ${CHAVE}: ${e.message}`);
  process.exit(1);
}
const arquivos = Object.fromEntries(ARQUIVOS.map((nome) => [nome, hashArquivo(fs.readFileSync(path.join(PASTA, nome)))]));
const manifesto = { versao, arquivos, assinadoEm: new Date().toISOString() };
const assinatura = crypto.sign(null, Buffer.from(textoManifesto(manifesto)), privada).toString('base64');
fs.writeFileSync(path.join(PASTA, 'manifesto.json'), JSON.stringify({ manifesto, assinatura }, null, 2) + '\n');
console.log(`ponte/manifesto.json assinado para a versão ${versao} (${ARQUIVOS.length} arquivos). Faça o commit junto.`);
