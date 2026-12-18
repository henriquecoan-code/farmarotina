// Consultas do crediário no banco do Trier (somente leitura).
//
// O que se descobriu da estrutura (filial 3; as filiais 1 e 2 são CNPJs antigos):
//  - cadcredi: uma linha por parcela (cod_rede, cod_filial, num_nota, num_seqcadvlrfp, num_parcela).
//      em aberto  = dat_receb IS NULL
//      recebida   = dat_receb preenchida; num_seqrec agrupa o que foi pago junto (o "recebimento"); num_caixa = caixa do dia
//      cancelada  = dat_cancreceb preenchida (não entra nos totais recebidos)
//      tip_venda  = 'V' venda, 'D' (a venda em cadcvend também é 'D')
//      vlr_recebido = vlr_receber + vlr_jurosrec + vlr_multa - vlr_descrec
//  - cadslddv: SALDO DEVEDOR. Quando o cliente paga só uma parte, o Trier baixa as parcelas inteiras e grava aqui o que
//      faltou (num_seqrecorig = recebimento que gerou; dat_refer = data; dat_vencto = novo vencimento).
//      Em aberto = dat_receb IS NULL e não cancelado. Quando é pago, recebe num_seqrec/num_caixareceb como uma parcela
//      e cobra juros pela mesma regra. Por isso, o valor pago num recebimento =
//      parcelas baixadas + saldos pagos - saldo novo gerado.
//  - cadclien: cadastro do cliente; prc_juros = % ao dia (juros simples), prc_multa = % de multa.
//      O Trier só cobra juros depois de alguns dias de atraso (carência, ajustável no config.json).
//  - cadabcai: abertura/fechamento de cada caixa.
//  - cadclien.flg_ativo: 'A' ativo / 'I' inativo (não 'S'/'N'); flg_bloqueado 'S'/'N'; flg_spc 'S' = marcado no SPC.

const SEM_ACENTO_DE = 'ÁÀÃÂÄÉÈÊËÍÌÎÏÓÒÕÔÖÚÙÛÜÇÑáàãâäéèêëíìîïóòõôöúùûüçñ';
const SEM_ACENTO_PARA = 'AAAAAEEEEIIIIOOOOOUUUUCNaaaaaeeeeiiiiooooouuuucn';
const semAcento = (s) => [...String(s)].map((c) => { const i = SEM_ACENTO_DE.indexOf(c); return i < 0 ? c : SEM_ACENTO_PARA[i]; }).join('');
const nomeSql = `upper(translate(cl.nom_cliente, '${SEM_ACENTO_DE}', '${SEM_ACENTO_PARA}'))`;

const telefone = `coalesce(nullif(trim(cl.num_celular), ''), nullif(trim(cl.num_fone), ''))`;
const r2 = (n) => Math.round((n + Number.EPSILON) * 100) / 100;

// Tudo o que está em aberto: parcelas + saldos devedores (o Postgres aplica os filtros de fora em cada parte)
const ABERTOS = `(
  SELECT c.cod_rede, c.cod_filial, c.cod_cliente, false AS saldo, c.num_nota AS nota, c.num_parcela AS parcela,
         c.qtd_parcelas AS total_parcelas, c.tip_venda AS tipo, c.dat_emissao AS emissao, c.dat_vencto AS vencimento,
         c.vlr_receber AS valor, NULL::int AS recibo_origem
    FROM cadcredi c WHERE c.dat_receb IS NULL
  UNION ALL
  SELECT s.cod_rede, s.cod_filial, s.cod_cliente, true, NULL, NULL, NULL, NULL, s.dat_refer, s.dat_vencto,
         s.vlr_receber, s.num_seqrecorig
    FROM cadslddv s WHERE s.dat_receb IS NULL AND s.dat_cancreceb IS NULL)`;

// Tudo o que foi baixado (parcelas e saldos pagos), uma linha por item, para agrupar por recebimento
const BAIXAS = (filtroC, filtroS) => `(
  SELECT c.cod_rede, c.cod_filial, c.num_seqrec AS recibo, c.dat_receb AS data, c.hor_receb AS hora, c.num_caixa AS caixa,
         c.cod_cliente, false AS saldo, c.vlr_receber AS valor, coalesce(c.vlr_jurosrec, 0) AS juros, coalesce(c.vlr_multa, 0) AS multa,
         coalesce(c.vlr_descrec, 0) AS desconto, coalesce(c.vlr_recebido, 0) AS baixado, c.dat_cancreceb IS NOT NULL AS cancelado
    FROM cadcredi c WHERE c.dat_receb IS NOT NULL AND ${filtroC}
  UNION ALL
  SELECT s.cod_rede, s.cod_filial, s.num_seqrec, s.dat_receb, s.hor_receb, s.num_caixareceb, s.cod_cliente, true, s.vlr_receber,
         coalesce(s.vlr_juros, 0), coalesce(s.vlr_multa, 0), coalesce(s.vlr_descto, 0), coalesce(s.vlr_recebido, 0),
         s.dat_cancreceb IS NOT NULL
    FROM cadslddv s WHERE s.dat_receb IS NOT NULL AND ${filtroS})`;

// Agrupa as baixas por recebimento e desconta o saldo novo que ficou: "recebido" = o que o cliente pagou de fato
const POR_RECIBO = (baixas) => `
  SELECT m.recibo, min(m.data) AS data, min(m.hora)::text AS hora, max(m.caixa) AS caixa,
         m.cod_cliente AS "clienteId", cl.nom_cliente AS cliente,
         count(*) FILTER (WHERE NOT m.saldo) AS parcelas, count(*) FILTER (WHERE m.saldo) AS "saldosPagos",
         sum(m.valor) AS original, sum(m.juros) AS juros, sum(m.multa) AS multa, sum(m.desconto) AS desconto,
         sum(m.baixado) AS baixado, g.gerado AS "saldoGerado", sum(m.baixado) - g.gerado AS recebido,
         bool_or(m.cancelado) AS cancelado
    FROM ${baixas} m
    LEFT JOIN cadclien cl ON cl.cod_rede = m.cod_rede AND cl.cod_cliente = m.cod_cliente
    LEFT JOIN LATERAL (
      SELECT coalesce(sum(s.vlr_receber), 0) AS gerado FROM cadslddv s
       WHERE s.cod_rede = m.cod_rede AND s.cod_filial = m.cod_filial AND s.num_seqrecorig = m.recibo AND s.dat_cancreceb IS NULL
    ) g ON true
   GROUP BY m.recibo, m.cod_cliente, cl.nom_cliente, g.gerado`;

// Juros e multa estimados para hoje, do jeito que o Trier calcula
export function encargos(p, cliente, carencia) {
  const dias = p.dias;
  if (dias <= carencia) return { juros: 0, multa: 0 };
  return {
    juros: r2(p.valor * (cliente.prcJuros || 0) / 100 * dias),
    multa: r2(p.valor * (cliente.prcMulta || 0) / 100),
  };
}

// Valor da parcela + juros e multa até hoje, igual ao encargos() acima (só depois da carência, 2 casas por parcela).
// "a" = parcela em aberto, "cl" = cadclien; carencia = o parâmetro SQL com os dias de carência (ex.: '$6').
const comJurosSql = (carencia) => `a.valor + CASE WHEN (current_date - a.vencimento) > ${carencia}
                 THEN round((a.valor * coalesce(cl.prc_juros, 0) / 100 * (current_date - a.vencimento))::numeric, 2)
                    + round((a.valor * coalesce(cl.prc_multa, 0) / 100)::numeric, 2)
                 ELSE 0 END`;

export async function buscarClientes(pool, { rede, filial, carencia = 10 }, busca) {
  const texto = semAcento(busca).trim().toUpperCase();
  if (texto.length < 2) return [];
  const digitos = texto.replace(/\D/g, '');
  const codigo = /^\d{1,9}$/.test(texto) ? Number(texto) : -1;
  const nome = '%' + texto.split(/\s+/).join('%') + '%';
  const { rows } = await pool.query(`
    SELECT cl.cod_cliente AS id, cl.nom_cliente AS nome, cl.num_cnpj AS cpf, ${telefone} AS telefone,
           cl.flg_bloqueado = 'S' AS bloqueado, coalesce(cl.flg_ativo, 'A') <> 'I' AS ativo,
           coalesce(s.aberto, 0) AS aberto, coalesce(s.vencido, 0) AS vencido, coalesce(s.parcelas, 0) AS parcelas,
           coalesce(s.com_juros, 0) AS "comJuros"
      FROM cadclien cl
      LEFT JOIN LATERAL (
        SELECT sum(a.valor) AS aberto, sum(a.valor) FILTER (WHERE a.vencimento < current_date) AS vencido, count(*) AS parcelas,
               sum(${comJurosSql('$6')}) AS com_juros
          FROM ${ABERTOS} a
         WHERE a.cod_rede = cl.cod_rede AND a.cod_cliente = cl.cod_cliente AND a.cod_filial = $2
      ) s ON true
     WHERE cl.cod_rede = $1
       AND (${nomeSql} LIKE $3 OR cl.cod_cliente = $4 OR ($5 <> '' AND length($5) >= 6 AND regexp_replace(coalesce(cl.num_cnpj, ''), '\\D', '', 'g') LIKE $5 || '%'))
     ORDER BY (coalesce(s.parcelas, 0) = 0), cl.nom_cliente
     LIMIT 30`, [rede, filial, nome, codigo, digitos, carencia]);
  return rows;
}

