// Lista de aplicações de um tratamento com repetição (Injetáveis): uma linha por dose, em ordem,
// com a bolinha para marcar como concluída (riscada quando concluída) e a data editável.
// Guardada no próprio registro: doses = [{ n, data: 'AAAA-MM-DD', feita, manual }]
//  - a dose deste registro ("Esta é a dose nº") já nasce concluída e não se desmarca;
//  - as datas seguem o intervalo a partir da anterior; mudar uma data à mão empurra as seguintes;
//  - a próxima aplicação (agenda) = primeira dose não concluída.
import { $$, esc, icone, fmtData } from './util.js';

const DIAS_INTERVALO = { 'A cada 2 dias': 2, 'Semanal': 7, 'Quinzenal': 15 };
const pad = (n) => String(n).padStart(2, '0');
export const repete = (v) => !!v.intervalo && v.intervalo !== 'Dose única';
export const MAX_DOSES = 60;

// Data (AAAA-MM-DD) somada de um intervalo; null se o intervalo não tiver dias definidos
export function somarIntervalo(dia, v) {
  if (!dia) return null;
  const d = new Date(`${dia.slice(0, 10)}T12:00`);
  if (v.intervalo === 'Mensal') d.setMonth(d.getMonth() + 1);
  else {
    const dias = DIAS_INTERVALO[v.intervalo] ?? (v.intervalo === 'Outro' ? v.intervaloDias : null);
    if (!(dias > 0)) return null;
    d.setDate(d.getDate() + dias);
  }
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

// Total de doses válido (para montar a lista)
const totalDe = (v) => (repete(v) && Number.isInteger(v.totalDoses) && v.totalDoses > 0 ? Math.min(v.totalDoses, MAX_DOSES) : 0);
export const temLista = (v) => totalDe(v) > 0;

// Monta (ou remonta) a lista a partir dos campos do registro, guardando o que já foi marcado ou mudado à mão.
export function gerarDoses(v, atual = []) {
  const total = totalDe(v);
  if (!total) return [];
  const inicio = Math.min(Math.max(1, Number(v.dose) || 1), total);
  const antes = new Map((atual || []).map((x) => [x.n, x]));
  const lista = [];
  let anterior = null;
  for (let n = inicio; n <= total; n++) {
    const velho = antes.get(n);
    let data;
    if (n === inicio) data = (v.dataHora || '').slice(0, 10) || velho?.data || null;
    else if (velho?.manual && velho.data) data = velho.data;
    else data = somarIntervalo(anterior, v);
    lista.push({ n, data, feita: n === inicio ? true : !!velho?.feita, manual: n !== inicio && !!velho?.manual });
    anterior = data;
  }
  return lista;
}

// Mudou a data de uma dose à mão: as seguintes que não foram mudadas à mão andam junto
export function mudarData(lista, n, data, v) {
  let anterior = null;
  return lista.map((x) => {
    let novo = x;
    if (x.n === n) novo = { ...x, data, manual: true };
    else if (x.n > n && !x.manual) novo = { ...x, data: somarIntervalo(anterior, v) || x.data };
    anterior = novo.data;
    return novo;
  });
}

export const proximaPendente = (lista) => (lista || []).find((x) => !x.feita) || null;
export const concluidas = (lista) => (lista || []).filter((x) => x.feita).length;

// HTML da lista. editavel: bolinha clicável e data num campo de data
export function htmlDoses(lista, { editavel = true, primeira = null } = {}) {
  if (!lista?.length) return '';
  const prox = proximaPendente(lista);
  return `<ul class="doses">${lista.map((x) => {
    const travada = x.n === primeira; // a dose deste registro
    const classe = ['dose', x.feita ? 'feita' : '', prox && x.n === prox.n ? 'proxima' : ''].join(' ');
    const bolinha = editavel && !travada
      ? `<button type="button" class="dose-bolinha" data-dose-n="${x.n}" aria-pressed="${x.feita}" title="${x.feita ? 'Desmarcar' : 'Marcar como aplicada'}">${x.feita ? icone('check') : ''}</button>`
      : `<span class="dose-bolinha" aria-hidden="true">${x.feita ? icone('check') : ''}</span>`;
    const data = editavel && !x.feita
      ? `<input type="date" class="dose-data" data-dose-data="${x.n}" value="${esc(x.data || '')}" aria-label="Data da dose ${x.n}">`
      : `<span class="dose-data">${x.data ? fmtData(x.data) : '—'}</span>`;
    return `<li class="${classe}">${bolinha}${data}<span class="dose-n">dose ${x.n}${travada ? ' · este registro' : ''}</span></li>`;
  }).join('')}</ul>`;
}

// Liga os cliques e as mudanças de data de uma lista já desenhada em "el". aoMudar(novaLista)
export function ligarDoses(el, obter, v, aoMudar) {
  $$('[data-dose-n]', el).forEach((b) => {
    b.onclick = () => {
      const n = Number(b.dataset.doseN);
      aoMudar(obter().map((x) => (x.n === n ? { ...x, feita: !x.feita } : x)));
    };
  });
  $$('[data-dose-data]', el).forEach((i) => {
    i.onchange = () => { if (i.value) aoMudar(mudarData(obter(), Number(i.dataset.doseData), i.value, v)); };
  });
}
