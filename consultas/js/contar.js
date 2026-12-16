// Contar estoque pela câmera do celular. NÃO usa a ponte (o celular não chega ao Trier): o computador abre a contagem
// (Controlados → Contagem do estoque → Contar pelo celular) e manda a lista para o Firebase; aqui o celular bipa.
//   contagem_sessoes/{id}                        { data, titulo, chave, tipo, status: 'aberta' | 'encerrada', nPartes, nProdutos }
//   contagem_sessoes/{id}/partes/{n}             { n, produtos: [{ i: código, n: nome, c: [códigos de barras], l: [{ lote, validade }] }] }
//   contagem_sessoes/{id}/leituras/{uid_aparelho} { aparelho, valores: { 'código|lote': quantidade } }
// Cada aparelho grava só o seu documento; o computador soma todos. A quantidade do sistema não vem para o celular, de
// propósito: quem conta não sabe o número esperado. Chave do lote: 'id|LOTE'; 'id|' sem lote; 'id|+LOTE' fora do sistema.
// Endereços: contar.html (contagens abertas) · #sessao=ID
import { db } from '../../js/db.js';
import { $, $$, esc, html, icone, fmtData, fmtNum, toast, mensagemErro, normalizar, abrirDialogo } from '../../js/util.js';
import { podeVer } from '../../js/perm.js';
import { iniciar } from './comum.js';

const COL = 'contagem_sessoes';
const MODULO = { controlados: 'controlados', geral: 'contagem' }; // tipo da sessão → permissão
const FORMATOS = ['ean_13', 'ean_8', 'upc_a', 'upc_e'];
const SAIU_DA_MIRA = 1200; // ms sem ver o código para a próxima leitura do mesmo produto valer como outra caixa

// ---------- leitores de código de barras ----------
// O Chrome do Android traz o BarcodeDetector; onde ele não existe ou não lê EAN, entra a biblioteca ZXing (mesma interface).
async function leitorDoCelular() {
  try {
    const suportados = await window.BarcodeDetector.getSupportedFormats();
    if (!suportados.includes('ean_13')) return null;
    return new window.BarcodeDetector({ formats: FORMATOS.filter((x) => suportados.includes(x)) });
  } catch { return null; }
}
let carregando = null;
async function leitorReserva() {
  carregando ||= new Promise((ok, falha) => {
    const s = document.createElement('script');
    s.src = 'https://cdn.jsdelivr.net/npm/barcode-detector@3.2.6/dist/iife/ponyfill.js';
    s.integrity = 'sha384-SC+eeXw6D/wcY+7WXZ/FOrAewXC8KjstorLGl/wE/i/pnh5n3WzfaIuDyOHylAof';
    s.crossOrigin = 'anonymous';
    s.onload = ok;
    s.onerror = () => falha(new Error('Não baixou a biblioteca do leitor.'));
    document.head.append(s);
  });
  try { await carregando; } catch (e) { carregando = null; throw e; }
  return new window.BarcodeDetectionAPI.BarcodeDetector({ formats: FORMATOS });
}
const semZeros = (c) => String(c).replace(/^0+/, '');

const aparelho = (() => {
  const K = 'farmarotina-aparelho';
  try {
    let id = localStorage.getItem(K);
    if (!id) { id = Math.random().toString(36).slice(2, 10); localStorage.setItem(K, id); }
    return id;
  } catch { return Math.random().toString(36).slice(2, 10); }
})();

let perfil = null;
let sair = () => {}; // desliga a câmera e os ouvintes da tela atual