export async function cliente(pool, { rede, filial, carencia }, id) {
  const { rows: [cli] } = await pool.query(`
    SELECT cl.cod_cliente AS id, cl.nom_cliente AS nome, cl.num_cnpj AS cpf, ${telefone} AS telefone,
           cl.flg_bloqueado = 'S' AS bloqueado, coalesce(cl.flg_ativo, 'A') <> 'I' AS ativo, cl.vlr_limite AS limite,
           cl.prc_juros AS "prcJuros", cl.prc_multa AS "prcMulta", cl.dia_vencto AS "diaVencto",
           cl.dat_ultreceb AS "ultimoPagamento", cl.nom_observacao1 AS obs1, cl.nom_observacao2 AS obs2
      FROM cadclien cl WHERE cl.cod_rede = $1 AND cl.cod_cliente = $2`, [rede, id]);
  if (!cli) return null;

  // Parcelas e saldos devedores em aberto (saldo = true: sobra de um pagamento parcial)
  const { rows: parcelas } = await pool.query(`
    SELECT a.saldo, a.nota, a.parcela, a.total_parcelas AS "totalParcelas", a.tipo, a.emissao, a.vencimento, a.valor,
           a.recibo_origem AS "reciboOrigem", (current_date - a.vencimento) AS dias
      FROM ${ABERTOS} a
     WHERE a.cod_rede = $1 AND a.cod_filial = $2 AND a.cod_cliente = $3
     ORDER BY a.vencimento, a.saldo DESC, a.nota, a.parcela`, [rede, filial, id]);
  for (const p of parcelas) Object.assign(p, encargos(p, cli, carencia));

  // Últimos pagamentos, para conferir com o que o cliente diz
  const { rows: pagamentos } = await pool.query(`
    ${POR_RECIBO(BAIXAS('c.cod_rede = $1 AND c.cod_filial = $2 AND c.cod_cliente = $3',
      's.cod_rede = $1 AND s.cod_filial = $2 AND s.cod_cliente = $3'))}
    HAVING NOT bool_or(m.cancelado)
    ORDER BY min(m.data) DESC, min(m.hora) DESC LIMIT 6`, [rede, filial, id]);

  return { cliente: cli, parcelas, pagamentos, carencia };
}

// Produtos das notas marcadas no Crediário (relatório Data | Produto | Qtd. | Valor total).
// cadcredi.num_nota = cadcvend.num_nota (conferido: todas as notas em aberto têm venda e itens, do mesmo cliente).
// Valor do item = vlr_total + rateio do arredondamento da nota (vlr_ratacrearred − vlr_ratdescarred): assim a soma
// dos itens bate com o tot_nota (sem o rateio, ~4% das notas ficavam com diferença de centavos a alguns reais).
// Só notas do próprio cliente, mesmo que outro número venha no pedido.
export async function itensNotas(pool, { rede, filial }, clienteId, notas) {
  if (!notas.length) return [];
  const { rows } = await pool.query(`
    SELECT i.num_nota AS nota, cv.dat_emissao AS data, i.cod_reduzido AS "produtoId", trim(p.nom_produto) AS produto,
           i.qtd_produto AS quantidade,
           round(i.vlr_total + coalesce(i.vlr_ratacrearred, 0) - coalesce(i.vlr_ratdescarred, 0), 2) AS total
      FROM cadivend i
      JOIN cadcvend cv ON cv.cod_rede = i.cod_rede AND cv.cod_filial = i.cod_filial AND cv.num_nota = i.num_nota
      LEFT JOIN cadprodu p ON p.cod_reduzido = i.cod_reduzido
     WHERE i.cod_rede = $1 AND i.cod_filial = $2 AND cv.cod_cliente = $3 AND i.num_nota = ANY($4::int[])
       AND coalesce(i.flg_excluido, 'N') <> 'S'
     ORDER BY cv.dat_emissao, i.num_nota, i.num_sequencial`, [rede, filial, clienteId, notas]);
  return rows.map((r) => ({ ...r, quantidade: Number(r.quantidade), total: Number(r.total) }));
}

// Itens que compõem um SALDO DEVEDOR (que não tem nota própria), até fechar o valor do saldo.
// O saldo nasce de um pagamento parcial (num_seqrecorig). Esse recebimento baixou parcelas (cadcredi.num_seqrec) e
// às vezes outros saldos, que por sua vez vieram de outro recebimento: segue a cadeia (em qualquer filial, porque
// os saldos antigos vêm das filiais 1 e 2) e junta as notas das parcelas baixadas. Os itens mais recentes vêm
// primeiro: o que ficou devendo é o que foi comprado por último. Conferido em 600 saldos abertos: a cadeia
// cobre o valor em ~2/3; o resto (lançamentos antigos sem parcela) completa com as últimas compras no crediário
// até a data do saldo, marcadas como aproximadas.
const VALOR_ITEM = `round(i.vlr_total + coalesce(i.vlr_ratacrearred, 0) - coalesce(i.vlr_ratdescarred, 0), 2)`;
export async function itensSaldo(pool, { rede, filial }, clienteId, recibo) {
  const { rows: [saldo] } = await pool.query(`
    SELECT vlr_receber AS valor, dat_refer AS data FROM cadslddv
     WHERE cod_rede = $1 AND cod_filial = $2 AND cod_cliente = $3 AND num_seqrecorig = $4
       AND dat_receb IS NULL AND dat_cancreceb IS NULL
     ORDER BY dat_refer DESC LIMIT 1`, [rede, filial, clienteId, recibo]);
  if (!saldo) return null;
  const valor = Number(saldo.valor);
  const { rows: rastreados } = await pool.query(`
    WITH RECURSIVE rec(r, nivel, caminho) AS (
      SELECT $3::int, 0, ARRAY[$3::int]
      UNION ALL
      SELECT s.num_seqrecorig, rec.nivel + 1, rec.caminho || s.num_seqrecorig FROM rec
        JOIN cadslddv s ON s.cod_rede = $1 AND s.cod_cliente = $2 AND s.num_seqrec = rec.r AND s.num_seqrecorig IS NOT NULL
       WHERE NOT s.num_seqrecorig = ANY(rec.caminho) AND rec.nivel < 200),
    notas AS (SELECT DISTINCT c.cod_filial, c.num_nota FROM rec
                JOIN cadcredi c ON c.cod_rede = $1 AND c.cod_cliente = $2 AND c.num_seqrec = rec.r)
    SELECT i.num_nota AS nota, cv.dat_emissao AS data, i.cod_reduzido AS "produtoId", trim(p.nom_produto) AS produto,
           i.qtd_produto AS quantidade, ${VALOR_ITEM} AS total
      FROM notas n
      JOIN cadivend i ON i.cod_rede = $1 AND i.cod_filial = n.cod_filial AND i.num_nota = n.num_nota AND coalesce(i.flg_excluido, 'N') <> 'S'
      JOIN cadcvend cv ON cv.cod_rede = i.cod_rede AND cv.cod_filial = i.cod_filial AND cv.num_nota = i.num_nota
      LEFT JOIN cadprodu p ON p.cod_reduzido = i.cod_reduzido
     ORDER BY cv.dat_emissao DESC, i.num_nota DESC, i.num_sequencial DESC
     LIMIT 300`, [rede, clienteId, recibo]);

  const itens = [];
  let falta = valor;
  const pegar = (lista, aproximado) => {
    for (const r of lista) {
      if (falta <= 0.004) break;
      const total = Number(r.total);
      if (total <= 0) continue;
      const considerado = r2(Math.min(total, falta));
      falta = r2(falta - considerado);
      itens.push({ ...r, quantidade: Number(r.quantidade), total, considerado, aproximado });
    }
  };
  pegar(rastreados, false);
  if (falta > 0.004) {
    // Sem cadeia (ou cadeia curta): últimas compras no crediário até a data do saldo, fora as notas ainda em aberto
    const usadas = [...new Set(itens.map((i) => i.nota))];
    const { rows: ultimas } = await pool.query(`
      SELECT i.num_nota AS nota, cv.dat_emissao AS data, i.cod_reduzido AS "produtoId", trim(p.nom_produto) AS produto,
             i.qtd_produto AS quantidade, ${VALOR_ITEM} AS total
        FROM cadcvend cv
        JOIN cadivend i ON i.cod_rede = cv.cod_rede AND i.cod_filial = cv.cod_filial AND i.num_nota = cv.num_nota AND coalesce(i.flg_excluido, 'N') <> 'S'
        LEFT JOIN cadprodu p ON p.cod_reduzido = i.cod_reduzido
       WHERE cv.cod_rede = $1 AND cv.cod_cliente = $2 AND cv.dat_emissao <= $3 AND NOT cv.num_nota = ANY($4::int[])
         AND EXISTS (SELECT 1 FROM cadcredi c WHERE c.cod_rede = cv.cod_rede AND c.cod_filial = cv.cod_filial AND c.num_nota = cv.num_nota)
         AND NOT EXISTS (SELECT 1 FROM cadcredi c WHERE c.cod_rede = cv.cod_rede AND c.cod_filial = cv.cod_filial AND c.num_nota = cv.num_nota AND c.dat_receb IS NULL)
       ORDER BY cv.dat_emissao DESC, i.num_nota DESC, i.num_sequencial DESC
       LIMIT 300`, [rede, clienteId, saldo.data, usadas]);
    pegar(ultimas, true);
  }
  itens.reverse(); // na folha, em ordem de data
  return { valor, data: saldo.data, itens, semItens: r2(Math.max(falta, 0)) };
}