// ---------- lista de contagens abertas ----------
function telaLista(main) {
  main.innerHTML = '';
  main.append(html(`<div class="pagina contar">
    <div class="pagina-topo"><h1>${icone('barcode')} Contar estoque</h1></div>
    <div data-lista><div class="vazio">${icone('loader-2 girar')} Procurando contagens abertas…</div></div></div>`));
  const alvo = $('[data-lista]', main);
  sair = db.observar(COL, (todas) => {
    const lista = todas.filter((s) => podeVer(MODULO[s.tipo]));
    lista.sort((a, b) => String(b.criadoLocal).localeCompare(String(a.criadoLocal)));
    alvo.innerHTML = lista.length
      ? `<div class="lista">${lista.map((s) => `<a class="linha" href="#sessao=${encodeURIComponent(s.id)}">
          <div class="linha-texto"><div class="linha-titulo">${esc(s.titulo)}</div>
          <div class="linha-sub">começou em ${fmtData(s.data)} · ${fmtNum(s.nProdutos, 0)} produtos · aberta por ${esc(s.criadoPorNome || '')}</div></div>
          ${icone('chevron-right')}</a>`).join('')}</div>`
      : `<div class="vazio cartao">${icone('device-desktop')} Nenhuma contagem aberta.<br>No computador da farmácia, abra <b>Controlados → Contagem do estoque</b> ou <b>Contagem geral</b>,
          comece ou continue uma contagem e clique em <b>Contar pelo celular</b>.</div>`;
  }, { onde: ['status', 'aberta'], erro: (e) => { alvo.innerHTML = `<div class="alerta perigo">${esc(mensagemErro(e))}</div>`; } });
}