// Ficha de cadastro do cliente (botão "i" na busca do Crediário): identificação, contato e endereço.
// fica de fora o que é sensível ou interno (senha, cartões, conta bancária, salário, foto).
const texto = (v) => (typeof v === 'string' ? v.trim() || null : v);

export async function cadastroCliente(pool, { rede }, id) {
  const { rows: [c] } = await pool.query(`
    SELECT cod_cliente AS id, nom_cliente AS nome, num_cnpj AS cpf, num_ident AS rg, org_emissor AS "rgOrgao", est_emissor AS "rgUf",
           dat_nascto AS nascimento, sex_cliente AS sexo, nom_mae AS mae, nom_pai AS pai, nom_conjuge AS conjuge,
           nom_responlegal AS responsavel, nom_profissao AS profissao, nom_emptrab AS trabalho, num_fonetrab AS "foneTrabalho",
           num_celular AS celular, num_fone AS fone, nom_email AS email,
           end_cliente AS endereco, num_endereco AS numero, cmp_endereco AS complemento, bai_cliente AS bairro,
           cid_cliente AS cidade, est_cliente AS uf, cep_cliente AS cep
      FROM cadclien WHERE cod_rede = $1 AND cod_cliente = $2`, [rede, id]);
  if (!c) return null;
  for (const k of Object.keys(c)) c[k] = texto(c[k]);

  return c;
}

// Histórico de compras do cliente (aba Histórico do Crediário): todas as compras do período, à vista e no crediário,
// um item por linha, da mais recente para a mais antiga. Entra qualquer filial, porque as antigas (1 e 2) são a mesma
// farmácia com outro CNPJ. Devoluções (tip_venda 'D') vêm marcadas, para a tela descontar; vendas excluídas ficam fora.
// Conferido em 90 dias: a soma de VALOR_ITEM bate com o tot_nota em todas as notas de clientes.
// formas = códigos de cadvlrfp.cod_formapag (1 = à vista, 4 = crediário).
// farmacia = dados da filial em uso (cadfilia), para o cabeçalho do relatório impresso (ponte 2.8).
export async function comprasCliente(pool, { rede, filial }, id, de, ate) {
  const { rows: [cli] } = await pool.query(`
    SELECT cl.cod_cliente AS id, cl.nom_cliente AS nome, cl.num_cnpj AS cpf, ${telefone} AS telefone,
           cl.flg_bloqueado = 'S' AS bloqueado, coalesce(cl.flg_ativo, 'A') <> 'I' AS ativo
      FROM cadclien cl WHERE cl.cod_rede = $1 AND cl.cod_cliente = $2`, [rede, id]);
  if (!cli) return null;
  const { rows: itens } = await pool.query(`
    SELECT cv.cod_filial AS filial, cv.num_nota AS nota, cv.dat_emissao AS data, cv.hor_emissao::text AS hora,
           cv.tip_venda = 'D' AS devolucao, f.formas,
           i.cod_reduzido AS "produtoId", trim(p.nom_produto) AS produto, i.qtd_produto AS quantidade, ${VALOR_ITEM} AS total
      FROM cadcvend cv
      JOIN cadivend i ON i.cod_rede = cv.cod_rede AND i.cod_filial = cv.cod_filial AND i.num_nota = cv.num_nota
                     AND coalesce(i.flg_excluido, 'N') <> 'S'
      LEFT JOIN cadprodu p ON p.cod_rede = i.cod_rede AND p.cod_reduzido = i.cod_reduzido
      LEFT JOIN LATERAL (
        SELECT array_agg(DISTINCT v.cod_formapag::int) AS formas FROM cadvlrfp v
         WHERE v.cod_rede = cv.cod_rede AND v.cod_filial = cv.cod_filial AND v.num_nota = cv.num_nota
      ) f ON true
     WHERE cv.cod_rede = $1 AND cv.cod_cliente = $2 AND cv.dat_emissao BETWEEN $3 AND $4
       AND coalesce(cv.flg_excluido, 'N') <> 'S' AND cv.tip_venda IN ('V', 'D')
     ORDER BY cv.dat_emissao DESC, cv.hor_emissao DESC, cv.cod_filial DESC, cv.num_nota DESC, i.num_sequencial`, [rede, id, de, ate]);
  const { rows: [farmacia] } = await pool.query(`
    SELECT coalesce(nullif(trim(nom_fantasia), ''), trim(nom_filial)) AS nome, trim(raz_social) AS "razaoSocial", trim(num_cnpj) AS cnpj,
           trim(num_inscest) AS "inscEstadual", trim(end_filial) AS endereco, trim(num_endereco) AS numero, trim(cmp_endereco) AS complemento,
           trim(bai_filial) AS bairro, trim(cid_filial) AS cidade, trim(est_filial) AS uf, trim(cep_filial) AS cep,
           trim(num_fone) AS telefone, trim(nom_email) AS email
      FROM cadfilia WHERE cod_rede = $1 AND cod_filial = $2`, [rede, filial]);
  return { farmacia: farmacia || null, cliente: cli, itens: itens.map((i) => ({ ...i, quantidade: Number(i.quantidade), total: Number(i.total) })) };
}

export async function recebimentos(pool, { rede, filial }, de, ate) {
  const { rows } = await pool.query(`
    ${POR_RECIBO(BAIXAS('c.cod_rede = $1 AND c.cod_filial = $2 AND c.dat_receb BETWEEN $3 AND $4',
      's.cod_rede = $1 AND s.cod_filial = $2 AND s.dat_receb BETWEEN $3 AND $4'))}
    ORDER BY min(m.data), min(m.hora)`, [rede, filial, de, ate]);

  const numeros = [...new Set(rows.map((r) => r.caixa).filter((n) => n != null))];
  const { rows: caixas } = numeros.length ? await pool.query(`
    SELECT num_caixa AS caixa, dat_abertura AS "abertoEm", hor_abertura::text AS "abertoAs",
           dat_fechamento AS "fechadoEm", hor_fechamento::text AS "fechadoAs"
      FROM cadabcai WHERE cod_rede = $1 AND cod_filial = $2 AND num_caixa = ANY($3) ORDER BY num_caixa`, [rede, filial, numeros]) : { rows: [] };
  return { recebimentos: rows, caixas };
}

export async function atrasados(pool, { rede, filial, carencia = 10 }, diasMin = 1) {
  const { rows } = await pool.query(`
    SELECT a.cod_cliente AS id, cl.nom_cliente AS nome, ${telefone} AS telefone, cl.flg_bloqueado = 'S' AS bloqueado,
           count(*) AS parcelas, count(*) FILTER (WHERE a.saldo) AS saldos, sum(a.valor) AS vencido, sum(${comJurosSql('$4')}) AS "comJuros", min(a.vencimento) AS "maisAntigo",
           (current_date - min(a.vencimento)) AS dias, cl.dat_ultreceb AS "ultimoPagamento"
      FROM ${ABERTOS} a
      LEFT JOIN cadclien cl ON cl.cod_rede = a.cod_rede AND cl.cod_cliente = a.cod_cliente
     WHERE a.cod_rede = $1 AND a.cod_filial = $2 AND a.vencimento <= current_date - $3::int
     GROUP BY a.cod_cliente, cl.nom_cliente, cl.num_celular, cl.num_fone, cl.flg_bloqueado, cl.dat_ultreceb
     ORDER BY min(a.vencimento)`, [rede, filial, diasMin, carencia]);
  return rows;
}

// ---------- Produtos ----------
//  - cadprodu: cadastro (cod_reduzido = código interno). flg_ativo 'A'/'I'. cod_dcb, cod_concentracao,
//      tip_apresenta (forma) e unidade_apresentacao (quantidade, ex.: 30).
//  - cadcddcb / produto_concentracao / cadlabor: nomes do DCB, da concentração e do laboratório.
//  - cadestoq: estoque, mínimo, demanda e curva da filial; vlr_custoaq = custo real de aquisição (com os descontos da
//      compra). O vlr_custo do cadprodu é o custo de cadastro (preço de fábrica), bem maior nos genéricos.
//  - cadcdbar: códigos de barras.
//  - cadicomp + cadforne: compras (notas de entrada). cadivend: itens vendidos (flg_excluido 'S' = venda excluída);
//      o cliente vem de cadcvend.cod_cliente (vazio = venda sem cliente identificado).

// Nomes deduzidos dos produtos de cada código no banco
export const FORMAS = { 0: 'Outros', 1: 'Comprimido/cápsula', 2: 'Injetável', 3: 'Gotas', 4: 'Líquido', 5: 'Gel/pomada/creme' };

const nomeProdSql = `upper(translate(p.nom_produto, '${SEM_ACENTO_DE}', '${SEM_ACENTO_PARA}'))`;
// Preço: vlr_venda é o preço cheio (normalmente = PMC) e prc_desconto o desconto padrão do produto
// (as tabelas de desconto caddescp/caddesca estão vazias). Preço final = venda com o desconto; a margem é sobre ele.
const custoSql = `coalesce(nullif(e.vlr_custoaq, 0), p.vlr_custo)`;
const pmcSql = `greatest(coalesce(p.vlr_pmc, 0), p.vlr_venda)`;
const precoSql = `round(p.vlr_venda * (1 - coalesce(p.prc_desconto, 0) / 100), 2)`;
const descontoSql = `CASE WHEN ${pmcSql} > 0 THEN round((${pmcSql} - ${precoSql}) / ${pmcSql} * 100, 1) END`;
const margemSql = `CASE WHEN ${precoSql} > 0 THEN round((${precoSql} - ${custoSql}) / ${precoSql} * 100, 1) END`;
const camposLista = `p.cod_reduzido AS id, p.nom_produto AS nome, p.flg_ativo = 'A' AS ativo, l.nom_laborat AS laboratorio,
  coalesce(e.qtd_estoque, 0) AS estoque, ${pmcSql} AS pmc, ${precoSql} AS venda, ${descontoSql} AS desconto, ${custoSql} AS custo, ${margemSql} AS margem, e.tip_curva AS curva,
  c.nom_concentracao AS concentracao, p.tip_apresenta AS forma, p.unidade_apresentacao AS quantidade`;
const juncoes = `
  LEFT JOIN cadlabor l ON l.cod_rede = p.cod_rede AND l.cod_laborat = p.cod_laborat
  LEFT JOIN cadestoq e ON e.cod_rede = p.cod_rede AND e.cod_filial = $2 AND e.cod_reduzido = p.cod_reduzido
  LEFT JOIN produto_concentracao c ON c.cod_rede = p.cod_rede AND c.cod_concentracao = p.cod_concentracao`;

export async function buscarProdutos(pool, { rede, filial }, busca, inativos = false) {
  const texto = semAcento(busca).trim().toUpperCase();
  if (texto.length < 2) return [];
  const digitos = /^\d+$/.test(texto) ? texto : '';
  const nome = '%' + texto.split(/\s+/).join('%') + '%';
  const { rows } = await pool.query(`
    SELECT ${camposLista}
      FROM cadprodu p ${juncoes}
     WHERE p.cod_rede = $1 AND ($5 OR p.flg_ativo = 'A')
       AND (${nomeProdSql} LIKE $3
            OR p.cod_produto = $4 OR p.cod_reduzido = $6
            OR EXISTS (SELECT 1 FROM cadcdbar b WHERE b.cod_rede = p.cod_rede AND b.cod_reduzido = p.cod_reduzido
                         AND (b.cod_barra = $7 OR b.gtin = $4)))
     ORDER BY (p.flg_ativo = 'A') DESC, (coalesce(e.qtd_estoque, 0) > 0) DESC, p.nom_produto
     LIMIT 40`, [rede, filial, nome, digitos || '-', inativos, digitos && digitos.length <= 9 ? Number(digitos) : -1,
    digitos && digitos.length <= 14 ? digitos : null]);
  return rows;
}

export async function produto(pool, { rede, filial }, id) {
  const { rows: [prod] } = await pool.query(`
    SELECT ${camposLista}, p.cod_produto AS codigo, p.cod_dcb AS dcb, d.nom_dcb AS "nomeDcb", p.vlr_custo AS "custoCadastro", p.prc_descmax AS "descontoMaximo",
           p.dat_alterpreco AS "alteracaoPreco", nullif(trim(p.nom_descapresentacao), '') AS "descApresentacao",
           e.est_minimo AS minimo, e.qtd_demanda AS demanda, e.dat_ultent AS "ultimaEntrada", e.qtd_ultent AS "qtdUltimaEntrada",
           e.dat_ultsai AS "ultimaSaida", nullif(trim(p.nom_local), '') AS local,
           (SELECT string_agg(coalesce(nullif(b.gtin, ''), b.cod_barra::text), ', ') FROM cadcdbar b WHERE b.cod_rede = p.cod_rede AND b.cod_reduzido = p.cod_reduzido) AS ean
      FROM cadprodu p ${juncoes}
      LEFT JOIN cadcddcb d ON d.cod_rede = p.cod_rede AND d.cod_dcb = p.cod_dcb
     WHERE p.cod_rede = $1 AND p.cod_reduzido = $3`, [rede, filial, id]);
  if (!prod) return null;
  const { rows: similares } = prod.dcb ? await pool.query(`
    SELECT ${camposLista}
      FROM cadprodu p ${juncoes}
     WHERE p.cod_rede = $1 AND p.cod_dcb = $3 AND (p.flg_ativo = 'A' OR p.cod_reduzido = $4)
     ORDER BY c.nom_concentracao NULLS LAST, p.unidade_apresentacao NULLS LAST, p.vlr_venda`, [rede, filial, prod.dcb, id]) : { rows: [] };
  return { produto: prod, similares, formas: FORMAS };
}

// Compras e vendas do produto nos últimos `dias` (padrão 90): totais do período e as listas (até 200 linhas cada)
export async function produtoInfo(pool, { rede, filial }, id, dias = 90) {
  const desde = `current_date - $4::int`;
  const { rows: compras } = await pool.query(`
    SELECT i.dat_entrada AS data, f.nom_fornec AS fornecedor, coalesce(i.num_nf, i.num_nota) AS nf,
           i.qtd_produto AS quantidade, i.qtd_fator AS fator, i.vlr_unitario AS unitario, i.prc_descto AS desconto, i.vlr_custo AS custo, i.vlr_total AS total
      FROM cadicomp i
      LEFT JOIN cadforne f ON f.cod_rede = i.cod_rede AND f.cod_fornec = i.cod_fornec
     WHERE i.cod_rede = $1 AND i.cod_filial = $2 AND i.cod_reduzido = $3 AND i.dat_entrada >= ${desde}
     ORDER BY i.dat_entrada DESC, i.hor_entrada DESC NULLS LAST LIMIT 200`, [rede, filial, id, dias]);
  const { rows: vendas } = await pool.query(`
    SELECT v.dat_emissao AS data, v.hor_emissao::text AS hora, v.qtd_produto AS quantidade, v.vlr_unitario AS unitario,
           v.prc_descto AS desconto, v.vlr_total AS total, cv.cod_cliente AS "clienteId", cl.nom_cliente AS cliente
      FROM cadivend v
      LEFT JOIN cadcvend cv ON cv.cod_rede = v.cod_rede AND cv.cod_filial = v.cod_filial AND cv.num_nota = v.num_nota
      LEFT JOIN cadclien cl ON cl.cod_rede = cv.cod_rede AND cl.cod_cliente = cv.cod_cliente
     WHERE v.cod_rede = $1 AND v.cod_filial = $2 AND v.cod_reduzido = $3 AND coalesce(v.flg_excluido, 'N') <> 'S'
       AND v.dat_emissao >= ${desde}
     ORDER BY v.dat_emissao DESC, v.hor_emissao DESC LIMIT 200`, [rede, filial, id, dias]);
  // Totais calculados no banco (valem mesmo se a lista passar de 200 linhas)
  const { rows: [totais] } = await pool.query(`
    SELECT (SELECT coalesce(sum(qtd_produto), 0) FROM cadicomp WHERE cod_rede = $1 AND cod_filial = $2 AND cod_reduzido = $3 AND dat_entrada >= ${desde}) AS "qtdComprada",
           (SELECT coalesce(sum(vlr_total), 0) FROM cadicomp WHERE cod_rede = $1 AND cod_filial = $2 AND cod_reduzido = $3 AND dat_entrada >= ${desde}) AS "valorComprado",
           (SELECT count(*) FROM cadicomp WHERE cod_rede = $1 AND cod_filial = $2 AND cod_reduzido = $3 AND dat_entrada >= ${desde}) AS compras,
           (SELECT coalesce(sum(qtd_produto), 0) FROM cadivend WHERE cod_rede = $1 AND cod_filial = $2 AND cod_reduzido = $3 AND coalesce(flg_excluido, 'N') <> 'S' AND dat_emissao >= ${desde}) AS "qtdVendida",
           (SELECT coalesce(sum(vlr_total), 0) FROM cadivend WHERE cod_rede = $1 AND cod_filial = $2 AND cod_reduzido = $3 AND coalesce(flg_excluido, 'N') <> 'S' AND dat_emissao >= ${desde}) AS "valorVendido",
           (SELECT count(*) FROM cadivend WHERE cod_rede = $1 AND cod_filial = $2 AND cod_reduzido = $3 AND coalesce(flg_excluido, 'N') <> 'S' AND dat_emissao >= ${desde}) AS vendas`,
  [rede, filial, id, dias]);
  return { dias, totais, compras, vendas };
}

// ---------- orçamento ----------
// Busca para a tela de orçamento: só o que o balcão precisa (preço cheio, preço com o desconto padrão, desconto máximo
// do cadastro e estoque). Não devolve custo nem margem, porque o orçamento é liberado também para atendentes.
export async function buscarProdutosOrcamento(pool, opcoes, busca) {
  const lista = await buscarProdutos(pool, opcoes, busca, false);
  if (!lista.length) return [];
  const { rows } = await pool.query(
    'SELECT cod_reduzido AS id, prc_descmax AS "descontoMaximo" FROM cadprodu WHERE cod_rede = $1 AND cod_reduzido = ANY($2::int[])',
    [opcoes.rede, lista.map((p) => p.id)]);
  const maximo = new Map(rows.map((r) => [r.id, r.descontoMaximo]));
  return lista.map((p) => ({
    id: p.id, nome: p.nome, laboratorio: p.laboratorio, concentracao: p.concentracao, quantidade: p.quantidade,
    estoque: p.estoque, pmc: p.pmc, venda: p.venda, desconto: p.desconto, descontoMaximo: maximo.get(p.id) ?? null,
  }));
}