// ---------- contagem ----------
async function telaContar(main, id) {
  main.innerHTML = `<div class="vazio">${icone('loader-2 girar')} Baixando a lista de produtos…</div>`;
  const colLeituras = `${COL}/${id}/leituras`;
  const docId = `${perfil.id}_${aparelho}`;
  const guardado = `farmarotina-contar-${id}-${perfil.id}`;
  const [sessao, partes, salvo] = await Promise.all([
    db.obter(COL, id), db.listar(`${COL}/${id}/partes`, { ordem: 'n', desc: false }), db.obter(colLeituras, docId)]);
  if (!sessao || sessao.status !== 'aberta') {
    main.innerHTML = `<div class="pagina"><div class="alerta atencao">${icone('lock')}<span>Essa contagem não está aberta para o celular. No computador, abra a contagem e clique em <b>Contar pelo celular</b>.</span></div><a class="btn" href="#">Ver as abertas</a></div>`;
    return;
  }
  const produtos = partes.filter((p) => p.n < sessao.nPartes).flatMap((p) => p.produtos).map((p) => ({ ...p, l: p.l.map((x) => [x.lote, x.validade]) }));
  if (partes.length < sessao.nPartes) throw new Error('A lista de produtos veio incompleta. Confira a internet e abra de novo.');
  const porId = new Map(produtos.map((p) => [p.i, p]));
  const porCodigo = new Map();
  for (const p of produtos) for (const c of p.c) if (!porCodigo.has(semZeros(c))) porCodigo.set(semZeros(c), p); // os com saldo vêm antes
  const porLote = sessao.tipo !== 'geral';

  // O que está neste aparelho vale mais que o da nuvem (pode ter leitura feita sem internet)
  let valores = { ...(salvo?.valores || {}) };
  try { valores = JSON.parse(localStorage.getItem(guardado)) || valores; } catch { /* usa o da nuvem */ }
  let historico = []; // [[chave, quanto somou]] para o Desfazer
  let ultima = '';    // chave da última leitura, mostrada no cartão

  main.innerHTML = '';
  main.append(html(`<div class="pagina contar">
    <div class="contar-topo"><a class="btn icone" href="#" aria-label="Voltar">${icone('arrow-left')}</a>
      <div><b>${esc(sessao.titulo)}</b><small class="mudo" data-estado></small></div></div>
    <div class="contar-camera" data-camera>
      <video playsinline muted></video><div class="contar-mira"></div>
      <div class="contar-aviso" data-aviso></div>
      <button type="button" class="btn pri contar-ligar" data-ligar>${icone('camera')} Ligar a câmera</button>
      <button type="button" class="btn icone contar-luz" data-luz hidden aria-label="Lanterna">${icone('bulb')}</button>
    </div>
    <div class="alerta perigo contar-problema" data-problema hidden></div>
    <section class="cartao contar-ultima" data-ultima></section>
    <div class="contar-acoes">
      <button type="button" class="btn" data-desfazer>${icone('arrow-back-up')} Desfazer</button>
      <button type="button" class="btn" data-buscar>${icone('search')} Sem código</button>
      <button type="button" class="btn" data-contados>${icone('list-check')} Contados</button>
    </div></div>`));
  const estadoEl = $('[data-estado]', main);

  // ---------- gravação (junta as leituras seguidas numa só) ----------
  let timer = null;
  let erroEnvio = '';
  let vivo = true;
  const guardarLocal = () => { try { localStorage.setItem(guardado, JSON.stringify(valores)); } catch { /* ignora */ } };
  const enviar = async () => {
    clearTimeout(timer);
    timer = null;
    try {
      const { status } = await db.definir(colLeituras, docId, { aparelho, valores: { ...valores } });
      erroEnvio = status === 'pendente' ? 'sem internet, envia depois' : '';
    } catch (e) { erroEnvio = mensagemErro(e); }
    mostrarEstado();
  };
  const mudou = () => { guardarLocal(); clearTimeout(timer); timer = setTimeout(enviar, 700); desenhar(); };
  const aoEsconder = () => { if (document.hidden && timer) enviar(); };
  document.addEventListener('visibilitychange', aoEsconder);

  const total = () => Object.values(valores).reduce((s, n) => s + n, 0);
  function mostrarEstado() {
    const nProd = new Set(Object.keys(valores).map((k) => k.split('|')[0])).size;
    estadoEl.textContent = `${fmtNum(total(), 2)} caixa(s) · ${nProd} produto(s)${timer ? ' · enviando…' : erroEnvio ? ` · ${erroEnvio}` : total() ? ' · enviado' : ''}`;
    estadoEl.classList.toggle('contar-erro', !!erroEnvio);
  }

  // ---------- contar ----------
  const partesDe = (chave) => {
    const i = chave.indexOf('|');
    const lote = chave.slice(i + 1);
    return { p: porId.get(Number(chave.slice(0, i))), lote: lote.replace(/^\+/, ''), fora: lote.startsWith('+') };
  };
  const rotLote = ({ p, lote, fora }) => (lote ? `Lote ${lote}${fora ? ' (fora do sistema)' : validade(p, lote)}` : porLote ? 'Sem lote' : `Cód. ${p.i}`);
  const validade = (p, lote) => { const v = p.l.find(([l]) => l === lote)?.[1]; return v ? ` · val. ${fmtData(v).slice(3)}` : ''; };
  const definir = (chave, n) => { if (n > 0) valores[chave] = Math.round(n * 1000) / 1000; else delete valores[chave]; };

  function somar(chave, n = 1) {
    definir(chave, (valores[chave] || 0) + n);
    historico.push([chave, n]);
    if (historico.length > 200) historico.shift();
    ultima = chave;
    mudou();
  }

  // Um lote só: conta direto. Mais de um: pergunta, porque o código de barras comum não diz o lote.
  let pausada = false;
  async function contarProduto(p) {
    if (p.l.length <= 1) { somar(`${p.i}|${p.l[0]?.[0] ?? ''}`); bipe(true); return; }
    bipe(true);
    const chave = await escolherLote(p);
    if (chave) somar(chave);
  }

  function escolherLote(p) {
    pausada = true;
    return new Promise((ok) => {
      const corpo = html(`<div class="contar-lotes"><p><b>${esc(p.n)}</b></p>
        ${p.l.map(([lote, val], k) => `<button type="button" class="btn" data-k="${k}"><b>${esc(lote || 'Sem lote')}</b>${val ? `<small>val. ${fmtData(val)}</small>` : ''}</button>`).join('')}
        <button type="button" class="btn" data-outro>${icone('plus')} Outro lote</button></div>`);
      const { dlg, fechar } = abrirDialogo('Qual é o lote da caixa?', corpo);
      let respondido = false;
      const responder = (chave) => {
        if (respondido) return;
        respondido = true;
        pausada = false;
        mira.visto = Date.now();
        ok(chave);
      };
      const escolher = (chave) => { responder(chave); fechar(); };
      dlg.addEventListener('close', () => responder(null)); // fechou sem escolher: não conta
      $$('[data-k]', corpo).forEach((b) => { b.onclick = () => escolher(`${p.i}|${p.l[b.dataset.k][0]}`); });
      $('[data-outro]', corpo).onclick = () => {
        const lote = (prompt('Número do lote impresso na caixa:') || '').trim().toUpperCase();
        if (lote) escolher(p.l.some(([l]) => l === lote) ? `${p.i}|${lote}` : `${p.i}|+${lote}`);
      };
    });
  }

  function desenhar() {
    mostrarEstado();
    const alvo = $('[data-ultima]', main);
    $('[data-desfazer]', main).disabled = !historico.length;
    if (!ultima) { alvo.innerHTML = '<div class="mudo">Aponte para o código de barras da caixa. Entre duas caixas iguais, tire a câmera do código por um instante.</div>'; return; }
    const x = partesDe(ultima);
    alvo.innerHTML = `<div class="contar-nome"><b>${esc(x.p.n)}</b><small>${esc(rotLote(x))}</small></div>
      <div class="contar-qtd"><button type="button" class="btn icone" data-menos aria-label="Menos uma">${icone('minus')}</button>
        <input inputmode="decimal" value="${String(valores[ultima] || 0).replace('.', ',')}" data-valor aria-label="Quantidade contada">
        <button type="button" class="btn icone" data-mais aria-label="Mais uma">${icone('plus')}</button></div>
      ${porLote ? `<button type="button" class="link" data-trocar>${icone('replace')} Trocar o lote desta caixa</button>` : ''}`;
    $('[data-mais]', alvo).onclick = () => somar(ultima, 1);
    $('[data-menos]', alvo).onclick = () => { if (valores[ultima]) somar(ultima, -Math.min(1, valores[ultima])); };
    $('[data-valor]', alvo).onchange = (e) => {
      const n = Number(e.target.value.trim().replace(',', '.'));
      if (!Number.isFinite(n) || n < 0) { toast('Quantidade inválida', 'erro'); desenhar(); return; }
      somar(ultima, n - (valores[ultima] || 0));
    };
    if (porLote) $('[data-trocar]', alvo).onclick = async () => {
      const de = ultima;
      if (!valores[de]) return;
      const para = await escolherLote(x.p);
      if (!para || para === de) return;
      const n = Math.min(1, valores[de]);
      definir(de, valores[de] - n);
      historico = []; // a troca mexe em dois lotes: o Desfazer recomeça daqui
      somar(para, n);
    };
  }

  $('[data-desfazer]', main).onclick = () => {
    const h = historico.pop();
    if (!h) return;
    definir(h[0], (valores[h[0]] || 0) - h[1]);
    ultima = h[0];
    avisar(`Desfeito: ${partesDe(h[0]).p.n}`, true);
    mudou();
  };

  // Caixa sem código legível: procura pelo nome ou digita o código (serve também para leitor Bluetooth)
  $('[data-buscar]', main).onclick = () => {
    pausada = true;
    const corpo = html(`<div><input type="search" placeholder="Nome, código ou código de barras" enterkeyhint="search" autocomplete="off">
      <div class="lista contar-busca"></div></div>`);
    const { dlg, fechar } = abrirDialogo('Contar sem a câmera', corpo);
    let escolheu = false;
    const escolher = (p) => { escolheu = true; fechar(); pausada = false; contarProduto(p); };
    dlg.addEventListener('close', () => { if (!escolheu) pausada = false; });
    const input = $('input', corpo);
    const lista = $('.lista', corpo);
    const achar = () => {
      const t = normalizar(input.value).trim();
      if (t.length < 2) return [];
      const exato = /^\d+$/.test(t) && (porCodigo.get(semZeros(t)) || porId.get(Number(t)));
      if (exato) return [exato];
      const palavras = t.split(/\s+/);
      return produtos.filter((p) => palavras.every((w) => normalizar(p.n).includes(w))).slice(0, 30);
    };
    input.oninput = () => {
      lista.innerHTML = achar().map((p) => `<button type="button" class="linha" data-id="${p.i}"><span class="linha-texto">${esc(p.n)}</span></button>`).join('')
        || (input.value.trim().length < 2 ? '' : '<div class="vazio">Nada encontrado nesta contagem.</div>');
    };
    input.onkeydown = (e) => { if (e.key === 'Enter') { const r = achar(); if (r.length === 1) escolher(r[0]); } };
    lista.onclick = (e) => { const b = e.target.closest('[data-id]'); if (b) escolher(porId.get(Number(b.dataset.id))); };
    input.focus();
  };

  $('[data-contados]', main).onclick = () => {
    pausada = true;
    const linhas = Object.entries(valores).map(([k, n]) => ({ k, n, ...partesDe(k) })).filter((x) => x.p).sort((a, b) => a.p.n.localeCompare(b.p.n, 'pt-BR'));
    const corpo = html(`<div>${linhas.length ? `<p class="mudo pequeno">Toque para corrigir a quantidade.</p><div class="lista">${linhas.map((x) => `<button type="button" class="linha" data-k="${esc(x.k)}">
      <span class="linha-texto"><b>${esc(x.p.n)}</b><small class="mudo">${esc(rotLote(x))}</small></span><b>${fmtNum(x.n, 2)}</b></button>`).join('')}</div>` : '<div class="vazio">Nada contado neste aparelho ainda.</div>'}</div>`);
    const { dlg, fechar } = abrirDialogo('Contados neste aparelho', corpo);
    dlg.addEventListener('close', () => { pausada = false; });
    corpo.onclick = (e) => { const b = e.target.closest('[data-k]'); if (b) { ultima = b.dataset.k; fechar(); pausada = false; desenhar(); } };
  };

  // ---------- câmera ----------
  const video = $('video', main);
  const avisoEl = $('[data-aviso]', main);
  const mira = { codigo: '', visto: 0 };
  let fluxo = null, audio = null, trava = null, avisoTimer;

  function bipe(bom) {
    navigator.vibrate?.(bom ? 60 : [80, 60, 80]);
    if (!audio) return;
    const o = audio.createOscillator(), g = audio.createGain();
    o.frequency.value = bom ? 1250 : 300;
    g.gain.value = 0.25;
    o.connect(g).connect(audio.destination);
    o.start();
    o.stop(audio.currentTime + (bom ? 0.09 : 0.3));
  }
  function avisar(texto, bom) {
    avisoEl.textContent = texto;
    avisoEl.className = `contar-aviso mostrar ${bom ? 'ok' : 'erro'}`;
    clearTimeout(avisoTimer);
    avisoTimer = setTimeout(() => { avisoEl.className = 'contar-aviso'; }, 1600);
  }

  // Na prateleira aparecem vários códigos juntos: vale só o mais perto do centro, dentro da mira
  function naMira(codigos) {
    const cw = video.clientWidth, ch = video.clientHeight;
    const escala = Math.max(cw / video.videoWidth, ch / video.videoHeight); // object-fit: cover
    let melhor = null;
    for (const c of codigos) {
      const b = c.boundingBox;
      const dx = Math.abs(b.x + b.width / 2 - video.videoWidth / 2) * escala / cw;
      const dy = Math.abs(b.y + b.height / 2 - video.videoHeight / 2) * escala / ch;
      if (dx > 0.4 || dy > 0.25) continue;
      if (!melhor || dx + dy < melhor.d) melhor = { d: dx + dy, codigo: semZeros(c.rawValue) };
    }
    return melhor?.codigo || '';
  }

  function leu(codigo) {
    const agora = Date.now();
    const repetido = codigo === mira.codigo && agora - mira.visto < SAIU_DA_MIRA;
    mira.codigo = codigo;
    mira.visto = agora;
    if (repetido) return;
    const p = porCodigo.get(codigo);
    if (!p) { bipe(false); avisar(`Código ${codigo} não está nesta contagem`, false); return; }
    avisar(p.n, true);
    contarProduto(p);
  }

  // O motivo fica na tela até a próxima tentativa (um aviso que some não ajuda quem está com a câmera parada)
  function problema(texto, detalhe = '') {
    const el = $('[data-problema]', main);
    el.hidden = !texto;
    el.innerHTML = texto ? `${icone('alert-triangle')}<span>${esc(texto)}${detalhe ? `<br><small>${esc(detalhe)}</small>` : ''}</span>` : '';
  }

  async function abrirCamera() {
    if (!navigator.mediaDevices?.getUserMedia) throw Object.assign(new Error(''), { name: 'SemCamera' });
    const tentativas = [{ facingMode: 'environment', width: { ideal: 1280 }, height: { ideal: 720 } }, { facingMode: 'environment' }, true];
    for (const [k, v] of tentativas.entries()) {
      try { return await navigator.mediaDevices.getUserMedia({ video: v, audio: false }); } catch (e) {
        if (['NotAllowedError', 'SecurityError', 'NotFoundError'].includes(e.name) || k === tentativas.length - 1) throw e;
      }
    }
    return null;
  }

  async function ligar() {
    const botao = $('[data-ligar]', main);
    const rotulo = (t) => { botao.innerHTML = `${icone(t ? 'loader-2 girar' : 'camera')} ${t || 'Ligar a câmera'}`; botao.disabled = !!t; };
    problema('');
    rotulo('Abrindo… permita o uso da câmera');
    try { audio ||= new (window.AudioContext || window.webkitAudioContext)(); audio.resume?.(); } catch { /* sem som, só vibra */ }
    try {
      const novo = await abrirCamera();
      if (!vivo) { novo.getTracks().forEach((t) => t.stop()); return; }
      fluxo = novo;
      video.muted = true;
      video.srcObject = fluxo;
      await video.play();
    } catch (e) {
      console.error(e);
      fluxo?.getTracks().forEach((t) => t.stop());
      fluxo = null;
      rotulo('');
      problema({
        NotAllowedError: 'A câmera está bloqueada para este site. Toque no cadeado ao lado do endereço → Permissões → Câmera → Permitir, e tente de novo.',
        NotFoundError: 'Não achei nenhuma câmera neste aparelho.',
        NotReadableError: 'A câmera está sendo usada por outro aplicativo. Feche-o e tente de novo.',
        SemCamera: 'Este navegador não dá acesso à câmera. Abra o FarmaRotina no Chrome.',
      }[e.name] || 'Não consegui abrir a câmera.', `${e.name}${e.message ? `: ${e.message}` : ''}`);
      return;
    }
    const meu = fluxo;
    const trilha = meu.getVideoTracks()[0];
    const luz = $('[data-luz]', main);
    if (trilha.getCapabilities?.().torch) {
      let acesa = false;
      luz.hidden = false;
      luz.classList.remove('pri');
      luz.onclick = () => { acesa = !acesa; trilha.applyConstraints({ advanced: [{ torch: acesa }] }).catch(() => {}); luz.classList.toggle('pri', acesa); };
    }
    // Câmera tomada por outro app ou tela bloqueada: volta o botão
    trilha.onended = () => { if (fluxo === meu) { fluxo = null; luz.hidden = true; botao.hidden = false; rotulo(''); } };
    navigator.wakeLock?.request('screen').then((t) => { trava = t; if (!vivo) t.release(); }).catch(() => {});

    rotulo('Preparando o leitor…');
    let detector, reserva = false;
    try {
      detector = await leitorDoCelular();
      if (!detector) { detector = await leitorReserva(); reserva = true; }
    } catch (e) {
      console.error(e);
      problema('A câmera abriu, mas o leitor de código de barras não carregou. Confira a internet e ligue de novo, ou use "Sem código".', e.message);
      meu.getTracks().forEach((t) => t.stop());
      if (fluxo === meu) fluxo = null;
      luz.hidden = true;
      rotulo('');
      return;
    }
    if (!vivo || fluxo !== meu) return;
    botao.hidden = true;
    rotulo('');
    let falhas = 0;
    const ciclo = async () => {
      if (!vivo || fluxo !== meu) return;
      if (!pausada && !document.hidden && video.readyState >= 2) {
        try {
          const codigo = naMira(await detector.detect(video));
          if (codigo && vivo && !pausada) leu(codigo);
          falhas = 0;
        } catch (e) {
          if (++falhas === 10) {
            console.error(e);
            if (reserva) problema('O leitor de código de barras não respondeu. Use "Sem código".', e.message);
            else {
              try { detector = await leitorReserva(); reserva = true; falhas = 0; } catch (e2) { problema('O leitor de código de barras deste celular não respondeu. Use "Sem código".', e2.message); }
            }
          }
        }
      }
      setTimeout(ciclo, 100);
    };
    ciclo();
  }
  $('[data-ligar]', main).onclick = ligar;

  // Contagem encerrada no computador enquanto o celular bipava
  const pararSessao = db.observar(COL, (abertas, { doCache }) => {
    if (!vivo || doCache || abertas.some((s) => s.id === id)) return;
    const faltouEnviar = !!timer || !!erroEnvio;
    clearTimeout(timer);
    timer = null;
    sair();
    if (!faltouEnviar) { try { localStorage.removeItem(guardado); } catch { /* ignora */ } }
    main.innerHTML = `<div class="pagina"><div class="alerta info">${icone('circle-check')}<span>A contagem no celular foi parada no computador. O que foi enviado está salvo.</span></div>
      ${faltouEnviar ? `<div class="alerta perigo">${icone('alert-triangle')}<span>As últimas leituras deste celular não chegaram ao computador. Este aparelho contou <b>${fmtNum(total(), 2)}</b> caixa(s);
        a última foi <b>${esc(ultima ? partesDe(ultima).p.n : '—')}</b>. Confira esse trecho no computador.</span></div>` : ''}<a class="btn" href="#">Ver as abertas</a></div>`;
  }, { onde: ['status', 'aberta'] });

  sair = () => {
    if (!vivo) return;
    vivo = false;
    if (timer) enviar();
    pararSessao();
    document.removeEventListener('visibilitychange', aoEsconder);
    fluxo?.getTracks().forEach((t) => t.stop());
    trava?.release().catch(() => {});
    audio?.close();
  };
  // Se havia contagem guardada só no aparelho, manda de novo
  if (Object.keys(valores).length && JSON.stringify(valores) !== JSON.stringify(salvo?.valores || {})) timer = setTimeout(enviar, 500);
  desenhar();
}

iniciar({
  atual: 'contar',
  modulos: ['controlados', 'contagem'],
  titulo: 'a contagem do estoque',
  montar: async (main, p) => {
    perfil = p;
    const abrir = async () => {
      sair();
      sair = () => {};
      window.scrollTo(0, 0);
      const id = new URLSearchParams(location.hash.slice(1)).get('sessao');
      try {
        if (id && !id.includes('/')) await telaContar(main, id);
        else telaLista(main);
      } catch (e) {
        console.error(e);
        main.innerHTML = `<div class="pagina"><div class="alerta perigo">${icone('alert-triangle')}<span>${esc(mensagemErro(e))}</span></div><a class="btn" href="#">Voltar</a></div>`;
      }
    };
    window.addEventListener('hashchange', abrir);
    await abrir();
  },
});