// ---------- DRE ----------
// Números do mês para o DRE (competência) e o fluxo de caixa, de `de` a `ate` (meses 'AAAA-MM', inclusive).
//  - Vendas: cadcvend, tip_venda 'V' = venda, 'D' = devolução de cliente (está em caddevol), 'O' = saída para fornecedor
//    ou filial (não é receita). tot_bruto sai pelo PMC; tot_nota é o valor vendido.
//  - CMV: itens das vendas × custo médio do mês (sumarizacao_mensal_custo_medio, só existe de jun/2026 em diante); sem ele,
//    o custo da última compra antes da venda (cadicomp, sem bonificações; dá quase o mesmo que o custo médio) e, por
//    último, o custo de aquisição atual (cadestoq.vlr_custoaq). Nunca cadprodu.vlr_custo (custo de cadastro).
//    O custo das devoluções volta para o estoque (sai do CMV).
//  - Despesas: cadconpg flg_tipo 'D' (tipo em cadtdesp); flg_tipo 'F' = fornecedores de mercadoria (só no caixa).
//  - Entradas de caixa: financeiro_movimentacao baixada (status 1) em categorias de receita (tipo_categoria 0),
//    sem transferências e ajustes de saldo (tipo_operacional 2). A categoria 61 (à vista) bate no centavo com as vendas
//    pagas na hora menos as devoluções em dinheiro; a 66 é o crediário recebido (com juros).
//  - Crediário: vendido no mês = forma de pagamento 4 (cadvlrfp) menos as devoluções; a posição (a vencer e em atraso)
//    é a de HOJE, com as mesmas parcelas e saldos da aba Em atraso.
const custoItemSql = 'coalesce(nullif(s.vlr_custo_medio, 0), h.custo, nullif(e.vlr_custoaq, 0), 0)';
const proximoMes = (m) => { const [a, b] = m.split('-').map(Number); return b === 12 ? `${a + 1}-01` : `${a}-${String(b + 1).padStart(2, '0')}`; };

export async function dre(pool, { rede, filial, carencia = 10 }, de, ate) {
  const p = [rede, filial, `${de}-01`, `${proximoMes(ate)}-01`];
  const mesSql = (col) => `to_char(${col}, 'YYYY-MM')`;
  const [vendas, cmv, despesas, entradas, fornecedores, vendidoCrediario, faixas, atraso] = await Promise.all([
    pool.query(`
      SELECT ${mesSql('dat_emissao')} AS mes, count(*) FILTER (WHERE tip_venda = 'V') AS notas,
             coalesce(sum(tot_bruto) FILTER (WHERE tip_venda = 'V'), 0) AS bruto,
             coalesce(sum(tot_nota) FILTER (WHERE tip_venda = 'V'), 0) AS liquido,
             coalesce(sum(tot_nota) FILTER (WHERE tip_venda = 'D'), 0) AS devolucoes
        FROM cadcvend
       WHERE cod_rede = $1 AND cod_filial = $2 AND dat_emissao >= $3 AND dat_emissao < $4
         AND flg_excluido IS NULL AND tip_venda IN ('V', 'D')
       GROUP BY 1 ORDER BY 1`, p),
    pool.query(`
      SELECT ${mesSql('i.dat_emissao')} AS mes,
             round(sum(CASE WHEN v.tip_venda = 'D' THEN -1 ELSE 1 END * i.qtd_produto * ${custoItemSql}), 2) AS valor,
             count(*) FILTER (WHERE v.tip_venda = 'V') AS itens,
             count(*) FILTER (WHERE v.tip_venda = 'V' AND nullif(s.vlr_custo_medio, 0) IS NULL AND h.custo IS NOT NULL) AS "ultimaCompra",
             count(*) FILTER (WHERE v.tip_venda = 'V' AND nullif(s.vlr_custo_medio, 0) IS NULL AND h.custo IS NULL AND nullif(e.vlr_custoaq, 0) IS NOT NULL) AS "custoAtual",
             count(*) FILTER (WHERE v.tip_venda = 'V' AND ${custoItemSql} = 0) AS "semCusto"
        FROM cadivend i
        JOIN cadcvend v ON v.cod_rede = i.cod_rede AND v.cod_filial = i.cod_filial AND v.num_nota = i.num_nota
        LEFT JOIN sumarizacao_mensal_custo_medio s ON s.cod_rede = i.cod_rede AND s.cod_filial = i.cod_filial AND s.cod_reduzido = i.cod_reduzido
             AND s.ano = extract(year FROM i.dat_emissao) AND s.mes = extract(month FROM i.dat_emissao)
        LEFT JOIN cadestoq e ON e.cod_rede = i.cod_rede AND e.cod_filial = i.cod_filial AND e.cod_reduzido = i.cod_reduzido
        LEFT JOIN LATERAL (
          SELECT ic.vlr_custo / greatest(ic.qtd_fator, 1) AS custo
            FROM cadicomp ic
           WHERE ic.cod_rede = i.cod_rede AND ic.cod_filial = i.cod_filial AND ic.cod_reduzido = i.cod_reduzido
             AND (ic.dat_entrada + coalesce(ic.hor_entrada, '00:00:00'::time)) <= (i.dat_emissao + coalesce(i.hor_emissao, '23:59:59'::time))
             AND ic.vlr_custo > 0 AND coalesce(ic.cod_natureza, '') NOT IN ('1949', '2949', '1910', '2910')
           ORDER BY (ic.dat_entrada + coalesce(ic.hor_entrada, '00:00:00'::time)) DESC LIMIT 1) h ON true
       WHERE i.cod_rede = $1 AND i.cod_filial = $2 AND i.dat_emissao >= $3 AND i.dat_emissao < $4
         AND i.flg_excluido IS NULL AND v.flg_excluido IS NULL AND v.tip_venda IN ('V', 'D')
       GROUP BY 1 ORDER BY 1`, p),
    pool.query(`
      SELECT concat_ws('-', d.cod_fornec, d.num_seqnota, d.num_documento, d.dat_vencto) AS id,
             d.cod_despesa AS tipo, t.nom_despesa AS "tipoNome", d.cod_fornec AS "fornecedorId", f.nom_fornec AS fornecedor,
             nullif(trim(d.nom_observ), '') AS obs, d.num_documento AS documento,
             d.vlr_pagar AS valor, d.vlr_pago AS pago, d.dat_vencto AS vencimento, d.dat_pagto AS pagamento
        FROM cadconpg d
        LEFT JOIN cadtdesp t ON t.cod_rede = d.cod_rede AND t.cod_despesa = d.cod_despesa
        LEFT JOIN cadforne f ON f.cod_rede = d.cod_rede AND f.cod_fornec = d.cod_fornec
       WHERE d.cod_rede = $1 AND d.cod_filial = $2 AND d.flg_tipo = 'D'
         AND ((d.dat_vencto >= $3 AND d.dat_vencto < $4) OR (d.dat_pagto >= $3 AND d.dat_pagto < $4))
       ORDER BY d.dat_vencto, f.nom_fornec`, p),
    pool.query(`
      SELECT ${mesSql('m.data_movimento')} AS mes, c.id, c.descricao AS nome, c.tipo_operacional = 0 AS operacional, round(sum(m.valor_lancamento), 2) AS valor
        FROM financeiro_movimentacao m
        JOIN financeiro_categoria c ON c.id = m.financeiro_categoria_id
       WHERE m.cod_rede = $1 AND m.cod_filial = $2 AND m.data_movimento >= $3 AND m.data_movimento < $4
         AND m.situacao = 0 AND m.status = 1 AND c.tipo_categoria = 0 AND c.tipo_operacional <> 2
       GROUP BY 1, 2, 3, 4 ORDER BY 1, 5 DESC`, p),
    pool.query(`
      SELECT ${mesSql('dat_pagto')} AS mes, coalesce(sum(vlr_pago), 0) AS valor, count(*) AS titulos
        FROM cadconpg
       WHERE cod_rede = $1 AND cod_filial = $2 AND flg_tipo = 'F' AND dat_pagto >= $3 AND dat_pagto < $4
       GROUP BY 1 ORDER BY 1`, p),
    pool.query(`
      SELECT ${mesSql('v.dat_emissao')} AS mes, sum(CASE WHEN v.tip_venda = 'D' THEN -1 ELSE 1 END * f.vlr_formapag) AS vendido
        FROM cadcvend v
        JOIN cadvlrfp f ON f.cod_rede = v.cod_rede AND f.cod_filial = v.cod_filial AND f.num_nota = v.num_nota
       WHERE v.cod_rede = $1 AND v.cod_filial = $2 AND v.dat_emissao >= $3 AND v.dat_emissao < $4
         AND v.flg_excluido IS NULL AND v.tip_venda IN ('V', 'D') AND f.cod_formapag = 4
       GROUP BY 1 ORDER BY 1`, p),
    pool.query(`
      SELECT CASE WHEN a.vencimento >= current_date THEN 'aVencer' WHEN current_date - a.vencimento <= 30 THEN 'ate30'
                  WHEN current_date - a.vencimento <= 90 THEN 'ate90' WHEN current_date - a.vencimento <= 365 THEN 'ate365'
                  ELSE 'mais365' END AS faixa, count(*) AS parcelas, sum(a.valor) AS valor
        FROM ${ABERTOS} a WHERE a.cod_rede = $1 AND a.cod_filial = $2 GROUP BY 1`, [rede, filial]),
    pool.query(`
      SELECT count(DISTINCT a.cod_cliente) AS clientes, coalesce(sum(a.valor), 0) AS valor, coalesce(sum(${comJurosSql('$3')}), 0) AS "comJuros"
        FROM ${ABERTOS} a
        LEFT JOIN cadclien cl ON cl.cod_rede = a.cod_rede AND cl.cod_cliente = a.cod_cliente
       WHERE a.cod_rede = $1 AND a.cod_filial = $2 AND a.vencimento < current_date`, [rede, filial, carencia]),
  ]);
  return { de, ate, vendas: vendas.rows, cmv: cmv.rows, despesas: despesas.rows, entradas: entradas.rows, fornecedores: fornecedores.rows,
    crediario: { meses: vendidoCrediario.rows, faixas: faixas.rows, atraso: atraso.rows[0] } };
}

// ---------- Pedido de compras (compras/pedido.html) ----------
// Uma linha por produto ativo que tem estoque ou vendeu no último ano (ou no período escolhido), com o que as
// abas do pedido precisam: saldo, mínimo e demanda do Trier, curva, vendas em 7/30/90/180 dias e no período,
// custo e o fator (Fat) da última compra de cada fornecedor. As contas (sugestão, cobertura…) são feitas no navegador.
// Vendas = só notas de venda (tip_venda 'V'), como a "Seleção III: Vendas" do relatório Sugestão de Compras.
// horaDe/horaAte (HH:MM): o período começa em de+horaDe e vai até ate+horaAte (o minuto inteiro).
// Sem horário: o dia todo (00:00 a 23:59), como antes.
export async function comprasProdutos(pool, { rede, filial }, de, ate, horaDe = '00:00', horaAte = '23:59') {
  const p = [rede, filial, de, ate, horaDe, horaAte];
  const [produtos, labs, grupos, deptos, categs, fornecs] = await Promise.all([
    pool.query(`
      WITH v AS (
        SELECT i.cod_reduzido,
               sum(i.qtd_produto) FILTER (WHERE i.dat_emissao >= $3::date AND i.dat_emissao < $4::date + 1
                 AND i.dat_emissao + coalesce(i.hor_emissao, '00:00'::time) >= $3::date + $5::time
                 AND i.dat_emissao + coalesce(i.hor_emissao, '00:00'::time) < $4::date + $6::time + interval '1 minute') AS periodo,
               sum(i.qtd_produto) FILTER (WHERE i.dat_emissao >= current_date - 6) AS v7,
               sum(i.qtd_produto) FILTER (WHERE i.dat_emissao >= current_date - 29) AS v30,
               sum(i.qtd_produto) FILTER (WHERE i.dat_emissao >= current_date - 89) AS v90,
               sum(i.qtd_produto) FILTER (WHERE i.dat_emissao >= current_date - 179) AS v180,
               sum(i.qtd_produto) AS v365,
               max(i.dat_emissao) AS ult
          FROM cadivend i
          JOIN cadcvend c ON c.cod_rede = i.cod_rede AND c.cod_filial = i.cod_filial AND c.num_nota = i.num_nota
         WHERE i.cod_rede = $1 AND i.cod_filial = $2 AND i.flg_excluido IS NULL AND c.flg_excluido IS NULL AND c.tip_venda = 'V'
           AND i.dat_emissao >= least($3::date, current_date - 364)
         GROUP BY 1),
      f AS (
        SELECT DISTINCT ON (cod_reduzido, cod_fornec) cod_reduzido, cod_fornec, qtd_fator, dat_entrada
          FROM cadicomp
         WHERE cod_rede = $1 AND cod_filial = $2 AND dat_entrada >= current_date - 1095
         ORDER BY cod_reduzido, cod_fornec, dat_entrada DESC, num_seqnota DESC),
      fa AS (
        SELECT cod_reduzido, json_agg(json_build_array(cod_fornec, coalesce(qtd_fator, 1), dat_entrada) ORDER BY dat_entrada DESC) AS forn
          FROM f GROUP BY 1)
      SELECT p.cod_reduzido AS id, p.nom_produto AS nome,
             (SELECT coalesce(nullif(b.gtin, ''), b.cod_barra::text) FROM cadcdbar b
               WHERE b.cod_rede = p.cod_rede AND b.cod_reduzido = p.cod_reduzido
               ORDER BY b.flg_principal IS TRUE DESC, coalesce(b.qtd_fator, 1), b.dat_cadastro DESC NULLS LAST LIMIT 1) AS ean,
             p.cod_laborat AS lab, p.cod_grupo AS grupo, p.cod_depto AS depto, p.cod_categoria AS cat,
             coalesce(nullif(e.tip_curva, ''), '') AS curva, coalesce(e.qtd_estoque, 0) AS saldo,
             coalesce(e.est_minimo, 0) AS minimo, coalesce(e.qtd_demanda, 0) AS demanda,
             ${custoSql} AS custo,
             coalesce(v.periodo, 0) AS periodo, coalesce(v.v7, 0) AS v7, coalesce(v.v30, 0) AS v30,
             coalesce(v.v90, 0) AS v90, coalesce(v.v180, 0) AS v180, coalesce(v.v365, 0) AS v365,
             coalesce(v.ult, e.dat_ultsai) AS "ultVenda", e.dat_ultent AS "ultEntrada", e.cod_ultfornec AS "ultFornec",
             fa.forn
        FROM cadprodu p
        JOIN cadestoq e ON e.cod_rede = p.cod_rede AND e.cod_filial = $2 AND e.cod_reduzido = p.cod_reduzido
        LEFT JOIN v ON v.cod_reduzido = p.cod_reduzido
        LEFT JOIN fa ON fa.cod_reduzido = p.cod_reduzido
       WHERE p.cod_rede = $1 AND p.flg_ativo = 'A' AND p.flg_excluido IS NULL AND coalesce(p.flg_suspcompras, 'N') <> 'S'
         AND (coalesce(e.qtd_estoque, 0) <> 0 OR v.cod_reduzido IS NOT NULL)
       ORDER BY p.nom_produto`, p),
    pool.query('SELECT cod_laborat AS id, nom_laborat AS nome FROM cadlabor WHERE cod_rede = $1', [rede]),
    pool.query('SELECT cod_grupo AS id, nom_grupo AS nome FROM cadgrpro WHERE cod_rede = $1', [rede]),
    pool.query('SELECT cod_depto AS id, nom_depto AS nome FROM caddepto WHERE cod_rede = $1', [rede]),
    pool.query('SELECT cod_categoria AS id, nom_categoria AS nome FROM cadcateg WHERE cod_rede = $1', [rede]),
    pool.query(`SELECT cod_fornec AS id, nom_fornec AS nome FROM cadforne
                 WHERE cod_rede = $1 AND cod_fornec IN (SELECT DISTINCT cod_fornec FROM cadicomp
                   WHERE cod_rede = $1 AND cod_filial = $2 AND dat_entrada >= current_date - 1095)`, [rede, filial]),
  ]);
  const mapa = (r) => Object.fromEntries(r.rows.map((x) => [x.id, String(x.nome || '').trim()]));
  return {
    de, ate, produtos: produtos.rows,
    laboratorios: mapa(labs), grupos: mapa(grupos), departamentos: mapa(deptos), categorias: mapa(categs), fornecedores: mapa(fornecs),
  };
}

// ---------- Histórico de vendas (o mesmo que o relatório "Totais por Produto" do Trier, mês a mês) ----------
// Uma linha por mês e produto: [mes, id, quantidade, custo unitário, valor bruto, valor líquido].
// Valor líquido do item = vlr_total + rateio de acréscimo - rateio de desconto (a soma bate com o tot_nota das notas).
// Custo: custo médio do mês no Trier; sem ele, a última compra até o fim do mês; sem ela, o custo atual.
export async function historicoVendas(pool, { rede, filial }, de, ate) {
  const p = [rede, filial, `${de}-01`, `${proximoMes(ate)}-01`];
  const [linhas, labs, grupos] = await Promise.all([
    pool.query(`
      WITH v AS (
        SELECT date_trunc('month', i.dat_emissao)::date AS mes, i.cod_reduzido AS id,
               sum(i.qtd_produto) AS q, sum(i.vlr_totbruto) AS vb,
               sum(i.vlr_total + coalesce(i.vlr_ratacrearred, 0) - coalesce(i.vlr_ratdescarred, 0)) AS vl
          FROM cadivend i
          JOIN cadcvend c ON c.cod_rede = i.cod_rede AND c.cod_filial = i.cod_filial AND c.num_nota = i.num_nota
         WHERE i.cod_rede = $1 AND i.cod_filial = $2 AND i.flg_excluido IS NULL AND c.flg_excluido IS NULL AND c.tip_venda = 'V'
           AND i.dat_emissao >= $3::date AND i.dat_emissao < $4::date
         GROUP BY 1, 2)
      SELECT to_char(v.mes, 'YYYY-MM') AS mes, v.id, round(v.q, 3) AS q,
             round(coalesce(nullif(s.vlr_custo_medio, 0), h.custo, nullif(e.vlr_custoaq, 0), p.vlr_custo, 0), 4) AS cu,
             round(v.vb, 2) AS vb, round(v.vl, 2) AS vl
        FROM v
        LEFT JOIN cadprodu p ON p.cod_rede = $1 AND p.cod_reduzido = v.id
        LEFT JOIN sumarizacao_mensal_custo_medio s ON s.cod_rede = $1 AND s.cod_filial = $2 AND s.cod_reduzido = v.id
             AND s.ano = extract(year FROM v.mes) AND s.mes = extract(month FROM v.mes)
        LEFT JOIN cadestoq e ON e.cod_rede = $1 AND e.cod_filial = $2 AND e.cod_reduzido = v.id
        LEFT JOIN LATERAL (
          SELECT ic.vlr_custo / greatest(ic.qtd_fator, 1) AS custo
            FROM cadicomp ic
           WHERE ic.cod_rede = $1 AND ic.cod_filial = $2 AND ic.cod_reduzido = v.id
             AND ic.dat_entrada < v.mes + interval '1 month'
             AND ic.vlr_custo > 0 AND coalesce(ic.cod_natureza, '') NOT IN ('1949', '2949', '1910', '2910')
           ORDER BY ic.dat_entrada DESC, ic.num_seqnota DESC LIMIT 1) h ON nullif(s.vlr_custo_medio, 0) IS NULL
       ORDER BY 1, 2`, p),
    pool.query('SELECT cod_laborat AS id, nom_laborat AS nome FROM cadlabor WHERE cod_rede = $1', [rede]),
    pool.query('SELECT cod_grupo AS id, nom_grupo AS nome FROM cadgrpro WHERE cod_rede = $1', [rede]),
  ]);
  const ids = [...new Set(linhas.rows.map((l) => l.id))];
  const { rows: prods } = ids.length ? await pool.query(
    'SELECT cod_reduzido AS id, trim(nom_produto) AS nome, cod_laborat AS lab, cod_grupo AS grupo FROM cadprodu WHERE cod_rede = $1 AND cod_reduzido = ANY($2::int[])',
    [rede, ids]) : { rows: [] };
  const mapa = (r) => Object.fromEntries(r.rows.map((x) => [x.id, String(x.nome || '').trim()]));
  return {
    de, ate,
    produtos: Object.fromEntries(prods.map((x) => [x.id, [x.nome, x.lab, x.grupo]])),
    laboratorios: mapa(labs), grupos: mapa(grupos),
    linhas: linhas.rows.map((l) => [l.mes, l.id, Number(l.q), Number(l.cu), Number(l.vb), Number(l.vl)]),
  };
}

// ---------- Controlados (conferência de produtos controlados, como o relatório Rel_0187 do Trier) ----------
// O Trier grava cada movimento de estoque em operacao_saida / operacao_entrada (um "livro" por produto e lote) com
// qtd_estoque_efetivado = estoque do produto logo depois do movimento. Daí saem o saldo anterior, o saldo final e a
// coluna Estoque. Estornos: a linha estornada recebe cod_operacao_estorno e o estorno vem com flg_estorno = true;
// os dois ficam de fora da lista (mas contam no saldo, que é o efetivado).
// Classe como a view envio_movimento_saida_vw do Trier: 1 antimicrobiano (ou lista T), 3 GLP-1 (ou lista G),
// 2 controle especial (ou qualquer outra lista da Portaria 344).
const classeDe = (a) => `CASE WHEN ${a}.tip_classeterapeutica = 1 OR upper(trim(${a}.tip_lista)) = 'T' THEN 1
  WHEN ${a}.tip_classeterapeutica = 3 OR upper(trim(${a}.tip_lista)) = 'G' THEN 3
  WHEN ${a}.tip_classeterapeutica = 2 OR nullif(trim(${a}.tip_lista), '') IS NOT NULL THEN 2 END`;
const classeSql = classeDe('p');
// Lista que vale na conferência (ponte 3.1): o adendo do cadastro tem prioridade sobre a lista. O Trier grava o adendo
// só com a letra: 'C' = receita de C1 (ex.: paracetamol + codeína é A2 com adendo, então entra como C1).
const listaSql = `CASE upper(trim(p.tip_listaad)) WHEN 'C' THEN 'C1' ELSE coalesce(nullif(upper(trim(p.tip_listaad)), ''), upper(trim(p.tip_lista))) END`;
const SAIDAS_PERDA = [3, 9, 13, 14, 21, 22]; // vencido, quebra, roubo, recolhimentos
const SAIDAS_TRANSF = [6, 15, 35, 37];       // transferências

// $1 rede, $2 filial, $3 classe (0 = todas), $4 listas separadas por vírgula ('' = todas), $5 situação ('todos' | 'ativos' | 'inativos')
const produtosControladosSql = `
  SELECT p.cod_reduzido AS id, trim(p.nom_produto) AS nome, p.flg_ativo = 'A' AS ativo, ${listaSql} AS lista,
         ${classeSql} AS classe, trim(d.nom_dcb) AS dcb, trim(p.cod_dcb) AS "codDcb", trim(l.nom_laborat) AS lab,
         coalesce(e.qtd_estoque, 0) AS "saldoAtual"
    FROM cadprodu p
    LEFT JOIN cadcddcb d ON d.cod_rede = p.cod_rede AND d.cod_dcb = p.cod_dcb
    LEFT JOIN cadlabor l ON l.cod_rede = p.cod_rede AND l.cod_laborat = p.cod_laborat
    LEFT JOIN cadestoq e ON e.cod_rede = p.cod_rede AND e.cod_filial = $2 AND e.cod_reduzido = p.cod_reduzido
   WHERE p.cod_rede = $1 AND p.flg_excluido IS NULL AND coalesce(p.flg_naoincid, 'N') <> 'S'
     AND ${classeSql} IS NOT NULL
     AND ($3::int = 0 OR ${classeSql} = $3::int)
     AND ($4::text = '' OR ${listaSql} = ANY(string_to_array($4::text, ',')))
     AND ($5::text = 'todos' OR ($5::text = 'ativos') = (p.flg_ativo = 'A'))`;

export async function controlados(pool, { rede, filial }, { de, ate, classe = 0, lista = '', situacao = 'todos' }) {
  const fim = new Date(Date.parse(ate) + 864e5).toISOString().slice(0, 10); // até o fim do dia "ate"
  const { rows: produtos } = await pool.query(produtosControladosSql,
    [rede, filial, Number(classe) || 0, String(lista || '').toUpperCase(), situacao]);
  if (!produtos.length) return { de, ate, produtos: [], movimentos: [] };
  const ids = produtos.map((p) => p.id);

  // Estoque do produto no último movimento antes do limite (0 se nunca teve movimento)
  const livro = (limite) => `(SELECT u.est FROM (
      SELECT dat_operacao, cod_operacao, qtd_estoque_efetivado AS est FROM operacao_saida
       WHERE cod_rede = $1 AND cod_filial = $2 AND cod_reduzido = x.id AND dat_operacao < ${limite}
      UNION ALL
      SELECT dat_operacao, cod_operacao, qtd_estoque_efetivado FROM operacao_entrada
       WHERE cod_rede = $1 AND cod_filial = $2 AND cod_reduzido = x.id AND dat_operacao < ${limite}
      ORDER BY 1 DESC, 2 DESC LIMIT 1) u)`;
  const valido = 'o.cod_rede = $1 AND o.cod_filial = $2 AND o.dat_operacao >= $3::date AND o.dat_operacao < $4::date '
    + 'AND o.cod_reduzido = ANY($5::int[]) AND o.flg_estorno IS NOT TRUE AND o.cod_operacao_estorno IS NULL';
  const p = [rede, filial, de, fim, ids];
  const [saldos, saidas, entradas] = await Promise.all([
    pool.query(`SELECT x.id, coalesce(${livro('$3::date')}, 0) AS anterior, coalesce(${livro('$4::date')}, 0) AS final
                  FROM unnest($5::int[]) AS x(id)`, p),
    pool.query(`
      SELECT 's' || o.cod_operacao AS chave, o.cod_reduzido AS id, to_char(o.dat_operacao, 'YYYY-MM-DD"T"HH24:MI') AS data,
             o.qtd_operacao AS qtd, o.qtd_estoque_efetivado AS estoque, trim(o.num_lote) AS lote,
             cv.tip_venda AS "tipVenda", cv.cod_saida AS "codSaida", trim(ts.nom_saida) AS "nomSaida",
             coalesce(nullif(cv.num_nf, 0), nullif(cv.num_cupom, 0), cv.num_nota) AS documento,
             CASE WHEN cv.num_nf > 0 THEN 'NF' WHEN cv.num_cupom > 0 THEN 'CF' ELSE 'NV' END AS "tipoDoc",
             trim(rc.num_receita) AS receita, rc.dat_receita AS "dataReceita", rc.tip_receita AS "tipoReceita",
             trim(m.tip_cr) AS "tipoCr", trim(m.num_crm) AS crm, trim(m.est_crm) AS "ufCrm", trim(m.nom_medico) AS medico,
             (rc.num_nota IS NOT NULL) AS "temReceita", o.flg_saldo_inicial AS "saldoInicial",
             trim(cl.nom_cliente) AS cliente, trim(rc.nom_paciente) AS paciente, trim(rc.num_docpaciente) AS "docPaciente",
             -- Antibiótico vendido na mesma nota de um controlado (C1 etc.): a receita fica junto com a do controlado
             CASE WHEN ${classeDe('p0')} = 1 THEN (
               SELECT trim(p2.nom_produto) FROM cadivend i2
                 JOIN cadprodu p2 ON p2.cod_rede = i2.cod_rede AND p2.cod_reduzido = i2.cod_reduzido
                WHERE i2.cod_rede = o.cod_rede AND i2.cod_filial = o.cod_filial AND i2.num_nota = o.num_nota
                  AND i2.cod_reduzido <> o.cod_reduzido AND coalesce(i2.flg_excluido, 'N') <> 'S'
                  AND ${classeDe('p2')} = 2
                ORDER BY p2.nom_produto LIMIT 1) END AS "controladoNaNota"
        FROM operacao_saida o
        LEFT JOIN cadcvend cv ON cv.cod_rede = o.cod_rede AND cv.cod_filial = o.cod_filial AND cv.num_nota = o.num_nota
        LEFT JOIN cadtpsai ts ON ts.cod_saida = cv.cod_saida
        LEFT JOIN LATERAL (SELECT r.num_nota, r.num_receita, r.dat_receita, r.tip_receita, r.cod_medico, r.nom_paciente, r.num_docpaciente FROM cadrecei r
                            WHERE r.cod_rede = o.cod_rede AND r.cod_filial = o.cod_filial AND r.num_nota = o.num_nota
                              AND r.num_seqcadivend = o.num_sequencial LIMIT 1) rc ON true
        LEFT JOIN cadmedic m ON m.cod_rede = o.cod_rede AND m.cod_medico = rc.cod_medico
        LEFT JOIN cadclien cl ON cl.cod_rede = cv.cod_rede AND cl.cod_cliente = cv.cod_cliente
        JOIN cadprodu p0 ON p0.cod_rede = o.cod_rede AND p0.cod_reduzido = o.cod_reduzido
       WHERE ${valido}`, p),
    pool.query(`
      SELECT 'e' || o.cod_operacao AS chave, o.cod_reduzido AS id, to_char(o.dat_operacao, 'YYYY-MM-DD"T"HH24:MI') AS data,
             o.qtd_operacao AS qtd, o.qtd_estoque_efetivado AS estoque, trim(o.num_lote) AS lote,
             trim(te.nom_entrada) AS "nomEntrada", o.num_nota_icomp AS documento, trim(f.nom_fornec) AS fornecedor,
             o.num_nota_ivend AS "notaDevolucao", o.flg_saldo_inicial AS "saldoInicial"
        FROM operacao_entrada o
        LEFT JOIN cadccomp cc ON cc.cod_rede = o.cod_rede AND cc.cod_filial = o.cod_filial AND cc.cod_fornec = o.cod_fornec_icomp
                             AND cc.num_nota = o.num_nota_icomp AND cc.num_seqnota = o.num_seqnota_icomp
        LEFT JOIN cadtpent te ON te.cod_entrada = cc.cod_entrada
        LEFT JOIN cadforne f ON f.cod_rede = o.cod_rede AND f.cod_fornec = o.cod_fornec_icomp
       WHERE ${valido}`, p),
  ]);

  // Coluna de cada movimento, como no relatório: entrada, saída (venda e demais), perda ou transferência
  const movimentos = [
    ...entradas.rows.map((m) => ({
      chave: m.chave, id: m.id, data: m.data, lote: m.lote, qtd: Math.abs(m.qtd), estoque: m.estoque,
      coluna: m.qtd < 0 ? 'saida' : 'entrada',
      historico: m.saldoInicial ? 'SALDO INICIAL' : m.notaDevolucao ? 'DEVOLUÇÃO DE CLIENTE' : m.nomEntrada || 'ENTRADA MERCADORIAS',
      tipoDoc: m.notaDevolucao ? 'NV' : 'NF', documento: m.notaDevolucao || m.documento, fornecedor: m.fornecedor || null,
    })),
    ...saidas.rows.map((m) => ({
      chave: m.chave, id: m.id, data: m.data, lote: m.lote, qtd: Math.abs(m.qtd), estoque: m.estoque,
      coluna: m.qtd > 0 ? 'entrada' : SAIDAS_PERDA.includes(m.codSaida) ? 'perda' : SAIDAS_TRANSF.includes(m.codSaida) ? 'transf' : 'saida',
      historico: m.saldoInicial ? 'SALDO INICIAL' : m.tipVenda === 'V' ? 'VENDA' : m.nomSaida || 'SAÍDA',
      tipoDoc: m.tipoDoc, documento: m.documento, cliente: m.cliente || null,
      paciente: m.paciente && m.paciente !== m.cliente ? m.paciente : null, docPaciente: m.docPaciente || null, controladoNaNota: m.controladoNaNota || null,
      receita: m.receita || null, dataReceita: m.dataReceita, tipoReceita: m.tipoReceita, temReceita: m.temReceita,
      medico: m.medico || null, crm: m.crm ? `${m.tipoCr || 'CRM'} ${m.crm}${m.ufCrm ? '/' + m.ufCrm : ''}` : null,
    })),
  ].sort((a, b) => a.id - b.id || (a.data < b.data ? -1 : a.data > b.data ? 1 : a.chave.localeCompare(b.chave)));

  const porId = new Map(saldos.rows.map((s) => [s.id, s]));
  return {
    de, ate,
    produtos: produtos.map((x) => ({ ...x, saldoAnterior: porId.get(x.id)?.anterior ?? 0, saldoFinal: porId.get(x.id)?.final ?? 0 })),
    movimentos,
  };
}

// Estoque por lote dos controlados com saldo, para a contagem física
// codigos = códigos de barras, para contar pela câmera do celular (ponte 2.9). zerados = produtos ativos sem saldo no
// sistema: não entram na lista, mas podem aparecer na prateleira.
export async function controladosEstoque(pool, { rede, filial }, { classe = 0, lista = '' }) {
  const { rows } = await pool.query(`
    WITH p AS (${produtosControladosSql})
    SELECT p.id, p.nome, p.lista, p.classe, p.dcb, p.lab, p.ativo, p."saldoAtual",
           coalesce((SELECT json_agg(b.cod_barra::text) FROM cadcdbar b
                      WHERE b.cod_rede = $1 AND b.cod_reduzido = p.id AND b.cod_barra > 0), '[]') AS codigos,
           coalesce((SELECT json_agg(json_build_object('lote', trim(el.num_lote), 'qtd', el.qtd_estoque,
                       'validade', (SELECT min(lt.dat_vencimento) FROM lote lt WHERE lt.cod_rede = el.cod_rede
                                      AND lt.cod_reduzido = el.cod_reduzido AND lt.num_lote = el.num_lote)) ORDER BY el.num_lote)
                       FROM estoque_lote el WHERE el.cod_rede = $1 AND el.cod_filial = $2 AND el.cod_reduzido = p.id
                        AND el.qtd_estoque <> 0), '[]') AS lotes
      FROM p
     WHERE p.ativo OR p."saldoAtual" <> 0 OR EXISTS (SELECT 1 FROM estoque_lote el WHERE el.cod_rede = $1 AND el.cod_filial = $2
                                            AND el.cod_reduzido = p.id AND el.qtd_estoque <> 0)
     ORDER BY p.nome`, [rede, filial, Number(classe) || 0, String(lista || '').toUpperCase(), 'todos']);
  const temSaldo = (p) => p.saldoAtual !== 0 || p.lotes.length > 0;
  return {
    produtos: rows.filter(temSaldo),
    // ponte 3.2: com laboratório e também os sem código de barras (para "Adicionar produto" na contagem)
    zerados: rows.filter((p) => !temSaldo(p)).map(({ id, nome, lista, dcb, lab, codigos }) => ({ id, nome, lista, dcb, lab, codigos })),
  };
}

// ---------- Contagem geral do estoque (ponte 3.0) ----------
// Todos os produtos que não entram nos Controlados. Sem lotes: fora dos controlados o estoque_lote não acompanha o saldo.
// Mesmo formato do controladosEstoque. zerados = ativos sem saldo com entrada ou saída nos últimos 2 anos (o cadastro tem
// milhares de itens parados há anos, que só pesariam no celular).
export async function contagemEstoque(pool, { rede, filial }, grupo = 0) {
  const { rows } = await pool.query(`
    SELECT p.cod_reduzido AS id, trim(p.nom_produto) AS nome, trim(l.nom_laborat) AS lab, coalesce(e.qtd_estoque, 0) AS "saldoAtual",
           coalesce(b.codigos, '[]') AS codigos
      FROM cadprodu p
      LEFT JOIN cadestoq e ON e.cod_rede = p.cod_rede AND e.cod_filial = $2 AND e.cod_reduzido = p.cod_reduzido
      LEFT JOIN cadlabor l ON l.cod_rede = p.cod_rede AND l.cod_laborat = p.cod_laborat
      LEFT JOIN (SELECT cod_reduzido, json_agg(cod_barra::text) AS codigos FROM cadcdbar
                  WHERE cod_rede = $1 AND cod_barra > 0 GROUP BY cod_reduzido) b ON b.cod_reduzido = p.cod_reduzido
     WHERE p.cod_rede = $1 AND p.flg_excluido IS NULL
       AND (${classeSql} IS NULL OR coalesce(p.flg_naoincid, 'N') = 'S')
       AND ($3::int = 0 OR p.cod_grupo = $3::int)
       AND (coalesce(e.qtd_estoque, 0) <> 0
            OR (p.flg_ativo = 'A' AND greatest(e.dat_ultsai, e.dat_ultent) >= current_date - 730))
     ORDER BY p.nom_produto`, [rede, filial, grupo]);
  return {
    produtos: rows.filter((p) => p.saldoAtual !== 0).map((p) => ({ ...p, lotes: [] })),
    zerados: rows.filter((p) => p.saldoAtual === 0 && p.codigos.length),
  };
}
