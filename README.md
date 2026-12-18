# FarmaRotina

App web (PWA) da **Farmácia São Benedito** para registrar rotinas, atendimentos e POPs. Funciona no computador e no celular, com várias pessoas usando ao mesmo tempo, e pode ser instalado como aplicativo.

Tecnologias: HTML, CSS e JavaScript puros (sem build), Firebase Auth + Firestore (plano gratuito Spark) e hospedagem no GitHub Pages.

## O que o app faz

### Busca geral
- Campo **"Buscar em tudo…"** no topo do menu, acima do Início. No computador, também abre com **Ctrl + K** ou **/**; no celular, pela lupa no topo da tela.
- Procura em todos os módulos que a pessoa pode ver, além dos orçamentos, das regras do pedido de compras e, para o admin, dos usuários. Os resultados vêm agrupados por módulo, com link para o registro.
- Casa pelo começo das palavras, sem acento e sem diferenciar maiúsculas: "mari" acha "Maria", e "dipi" acha "Dipirona".
- Como o Firestore não tem busca por texto, a busca lê os **300 registros mais recentes de cada módulo** e filtra no navegador. Não procura no histórico de vendas nem nas consultas ao Trier.

### Tela inicial
- **Avisos**, por exemplo a temperatura do turno que ainda não foi registrada. O aviso já abre o local que falta.
- **Resumo em números:**
  - última temperatura da geladeira e do ambiente;
  - aferições do dia;
  - aplicações agendadas;
  - atendimentos abertos;
  - trocas pendentes;
  - lembretes.
- **Atalhos** para os registros mais usados.
- **Agenda:** junta, em ordem de data, tudo que tem prazo (atrasados, hoje e próximos 7 dias):
  - aplicações de injetáveis agendadas;
  - lembretes de anotações;
  - retornos de atendimento;
  - rotinas (mensais, semanais etc.).

  O cartão fica **amarelo no dia** e **vermelho quando atrasado**. Cada um tem botões rápidos: avisar pelo WhatsApp, registrar, marcar como resolvido ou concluir.
- **Últimos registros.**

### Saúde
- **Aferições:** pressão, glicemia e oximetria, com alerta para valores alterados.
  - **Clientes na tela de Aferições**, abaixo do título "Todos os registros" e da linha de busca e datas, e acima do histórico: um cartão por cliente com o número de aferições, a data da última e um sinal quando ela saiu alterada. Ao clicar, abrem as aferições daquele cliente com **Imprimir**, **Enviar pelo WhatsApp**, **Nova aferição** e **Ficha do cliente**. Em cima dos cartões há uma busca pelo nome ou telefone do cliente. **O período De/Até vale para os cartões:** com ele preenchido, só aparecem os clientes e as aferições do período, e o Imprimir e o WhatsApp levam só essas aferições (a folha mostra o período no topo).
  - **Na tela do cliente**, quando ele tem aferições: **Imprimir** gera a folha de controle (dados do cliente e uma tabela com data, tipo, resultado, orientação e quem aferiu), e **Enviar pelo WhatsApp** manda as 10 últimas aferições em texto para o telefone do cadastro.
- **Injetáveis:**
  - **Campos:** medicamento, via, local, lote, validade, receita e prescritor. Só o cliente é obrigatório; lote, validade e receita aparecem como *Recomendado (RDC 44/2009)*.
  - **Aplicações recorrentes:**
    - **Repetir:** dose única, a cada 2 dias, semanal, quinzenal, mensal ou outro intervalo.
    - **Controle das doses:** "dose nº X de Y", com a próxima data calculada sozinha.
    - **Lista de aplicações** (`js/doses.js`): ao preencher o **Total de doses**, o formulário mostra as aplicações uma embaixo da outra, em ordem, com a data de cada uma pelo intervalo e uma **bolinha** para marcar como concluída. A concluída fica **riscada**. A data de cada dose pendente pode ser mudada, e as seguintes andam junto. A dose deste registro já nasce concluída. Na página da aplicação, a mesma lista salva na hora ao marcar, desmarcar ou mudar uma data, e o aviso de próxima aplicação e a Agenda seguem a primeira dose não concluída. Nesses registros, o **Registrar** da Agenda marca a próxima dose da lista em vez de criar um registro novo. A lista fica no próprio registro (`doses: [{ n, data, feita, manual }]`).
    - **Seção Agendadas** no topo da lista, da mais próxima para a mais distante, com as mesmas cores da Agenda.
    - **Botão WhatsApp** com a mensagem pronta para avisar o cliente. Muda conforme faltam alguns dias, é o dia ou está atrasado, e não cita o nome do medicamento.
    - **Botão Registrar:** registra a aplicação de hoje direto, sem abrir formulário (só pede confirmação). Copia os dados, avança a dose, agenda a próxima data e dá baixa no agendamento anterior. Também é possível **encerrar o agendamento**, quando o cliente desiste.
  - **Declaração de cada aplicação:** na página da aplicação, **Imprimir declaração** gera a *Declaração de Serviço Farmacêutico* para entregar ao cliente: paciente (nome, CPF e nascimento do cadastro), medicamento e dose, lote, validade, via, local, data e hora, receita e prescritor, próxima aplicação e quem aplicou, com espaço para a assinatura do paciente e do farmacêutico (CRF).
  - **Clientes na tela de Injetáveis**, como nas aferições: abaixo de "Aplicações realizadas" e da linha de busca e datas, busca pelo nome ou telefone e um cartão por cliente. Ao clicar, aparece o histórico de aplicações dele com **Imprimir** (folha com data, medicamento e dose, via e local, lote e validade, receita e quem aplicou), **Enviar pelo WhatsApp** (as 10 últimas aplicações e a próxima data), **Nova aplicação** e **Ficha do cliente**. O período De/Até também vale aqui.
  - **Na tela do cliente**, as aplicações têm a mesma barra de Imprimir e WhatsApp das aferições.

### Temperatura
- **Um registro por turno com geladeira e ambiente juntos** (atual, mínima e máxima de cada um, e umidade), com alerta fora da faixa. O campo de ação corretiva aparece e se torna obrigatório quando algum valor sai da faixa.
- **Planilha mensal:** escolha o mês (setas ‹ › ou o calendário). Cada dia do mês é uma linha e cada turno (manhã, tarde e, se houver registros, noite) tem as colunas Geladeira, Ambiente e Umidade, com a mínima e a máxima embaixo. Valores fora da faixa ficam em vermelho e os fins de semana aparecem sombreados.
- **Resumo do mês** no topo: dias com registro, turnos sem registro, registros fora da faixa, menor e maior temperatura da geladeira e do ambiente, e a umidade máxima. Embaixo da planilha ficam as ações corretivas do mês.
- **Turno sem registro:** o "+" na célula vazia abre o registro com o dia e o turno já preenchidos (por exemplo, para lançar um turno esquecido).
- **Imprimir** gera a planilha do mês inteiro, com as ações corretivas e o campo para assinatura.
- Registros antigos, feitos com geladeira e ambiente separados, continuam aparecendo e são juntados no mesmo turno.

### Trocas entre farmácias
- **Quatro botões coloridos**, um para cada tipo: 🔵 *Peguei emprestado*, 🟠 *Emprestei*, 🟣 *Repassei (vencendo)* e 🟢 *Recebi (vencendo)*. A troca abre com o tipo já escolhido, e a lista mostra uma etiqueta da mesma cor.
- **Campos:** só a farmácia e o produto são obrigatórios. Há também contato, telefone, quantidade, lote, validade, prazo e forma de acerto.
- **Empréstimo:** o prazo de devolução vem preenchido para o dia seguinte.
- **Pendentes por farmácia** no topo da tela de Trocas: um quadro por farmácia parceira, com *Emprestei | Peguei emprestado*, uma divisória e *Repassei | Recebi*. Ao concluir, a troca sai do quadro.
- **Botão Concluir** em cada troca pendente (na lista, na página da troca e na Agenda), que registra a data e a hora da conclusão.
- **WhatsApp para a farmácia parceira**, com mensagem pronta conforme o tipo da troca.
- **Farmácias parceiras** (botão dentro de Trocas):
  - **Cadastro:** nome, contato, telefone e endereço.
  - **Preenchimento automático:** ao escolher a farmácia na troca, o contato e o telefone se preenchem sozinhos.
  - **Cadastro rápido:** dá para cadastrar uma farmácia nova sem sair da troca.
  - **Página de cada farmácia:** mostra o histórico de trocas com ela.

### Cadastros e rotinas
- **Clientes:** cadastro com consentimento LGPD e histórico completo (aferições, aplicações e atendimentos).
- **Atendimento:** dúvidas, encomendas e reclamações, com data de retorno e aviso pelo WhatsApp.
- **Anotações de clientes** (Recados, Atendimento, Encomenda, Lembretes) e **Anotações de controle** (Estoque, Financeiro, Equipe, Compras, Manutenção, Documentos): mesmo funcionamento, com categoria e **lembrete com data**, que aparece na Agenda até ser marcado como resolvido. As duas usam a permissão *Anotações*.
  - Abrem como um **caderno**: um segundo painel ao lado do menu lista as anotações (busca, filtro por categoria e ordenação — mais recentes, mais antigas, título, categoria ou lembretes primeiro; a ordem escolhida fica lembrada) e, ao clicar numa delas, ela abre direto para editar ao lado. No celular, a lista e a anotação aparecem uma de cada vez. Ao lado do **Excluir** fica o botão **Resolvido**, que marca a anotação na hora (ela ganha o selo "Resolvida", um ✓ na lista e sai da Agenda); numa anotação resolvida o botão vira **Reabrir**.
  - O lembrete tem **data e hora**. Em *Configurações → Notificações dos lembretes* dá para ativar avisos do sistema (Windows ou celular) na hora do lembrete, enquanto o FarmaRotina estiver aberto (numa aba ou instalado como app, mesmo minimizado). Com o app totalmente fechado ainda não avisa (precisaria de um servidor de notificações).
- **Fornecedores:** **horário limite para envio do pedido** (a lista mostra "Pedido até 14:00" ou "Encerrado") e prazo padrão de entrega.
- **POPs:** todos com acesso leem; só o administrador edita.
- **Rotinas:** tarefas que se repetem, como "todo começo de mês enviar o relatório CST e exportar o XML para a contabilidade" ou "atualizar estoque mínimo e demanda por curva ABC".
  - **Repetição:** mensal (dia do mês), semanal (dia da semana), quinzenal, diária, anual ou a cada X dias. A próxima data é calculada sozinha.
  - **Botão Feito** (na lista, na página da rotina e na Agenda): registra quem fez e quando e já calcula a próxima vez. Feita com atraso, vai para o próximo ciclo; feita adiantada, não repete o mesmo ciclo.
  - **Página da rotina:** mostra o histórico das últimas vezes em que foi feita.
  - **Pausar:** desmarque "Rotina ativa" para pausar sem apagar.

### Em todos os módulos
- **Anexos com anotações** (foto pela câmera ou arquivo), comprimidos automaticamente.
- **Busca, filtro por período, "só alertas"**, **exportação CSV** (abre no Excel) e **impressão**, por exemplo a planilha mensal de temperatura. No filtro, o dia do *Até* entra inteiro.
- **Folhas impressas:** o campo *Conferido por / Data* fica no fim da página, à direita. O cabeçalho e o rodapé do navegador (título do site, data e endereço) não saem no Chrome e no Edge; no lugar entra só o número da página. Em outro navegador, desmarque *Cabeçalhos e rodapés* na janela de impressão.
- **Offline:** o que for registrado sem internet sincroniza quando a conexão volta.
- **Tema claro e escuro**, com layout próprio para celular (barra de atalhos embaixo) e para computador (menu lateral).

### Compras (dentro das Consultas Trier)

O **Pedido** e o **Histórico de vendas** ficam nas **Consultas Trier**, com os outros cartões e as abas do topo (`consultas/pedido.html` e `consultas/historico.html`). O código continua em `compras/js/` e `compras/compras.css`; os endereços antigos `compras/pedido.html` e `compras/historico.html` só redirecionam. No menu do app, os dois saíram e entram pelo item **Consultas Trier** (os módulos `pedido` e `historico` agora são do grupo *consultas* em `js/perm.js`).
Usam o mesmo login do FarmaRotina e aparecem para quem tem o módulo liberado.
- **Pedido de compras** (`consultas/pedido.html`), vindo do antigo "Revisão de Pedido" em Python:
  - lê os produtos direto do Trier pela ponte (rota `/compras/produtos`, ponte 1.6), sem precisar do Excel. Sem ponte, a aba Sugestão ainda aceita o relatório **Sugestão de Compras** (.xls);
  - **abas:**
    - **Período da Sugestão** (ponte 2.4): "Vendas de" e, embaixo, "até", cada um com a **data e o horário** ao lado (padrão 00:00 e 23:59), contando as vendas pela data e hora de emissão. **Aplicar período** guarda o último período aplicado, que aparece ao lado do botão ("Último aplicado: … até … · em …") e volta preenchido nos dias seguintes, em vez de voltar para hoje.
    - **Sugestão** (o diário): produtos que venderam no período (padrão: só o dia de hoje), quantidade = mínimo − saldo (mínimo = o maior entre o estoque mínimo do Trier e o mínimo da curva A/B/C; encartelado) e as exceções por marca e por produto ("Lembrar");
    - **Pedido curto:** zerados que venderam nos últimos N dias (qualquer número; atalhos 7, 30, 90 e 180), todos com 1;
    - **Indústria:** escolha o laboratório ou o fornecedor e a demanda em dias (30, 45, 60, 90…); quantidade = venda média por dia × dias − saldo. Mostra o total a custo, o desconto e quanto falta para o pedido mínimo (salvos por indústria);
    - **Parados:** com estoque e sem venda há X dias, com o valor parado;
    - **Cobertura:** dias de estoque (saldo ÷ venda por dia) em faixas: sem estoque, até 7, 7 a 15, 15 a 90 e mais de 90 dias;
  - filtros por laboratório, fornecedor, grupo, departamento, categoria e curva;
  - **Fat (faturação):** quantas unidades vêm na caixa do fornecedor. No pedido 1 = 1 caixa: todo produto com Fat maior que 1 pede 1 (a tela mostra quantas unidades isso dá). O Fat vem da última compra (do fornecedor filtrado, se houver) e pode ser fixado por produto clicando nele;
  - exporta o `pedido_site.csv` (`EAN;quantidade`), **TXT** (`1 NOME DO PRODUTO` por linha), Excel e impressão;
  - os ajustes da tela (quantidades, marcações) ficam guardados no aparelho até o fim do dia;
  - as regras ficam no Firebase, compartilhadas por toda a equipe. Ficam de fora: pedidos pendentes e entradas não confirmadas.
- **Histórico de vendas** (`consultas/historico.html`):
  - lê as vendas por produto **direto do Trier pela ponte** (rota `/vendas/mensal`, ponte 2.5), como o relatório **Totais por Produto**, sem importar planilha. Escolha o período (**De** e **até**, no máximo 24 meses; padrão os últimos 12, contando o mês atual até hoje) e clique em **Buscar**; o período fica guardado no aparelho;
  - valor líquido de cada item = valor do item + rateio de acréscimo − rateio de desconto (a soma bate com o total das notas). Custo: custo médio do mês no Trier; sem ele, a última compra até o fim do mês; sem ela, o custo atual;
  - mostra receita, custo, margem, gráficos por mês, grupo e laboratório, e o top 20 de produtos, com filtros. Na tabela de produtos há uma **busca pelo nome ou código** e as colunas Qtd, Receita líquida, Rentabilidade e % ordenam com um clique na setinha: do maior para o menor, do menor para o maior e neutro (por receita líquida);
  - nada fica salvo na nuvem. Os meses importados antes (coleção `vendas_mensais` no Firebase) continuam lá, mas a tela não usa mais.

### Consultas Trier (página separada, na pasta `consultas/`)
Item **Consultas Trier** no menu → `consultas/consulta.html`, uma área à parte para os módulos que **leem o banco do sistema da farmácia (Trier)**, para o menu principal não ficar cheio. A página inicial mostra se a ponte está conectada e os módulos que a pessoa pode abrir; cada módulo tem sua permissão em Usuários.

**Crediário** (`consultas/crediario.html`) — **só lê** o banco do Trier e **nada vai para a nuvem**: os dados passam direto do banco para a tela, por um programa (a "ponte") que roda no próprio computador da farmácia.
- **Ficha rápida (ⓘ):** na lista da busca, o botão ⓘ à esquerda do nome abre a identificação, o contato e o endereço do cadastro do Trier (com "Ver no mapa"), mais os botões WhatsApp e Copiar dados, sem entrar no cliente. Clicar fora fecha. Precisa da ponte 1.5 ou mais nova; com a ponte antiga aparece o aviso para reiniciá-la.
- **Cliente:** busca por nome, código ou CPF (os inativos no Trier não aparecem como ativos) e mostra as parcelas em aberto (vencidas em vermelho), com juros estimados até hoje (como o Trier calcula: % ao dia do cadastro, depois da carência), o total para quitar, os últimos pagamentos e o WhatsApp com uma **mensagem de cobrança amigável** pronta (quantas parcelas estão vencidas, desde quando e o valor sem juros; se estiver em dia, lembra a próxima parcela). Dá para **marcar as parcelas** que o cliente vai pagar e ver a soma.
- **Histórico (ponte 2.7):** busca o cliente e mostra **todas as compras dele no período**, à vista e no crediário, agrupadas por nota (data, hora, forma de pagamento e total) com os produtos, a quantidade e o valor. Filtro **De / Até**, com os **últimos 3 meses** como padrão e atalhos de 3 meses, 6 meses e 1 ano. No topo: total comprado (já sem as devoluções), número de compras, média e última compra. Só entram as vendas em que o cliente foi identificado. **Relatório para o cliente (cabeçalho completo com a ponte 2.8; na 2.7 sai só o nome da farmácia, com aviso na tela):** o botão **Selecionar para relatório** liga os quadradinhos para marcar notas inteiras ou só alguns produtos; **Imprimir relatório** gera a folha com o cabeçalho da farmácia (nome, razão social, CNPJ, IE, endereço e contato, lidos do `cadfilia` do Trier), cliente, CPF, período, itens, total e espaço para carimbo e assinatura. Se nem tudo do período foi marcado, a folha avisa; se ficou de fora a devolução de um produto marcado, a tela avisa. Rota `/clientes/:id/compras?de=…&ate=…`.
- **Produtos das notas (ponte 2.2; saldos 2.3):** botão no título das parcelas. Mostra os produtos vendidos nas notas das parcelas **marcadas** (sem marcar nenhuma, de todas em aberto), com **Data | Nome do produto | Quantidade | Valor total** e o **Total**, e imprime a folha. Uma nota com várias parcelas entra uma vez. **Saldo devedor** (ponte 2.3, rota `/clientes/:id/saldo?recibo=…`): não tem nota própria, então a ponte segue a cadeia de pagamentos parciais (`cadslddv.num_seqrecorig` → parcelas baixadas naquele recebimento → saldos pagos nele, em qualquer filial) até as notas de origem e lista os itens **mais recentes até fechar o valor do saldo** (o último pode entrar só em parte, com "parte de R$ …"). Quando a origem não dá para rastrear (cerca de 1/3 dos saldos, lançamentos antigos), completa com as últimas compras no crediário antes da data do saldo, marcadas com *. O valor do item inclui o rateio do arredondamento da nota (`vlr_ratacrearred`/`vlr_ratdescarred` de `cadivend`), então a soma bate com o total da nota. Rota `/clientes/:id/itens?notas=…`, só com notas do próprio cliente.
- **Saldo devedor:** quando o cliente paga só parte, o Trier baixa as parcelas e guarda o que faltou como saldo devedor (tabela `cadslddv`). Esses saldos aparecem junto das parcelas ("Saldo devedor — restou do pagamento de dd/mm"), com juros pela mesma regra, e entram em todos os totais, na busca e em Em atraso.
- **Recebimentos:** conferência por período (padrão hoje), separada por caixa. O **recebido** é o que o cliente pagou de fato (parcelas e saldos baixados − saldo novo que ficou); mostra também juros/multa, quanto ficou de saldo devedor e os cancelados à parte.
- **Em atraso:** clientes com parcela vencida (1, 30, 60, 90, 180 dias ou 1 ano), com botão de cobrança pelo WhatsApp.
- **Só funciona nos computadores da farmácia em que a ponte estiver aberta.** No celular ou fora da farmácia aparece o aviso "O programa de consultas não está rodando neste computador".

**Produtos** (`consultas/produtos.html`) — para gerência e compras:
- busca por nome, código ou código de barras (bipar abre direto), com opção de incluir inativos; cada resultado mostra laboratório, estoque, **preço com desconto**, PMC e o % de desconto;
- a **barra de busca fica fixa no topo**: com um produto aberto, o que se digita aparece numa lista suspensa (↑/↓ escolhem, Enter abre, Esc fecha), sem sair da página; depois de abrir, o texto fica selecionado para o próximo bipe; **F2** ou **/** focam a busca. "Voltar para a lista de busca" limpa o campo (antes, voltar de um código bipado reabria o mesmo produto);
- no produto: PMC, desconto (padrão do cadastro, com o máximo), preço de venda, **custo de aquisição** (o custo real da última compra, com os descontos; o custo do cadastro aparece embaixo), margem sobre o preço com desconto e estoque com mínimo e curva;
- tabela **Mesmo DCB** com os equivalentes e os filtros **Mesma concentração**, **Mesma apresentação** e **Com estoque**;
- botão **Inf.** em cada produto: período editável (padrão **últimos 90 dias**, com atalhos 30/90/180/365), totais comprado e vendido e a média de venda por mês, e lado a lado as compras (fornecedor, desconto, custo) e as vendas **com o cliente** (link para o Crediário) do período.

**Orçamento** (`consultas/orcamento.html`) — para o balcão (módulo próprio, **sem custo nem margem**, já no perfil Atendente):
- busca os produtos no Trier pela ponte (rota `/orcamento/produtos`), com estoque, PMC e o preço com o desconto padrão;
- **Crediário** = preço com o desconto padrão do sistema × quantidade; **À vista** = crediário com um desconto extra, editável **por item** ou para **todos de uma vez** ("Desconto à vista para todos os itens");
- avisa quando o desconto total sobre o PMC passa do **desconto máximo do cadastro**;
- **item avulso** (produto fora do sistema ou com a ponte desligada), validade (3, 7, 15 ou 30 dias) e observações;
- **Enviar pelo WhatsApp** com a mensagem pronta (itens, crediário, à vista e validade; sem telefone, o WhatsApp abre para escolher o contato) e **Imprimir**;
- os orçamentos ficam **salvos no FarmaRotina** (coleção `orcamentos`), com situação (Aberto, Aprovado, Não aprovado, "Vencido" quando passa da validade), **Duplicar** e **Atualizar preços** para reaproveitar um orçamento antigo.

**DRE** (`consultas/dre.html`) — **só administradores** (o módulo `dre` não existe na lista de permissões, então ninguém mais o recebe; a ponte também recusa):
- **aba Mês:** lado a lado o **Resultado**, o **Fluxo de caixa** do mês e a posição do **Crediário**, com % da receita líquida e comparação com o mês anterior. Clique numa linha para ver os lançamentos.
  - **Receita recebida** (padrão) = vendas à vista + crediário recebido no mês, pelas entradas baixadas no financeiro do Trier. O à vista já vem sem as devoluções, e o crediário vem com os juros. O CMV continua sendo o de tudo o que saiu da loja no mês.
  - **Receita vendida** (botão no alto, fica lembrado no navegador; vale também no Painel e no Ano): tudo o que foi vendido, inclusive no crediário. Receita bruta = vendas do mês (`cadcvend`, `tip_venda` V, valor da nota). **Devoluções** = notas D (devoluções de clientes). As notas O (saída para fornecedor ou filial) ficam fora.
  - **CMV** = itens vendidos × **custo médio do mês** do Trier (`sumarizacao_mensal_custo_medio`, que só existe de jun/2026 em diante); sem ele, o **custo da última compra antes da venda** (`cadicomp`) e, por último, o custo de aquisição atual. Nunca o custo de cadastro. A tela diz quantos itens usaram cada custo.
  - **Despesas** = contas a pagar de despesa (`cadconpg`, tipo D) **pelo vencimento**. Cada uma cai numa linha do DRE pelo tipo do Trier (Funcionários → Pessoal, Tributos → Impostos, Energia → Ocupação, Despesas diversas → Outras despesas etc.), a não ser que tenha sido classificada.
  - **Caixa** = entradas baixadas no financeiro do Trier (à vista, crediário recebido) − fornecedores de mercadoria pagos − despesas pagas (pelo dia do pagamento).
  - **Crediário** (quadro separado, fora do resultado): vendido × recebido no mês e, na posição de hoje, o que está a vencer e o que está **em atraso** (por faixa de dias, com e sem juros; o mesmo total da aba Em atraso). Precisa da ponte 2.6.
  - **Lançamentos manuais** (coleção `dre_ajustes`): o que não está no sistema, como a **taxa de cartão** (o Trier não guarda a taxa por venda), pró-labore pago por fora ou bonificações. Entram só no resultado.
- **aba Painel:** gráficos dos últimos 6 ou 12 meses fechados: resultado por mês (receita líquida, lucro bruto e lucro líquido), margens, para onde vão as despesas, entradas e saídas do caixa e ticket médio, com os indicadores do período no topo. Passe o mouse ou toque para ver os valores (gráficos com Chart.js, o mesmo do Histórico de vendas).
- **aba Ano:** os meses do ano lado a lado, com total, margem líquida e saldo do caixa (clique no mês para abrir).
- **aba Classificar despesas:** despesas dos últimos 12 meses agrupadas por fornecedor e descrição. Escolha a linha do DRE e se vale **só para aquela descrição** (ex.: "ALUGUEL", sem os números do mês) ou **para todo o fornecedor**. O app lembra (coleção `dre_regras`). Há também a linha **"Não entra no DRE"** para retirada de lucro, investimento e parcela de empréstimo: elas aparecem só no caixa.
- **CSV** e **Imprimir** no mês e no ano.

**Controlados** (`consultas/controlados.html`, módulo *controlados*, ponte 2.0) — a conferência do relatório **Conferência de Produtos Controlados** (Rel_0187) do Trier, com marcação e contagem:
- **aba Painel (primeira):** um cartão por classe terapêutica (controle especial, antimicrobianos, GLP-1) com os **dias sem conferência** = idade do movimento mais antigo ainda não conferido nos últimos 30, 60 ou 90 dias (até 7 dias verde, até 14 amarelo, acima de 14 vermelho), movimentos conferidos e a conferir, a última conferência e, embaixo, as **anotações pendentes** (as que ainda não foram marcadas como conferidas). O botão **Conferir** abre o movimento da classe já gerado desde o dia mais antigo pendente, mostrando só o que falta conferir.
- **aba Movimento e conferência:** os mesmos filtros do Trier (datas, entradas/saídas, classe terapêutica, uma ou mais listas, ativos/inativos, ordenação, lotes). Nada carrega antes de clicar em **Gerar**. Um cartão por produto com saldo anterior, entradas, saídas, perdas, transferências e saldo final, e cada movimento com documento, receita, prescritor (CRM/CRO), lote e o estoque depois dele.
  - **De onde vêm os números:** o "livro" de estoque do Trier (`operacao_entrada` / `operacao_saida`), que guarda o estoque do produto depois de cada movimento. O saldo anterior é o estoque no último movimento antes da data inicial; o saldo final, no último até a data final (no dia de hoje bate com o estoque do Trier). Movimentos estornados ficam de fora da lista. Perdas = vencido, quebra, roubo e recolhimentos; transferências = os tipos de transferência do Trier. Receita e prescritor vêm de `cadrecei`/`cadmedic`.
  - **Listas (ponte 3.1):** o filtro é agrupado em **A, B, C, T e G** (A = A1, A2 e A3, e assim por diante). O **adendo** do cadastro do produto (`cadprodu.tip_listaad`) tem prioridade sobre a lista: paracetamol + codeína, A2 com adendo, aparece e é filtrado como **C1**.
  - **Documento do paciente (ponte 3.1):** o número preenchido na receita aparece embaixo do nome, na coluna Cliente, e vai no CSV. Vem do Trier na hora; não é gravado no Firebase, por isso não aparece na aba Anotações.
  - **Conferido e anotação:** a caixinha de cada movimento e o botão de anotação ficam salvos no FarmaRotina (coleção `controlados_conferencia`, com quem e quando), e "Conferir todos" marca o produto inteiro. Filtros "só com movimento" e "só com movimentos a conferir"; imprimir e CSV.
  - **Cliente:** cada venda mostra o cliente da venda (ou o paciente da receita, quando a venda não tem cliente).
  - **Tipo da anotação:** sem receita, receita junto com o controlado (C1), receita em outra pasta, estoque, receita incompleta ou outro. Antibiótico vendido na mesma nota de um controlado aparece marcado "Receita junto com …" e a anotação já sugere esse tipo: a receita fica sempre com a do controlado (C1), que tem prioridade.
- **aba Anotações:** todas as anotações do período agrupadas por produto, cada uma com as informações do movimento (histórico, documento, cliente, receita, prescritor, lote, quantidade e estoque, gravadas junto com a anotação; lê só o FarmaRotina, não precisa da ponte), com filtro por tipo, busca, "só as ainda não conferidas", edição, impressão e CSV.
- **Contagem: laboratório, fórmula e produtos a mais (ponte 3.2):** a tabela tem as colunas **Laboratório** e **Fórmula (DCB)** entre o produto e o lote. Entre a anotação geral e a tabela fica o cartão **Produtos a mais**: o que foi achado na prateleira e o sistema não tem (produto sem saldo ou lote fora do sistema, inclusive o bipado no celular). **Adicionar produto** busca no cadastro dos controlados (com e sem saldo, por nome, DCB, laboratório, código ou código de barras) e pede lote e quantidade.
- **aba Contagem do estoque:** em **Contagens em andamento** aparecem as que ainda não terminaram, de qualquer dia: clique para **continuar**. Para uma nova, escolha classe e lista e clique em **Começar contagem**. Tudo é salvo sozinho no Firebase (dá para continuar em outro computador) e a contagem só termina em **Finalizar contagem**; em **Contagens finalizadas** dá para ver as diferenças e **Reabrir para editar**. O saldo do sistema fica **congelado na hora em que cada lote é contado** (com a tela aberta, o saldo é relido a cada 2 minutos), então venda feita depois não vira diferença; se o saldo mudou, aparece "agora N". Aparece o estoque de cada lote (com validade); digite o contado e a diferença aparece na hora. **Folha** imprime a lista para contar à mão; O botão + adiciona um lote encontrado na prateleira que o sistema não tem.
- **Anotações da contagem** (nas duas contagens, controlados e geral): o botão do lápis, à direita de cada linha, guarda uma anotação daquele lote ou produto, que aparece embaixo do nome; o campo **Anotação geral da contagem**, depois dos filtros, vale para a contagem inteira. Salvam sozinhas, saem na impressão, ficam nas contagens finalizadas e têm o filtro "só com anotação". Nos controlados precisam das regras novas do `firestore.rules` publicadas (campo `obs`); na geral não.
- **Contar pelo celular (ponte 2.9):** com a contagem aberta, clique em **Contar pelo celular**. No celular (Android, Chrome), abra **FarmaRotina → Consultas Trier → Contar estoque** (`consultas/contar.html`), escolha a contagem e ligue a câmera. Cada código de barras lido dentro da mira soma 1, com bipe. Para contar outra caixa igual, tire a câmera do código por um instante. Produto com mais de um lote pergunta qual é. Dá para corrigir a quantidade, desfazer, trocar o lote e contar sem código (por nome). Vários celulares contam juntos e o computador soma ao vivo, mostrando a diferença; número digitado no computador vale mais que o bipado. **Não contados = 0** fecha o que ninguém achou.
  - O celular **não fala com a ponte**: o computador manda para o Firebase (`contagem_sessoes`) só produto, código de barras, lote e validade, **sem as quantidades do sistema** (a contagem é às cegas). Cada aparelho grava o próprio documento em `leituras`; sem internet, guarda no aparelho e envia depois.
  - O código de barras comum não traz o lote nem diferencia duas caixas iguais. Precisa das regras novas do `firestore.rules` publicadas.

**Contagem geral** (`consultas/contagem.html`, módulo *contagem*, ponte 3.0) — a mesma contagem dos controlados para **todos os outros produtos**:
- escolha o **grupo** (RX, genéricos, similares, perfumaria, correlatos, conveniência ou todos) e clique em **Começar contagem**. Funciona igual: fica em andamento até finalizar, salva sozinha, conta pelo celular, reabre para editar e congela o saldo na hora em que o produto é contado;
- um total por produto, **sem lote** (fora dos controlados o lote do Trier não acompanha o saldo). A tela mostra 300 por vez e filtra por "só o que falta contar", "só os contados" e "só com diferença"; a impressão traz todos do filtro;
- produtos sem saldo entram só para o celular reconhecer, se forem ativos e tiverem movimento nos últimos 2 anos (rota `/contagem/estoque?grupo=`);
- o módulo precisa ser liberado para cada usuário na tela Usuários, e as regras novas do `firestore.rules` precisam estar publicadas (coleções `contagens_gerais` e `contagem_sessoes`). Se o Firebase recusar a gravação, a tela mostra o motivo, guarda os números no computador e tenta de novo sozinha;
- o motor das duas contagens é o `consultas/js/contagem.js`.

**Criar outro módulo de consulta:** consulta SQL em `ponte/consultas.js` + rota em `ponte/servidor.js`; página `.html` + `.js` em `consultas/` usando `iniciar` e `api` de `consultas/js/comum.js`; item em `CONSULTAS` (mesmo arquivo); módulo em `js/perm.js` com `grupo: 'consultas'` (ele já entra no item do menu).

**Instalar a ponte num computador da farmácia (jeito fácil):** no FarmaRotina, abra **Configurações → Ponte do Trier** e clique em **Baixar instalador da ponte (.zip)**. Extraia em `C:\FarmaRotinaPonte` e dê duplo clique em `ponte\instalar.bat`: ele confere o Node.js, instala as dependências, cria o `config.json` (abre no Bloco de Notas para preencher os dados do banco) e liga o início automático. O zip traz um **LEIA-ME.txt** com o passo a passo, os comandos e o que fazer quando não conecta. A senha do banco não vai no zip.

**Instalar à mão (os mesmos passos, um por um):**
1. Ter o [Node.js](https://nodejs.org) instalado.
2. Copiar a pasta `ponte/` do repositório e, dentro dela, rodar `npm install` uma vez.
3. Criar `C:\FarmaRotinaPonte\config.json` a partir do `ponte/config.exemplo.json` (servidor, banco, usuário e senha). **Esse arquivo nunca vai para o GitHub.** Opcionais: `filial` (padrão 3), `carenciaJuros` (padrão 10 dias), `portaPonte` (padrão 3790).
4. Abrir a ponte de um destes jeitos:
   - **`ponte/iniciar-oculto.vbs` (recomendado):** sem nenhuma janela. Ela reinicia sozinha se cair, e o que ela escreve fica em `ponte/ponte.log`. Para encerrar, use **`ponte/parar.bat`**.
   - **`ponte/iniciar.bat`:** com a janela do CMD aberta, útil para ver erros na hora. Para encerrar, feche a janela.

   Para abrir junto com o Windows: dê duplo clique em **`ponte/inicio-automatico.bat`**, uma vez em cada computador. Ele registra a ponte para abrir sozinha, sem janela e sem a pergunta de segurança do Windows ("Deseja abrir este arquivo?"), e remove o atalho antigo da pasta Inicializar, se houver. Para desligar: `inicio-automatico.bat remover`.
5. No FarmaRotina, liberar os módulos de consulta (ex.: **Crediário**) para quem vai usar (admin já tem).

**Atualização automática (ponte 2.1 ou mais nova, assinada):** cada versão publicada precisa do `ponte/manifesto.json` (versão + SHA-256 de cada arquivo) **assinado** com a chave Ed25519 do dono: rode `node ponte/assinar.js` depois de subir o `VERSAO` e commite o manifesto junto. A chave privada fica em `C:\FarmaRotinaChave\ponte-privada.pem` (fora do repositório e do OneDrive; guarde uma cópia num pendrive); a pública está no `ponte/atualizar.js`. Os computadores só instalam se a assinatura e todos os hashes baterem; depois de trocar, abrem a ponte nova num teste e, se ela não abrir, voltam sozinhos para a versão anterior. A ponte confere no máximo 1 vez por dia (data guardada em `ponte/ultima-verificacao.txt`) se o `main` do GitHub tem um `VERSAO` maior em `ponte/servidor.js`. Se tiver, baixa os .js/.json/LEIA-ME (nunca os .bat/.vbs nem o config.json), confere a sintaxe, guarda a versão atual em `ponte/versao-anterior/`, fecha e o `iniciar.bat` a reabre em 10 segundos. Não roda numa pasta com `.git` (cópia do repositório). Só aceita origem `https://`; dependência nova é instalada sem scripts (`--ignore-scripts`). A origem `localhost` só é aceita pela ponte com `"dev": true` no config.json. Desligar: `"atualizarSozinha": false` no config.json. Atualizar na hora: `node atualizar.js` na pasta da ponte.

**Usuário do banco:** use um usuário só de leitura. No Trier o grupo `consulta` já tem leitura de tudo; no pgAdmin, conectado ao banco do Trier como `postgres`:
```sql
CREATE ROLE farmarotina_leitura LOGIN PASSWORD 'SENHA-FORTE';
GRANT consulta TO farmarotina_leitura;
ALTER ROLE farmarotina_leitura SET default_transaction_read_only = on;
```
Além disso a ponte abre toda conexão em modo somente leitura, só aceita pedidos deste computador (127.0.0.1), só do site do FarmaRotina, e confere o login de quem pede (admin ou o módulo da consulta).

### Pedidos da loja online (página separada, na pasta `loja/`)
Item **Pedidos da loja** no menu → `loja/pedidos.html`, para quem tem o módulo *Pedidos da loja online*. Mostra os pedidos feitos no site da farmácia.
- **Onde ficam os dados:** no banco do site (Supabase), não no Firebase. O FarmaRotina só lê os pedidos e muda a situação; nada é copiado.
- **Conectar à loja:** na primeira vez em cada aparelho, a página pede o e-mail e a senha de uma **conta do site com acesso de equipe** (a mesma do painel `/admin/` do site; o acesso é dado pelo `run-equipe.ps1` do repositório do site). A conexão fica guardada no aparelho até alguém clicar em **Desconectar**. Pode ser uma conta só para a farmácia toda ou uma por pessoa.
- **Fila:** filtros Em aberto, Recebidos, Em separação, Saiu / pronto, Entregues e Cancelados, com a contagem de cada um. Atualiza sozinha a cada minuto.
- **Pedido:** itens para separar (com o selo *receita* nos de prescrição), cliente, entrega, pagamento e histórico. Botões para avançar a situação (Iniciar separação → Saiu para entrega ou Pronto para retirada → Entregue, ou Cancelar), **Imprimir separação** e **WhatsApp do cliente**.
- **Na tela inicial:** cada pedido em aberto vira um cartão na **Agenda** (etiqueta *Pedido novo* enquanto ninguém começou a separar; amarelo no dia, vermelho a partir do dia seguinte) e sai dela quando é entregue ou cancelado. **Clicar no cartão abre uma janela com o pedido** (itens, cliente, entrega e os botões para avançar a situação), sem sair da tela inicial; para imprimir, a janela tem o link para a página do pedido. Há também o aviso "Há N pedidos novos da loja online para separar" e o número *Pedidos da loja*.
- **Aviso de pedido novo:** com o FarmaRotina aberto, ele confere a loja a cada minuto e mostra um aviso na tela; com as notificações ativadas em Configurações, avisa também pelo sistema (Windows ou celular). Com o app fechado não avisa.
- O endereço e a chave pública da loja ficam em `LOJA_URL` e `LOJA_CHAVE` no `js/config.js` (a chave é pública, como a do Firebase; quem protege os pedidos são as regras do banco da loja).

### Configurações (cada usuário a sua)
- **Menu lateral do jeito de cada um:**
  - No computador, o botão de ajustes **Organizar o menu** (ao lado do nome do app) permite arrastar os itens e esconder com o olho.
  - No celular, use **Configurações**, com arrastar ou setas ↑↓.
  - Esconder um item só tira do menu; o acesso continua.
- **Barra de atalhos do celular:** escolha os 3 botões de baixo.
- **Atalhos da tela inicial:** escolha quais botões de "Novo…" aparecem.
- **Ocultar métricas:** esconde os números do topo da tela inicial (avisos e Agenda continuam).
- **Restaurar padrão** desfaz tudo.
- As preferências ficam salvas na conta da pessoa (vale no celular e no computador). Módulos liberados depois aparecem sozinhos no fim do menu.

### Usuários e permissões
- **Novos cadastros** chegam como pendentes. O admin libera o acesso e marca os módulos de cada pessoa, com os atalhos de perfil *Farmacêutico* e *Atendente*.
- **Administrador** tem acesso a todos os módulos, inclusive os criados depois, sem precisar marcar nada.
- **Editar** nome e e-mail de contato. O e-mail de login só a própria pessoa troca.
- **Excluir usuário:**
  - A pessoa perde o acesso na hora e vê a tela "Acesso removido".
  - Os registros que ela fez são mantidos.
  - Quem foi removido fica numa lista própria e pode ser **restaurado**.
  - A conta de login continua no Firebase. Para apagá-la de vez, use *Authentication → Usuários* no console.

---

## 1. Testar agora (modo demonstração)

Enquanto o `js/config.js` estiver sem `projectId`, o app roda com dados de exemplo salvos só no navegador. Na tela inicial é possível entrar como administrador, farmacêutico ou atendente.

Para rodar localmente, abra um terminal na pasta do projeto e rode um destes comandos:

```bash
python -m http.server 8080
```

ou

```bash
npx serve .
```

Depois acesse http://localhost:8080. Abrir o `index.html` direto com duplo clique não funciona, porque os módulos JavaScript precisam de um servidor.

## 2. Criar o projeto no Firebase

1. Em https://console.firebase.google.com, clique em **Adicionar projeto** (o Google Analytics é opcional).
2. **Authentication** → Começar → Método de login → ative **E-mail/senha**.
3. **Firestore Database** → Criar banco de dados → escolha o local `southamerica-east1` (São Paulo) → modo de **produção**.
4. **Firestore → Regras:** apague o conteúdo, cole o arquivo [`firestore.rules`](firestore.rules) e clique em **Publicar**.
5. **Configurações do projeto** (engrenagem) → **Seus apps** → ícone `</>` (Web) → registre o app → copie o objeto `firebaseConfig` para o arquivo [`js/config.js`](js/config.js).

> A `apiKey` do Firebase não é secreta e pode ir para o GitHub. Quem protege os dados são as **regras** do passo 4.

> ⚠️ **Sempre que o `firestore.rules` mudar** (por exemplo, quando um módulo novo é criado), publique-o de novo no console. Sem isso, o Firebase recusa as gravações do módulo novo, até para o administrador, e o app mostra um aviso pedindo para conferir as regras.

## 3. Criar o primeiro administrador

1. Abra o app, vá em **Criar conta** e cadastre-se. Você vai ver a tela "Aguardando aprovação".
2. No console: **Firestore → Dados → `usuarios` →** o documento com o seu e-mail.
3. Altere `papel` para `admin` e `ativo` para `true`.
4. Recarregue o app. A partir daí, você aprova os demais usuários em **Usuários**, dentro do próprio app.

## 4. Publicar no GitHub Pages

O repositório é `henriquecoan-code/farmarotina`. Para publicar uma atualização:

```bash
git add .
git commit -m "descrição da mudança"
git push
```

Na primeira vez: no GitHub, abra **Settings → Pages → Source:** `Deploy from a branch` → `main` / `(root)` → Save. Depois, no Firebase, vá em **Authentication → Configurações → Domínios autorizados → Adicionar** o domínio `henriquecoan-code.github.io`.

Depois de cada push, o site atualiza em 1 ou 2 minutos. O app confere se há versão nova ao abrir, então a equipe recebe a atualização sem precisar limpar o cache.

**Instalar como app:** no celular, abra o link no Chrome e toque em ⋮ → *Adicionar à tela inicial* (no iPhone, use o Safari → Compartilhar → *Adicionar à Tela de Início*). No computador, clique no ícone de instalar na barra de endereço do Chrome ou do Edge.

## Configurações rápidas

| O quê | Onde |
|---|---|
| Nome da farmácia nas mensagens de WhatsApp | `NOME_FARMACIA` em [`js/config.js`](js/config.js) |
| Faixas de temperatura e umidade | `FAIXAS` e `UMIDADE_MAX` em [`js/modulos/temperatura.js`](js/modulos/temperatura.js) |
| Alertas de pressão, glicemia e SpO2 | [`js/modulos/saude.js`](js/modulos/saude.js) |
| Intervalos de repetição das aplicações | `INTERVALOS` em [`js/modulos/saude.js`](js/modulos/saude.js) |
| Textos das mensagens de WhatsApp | [`js/agenda.js`](js/agenda.js) (clientes) e [`js/modulos/trocas.js`](js/modulos/trocas.js) (farmácias) |
| Dias mostrados na Agenda da tela inicial | `DIAS_AGENDA` em [`js/paginas/inicio.js`](js/paginas/inicio.js) |

## Permissões

| Módulo | Quem acessa |
|---|---|
| Clientes | quem tem *clientes*; *saúde* e *atendimento* podem buscar clientes |
| Saúde (aferições + injetáveis) | quem tem *saúde* |
| Temperatura, Atendimento, Anotações, Fornecedores | quem tem o módulo |
| Trocas e Farmácias parceiras | quem tem *trocas* |
| Rotinas | quem tem *rotinas* (não vem no perfil Atendente) |
| Pedido de compras, Histórico de vendas | quem tem o módulo (vêm no perfil Farmacêutico, não no Atendente) |
| Consultas Trier: Crediário, Produtos, Orçamento, Controlados | quem tem o módulo (Controlados vem no perfil Farmacêutico) |
| Pedidos da loja online | quem tem o módulo *e* está conectado à loja no aparelho (vem nos perfis Farmacêutico e Atendente) |
| POPs | todos com o módulo leem; só o admin cria e edita |
| Excluir qualquer registro ou anexo | só o admin |
| Usuários | só o admin |
| Configurações (preferências do próprio menu) | cada usuário ativo, só as suas |

Os perfis "Farmacêutico" e "Atendente" na tela de Usuários são só atalhos que marcam os módulos. Ajuste como preferir. Usuários antigos não ganham módulos novos automaticamente: marque-os na tela de Usuários.

## Anexos

Para continuar no plano gratuito, os anexos ficam no próprio Firestore. As fotos são **comprimidas automaticamente** (em geral, de 3 a 8 MB para 200 a 600 KB), e PDFs são aceitos até cerca de 650 KB. Se um dia precisar de arquivos maiores, dá para migrar para o Firebase Storage (plano Blaze) alterando só o `js/anexos.js` e os backends.

## Valores de referência e legislação

- **Alertas:** os alertas de aferição (pressão ≥ 140/90, glicemia de jejum ≥ 100, SpO2 < 95 etc.) e as faixas de temperatura (geladeira de 2 a 8 °C, ambiente de 15 a 30 °C) são referências gerais. **Revise com o farmacêutico responsável.**
- **Injetáveis:** a RDC 44/2009 da Anvisa exige o registro do serviço farmacêutico e a receita para medicamentos sob prescrição. Por isso o app marca lote, validade e receita como recomendados. Confirme as exigências com a vigilância sanitária local.

## Estrutura

```
index.html, manifest.webmanifest, sw.js   → PWA (o sw.js sempre busca a versão nova)
css/styles.css                            → visual (claro/escuro, celular/desktop)
js/config.js                              → Firebase e nome da farmácia
js/db.js                                  → escolhe backend Firebase ou demonstração
js/backend-firebase.js / backend-demo.js  → acesso aos dados
js/modulos/*.js                           → campos, alertas e comportamento de cada módulo
js/form.js                                → formulários gerados a partir dos módulos
js/agenda.js                              → agenda, cores de prazo e mensagens de WhatsApp
js/anexos.js, js/export.js                → anexos, CSV e impressão
js/paginas/*.js                           → telas
js/subsite.js                             → cabeçalho e login das páginas separadas (compras/ e consultas/)
compras/                                  → Pedido de compras e Histórico de vendas
js/loja.js                                → pedidos da loja online (Supabase do site): login da loja, fila, status e aviso de pedido novo
consultas/                                → Consultas Trier (consulta.html + um .html por módulo, ex.: crediario.html)
loja/                                     → Pedidos da loja online (pedidos.html)
ponte/                                    → programa local que lê o banco do Trier (Node, somente leitura)
firestore.rules                           → segurança
```

**Para adicionar um campo**, inclua uma linha em `campos` no arquivo do módulo. **Para criar um módulo novo**, crie o schema, adicione-o em `js/modulos/index.js` e em `js/perm.js` (`MODULOS`) e crie o bloco correspondente no `firestore.rules`.

Opções que um módulo pode usar (veja os exemplos em `js/modulos/`):

| Opção | Para quê | Exemplo |
|---|---|---|
| `obrig`, `se`, `padrao`, `ajuda`, `lg` | campo obrigatório, condicional, valor inicial, dica e largura | todos |
| `lista: true` | mostra as opções como lista suspensa | tipo da troca |
| `tipo: 'ref'` + `preencher` | busca em outro cadastro e copia dados dele | cliente, farmácia parceira |
| `tipo: 'secao'`, `rotLongo` | título separando grupos de campos; rótulo completo no detalhe e no CSV | temperatura |
| `normalizar`, `renderLista` | converte registros antigos; desenha a lista do seu jeito | temperatura |
| `painel` (com `abaixoDoTitulo`, `usaPeriodo`), `historico` | cartões de clientes acima da lista; folha e mensagem do histórico do cliente | aferições, injetáveis |
| `impressaoRegistro` | botão de impressão na página do registro | injetáveis (declaração) |
| `porMes`, `impressaoMes` | a lista mostra um mês por vez (setas no lugar de De/Até); impressão própria do mês | temperatura |
| `detalheExtra` | conteúdo extra na página do registro | histórico da rotina |
| `calcular` | campos preenchidos sozinhos (até o usuário alterar) | próxima aplicação, prazo |
| `agenda` | seção de agendadas na lista | injetáveis |
| `aposCriar` | depois de salvar, abre outra tela (devolve `{ hash, msg }`) | — |
| `novos` | vários botões coloridos de "novo" | trocas |
| `etiqueta` | etiqueta colorida na linha da lista | tipo da troca |
| `acaoRapida` | botão de ação direto na lista, no registro e na Agenda | concluir troca, resolver lembrete, rotina feita |
| `links`, `menu: false`, `voltar` | botões extras e telas fora do menu lateral | farmácias parceiras |

## Histórico de mudanças

- **Primeira versão:**
  - módulos de saúde, temperatura, clientes, atendimento, notas, fornecedores e POPs;
  - anexos com compressão;
  - permissões por módulo;
  - modo offline;
  - exportação CSV e impressão.
- **Notas → Anotações gerais**, com categoria e lembrete.
- **Fornecedores:** horário limite do pedido e prazo de entrega.
- **Injetáveis:**
  - só o cliente obrigatório;
  - aplicações recorrentes com seção Agendadas;
  - WhatsApp com mensagens prontas;
  - botão Registrar próxima dose.
- **Mensagens:** com o nome da Farmácia São Benedito e sem o nome do medicamento.
- **Usuários:** editar nome e e-mail, excluir e restaurar.
- **Correção de cache:** o app sempre carrega a versão mais nova depois de uma atualização.
- **Agenda na tela inicial** com tudo que tem prazo.
- **Temperatura:** registro em sequência da geladeira e do ambiente.
- **Novo módulo Trocas entre farmácias**, com cadastro de farmácias parceiras.
- **Trocas:**
  - quatro botões coloridos por tipo;
  - só farmácia e produto obrigatórios;
  - botão Concluir com data e hora da conclusão.
- **Tela de Usuários:** deixa claro que o administrador tem acesso total.
- **Erro de permissão:** a mensagem orienta o admin a publicar as regras do Firebase.
- **Temperatura:** geladeira e ambiente num registro só, com lista em mini tabelas por dia.
- **Agendadas:** o botão Registrar dá baixa na aplicação direto, sem abrir o formulário.
- **Novo módulo Rotinas**, com botão Feito, histórico e as rotinas na Agenda.
- **Anotações:** botão Resolvido também na lista de anotações.
- **Configurações:** menu lateral personalizável por usuário (arrastar no computador; tela de Configurações no celular), barra do celular e atalhos da tela inicial.
- **Compras:** Pedido de compras e Histórico de vendas, trazidos do sistema em Python para páginas do site (sem servidor), com os dados no Firebase.
- **Consultas Trier** (página separada `consultas/consulta.html`): módulos **Crediário** e **Produtos**. Crediário — o que o cliente tem em aberto, conferência dos recebimentos e clientes em atraso, lendo o banco do Trier pela ponte local (`ponte/`), sem guardar nada na nuvem.
- **DRE** (Consultas Trier, só administradores): resultado por competência e fluxo de caixa lado a lado, visão do ano, classificação das despesas por fornecedor ou descrição e lançamentos manuais (ponte 1.4, rota `/dre`).
- **DRE → Painel:** aba com indicadores e gráficos dos últimos 6 ou 12 meses.
- **DRE → Receita recebida:** a receita passa a ser à vista + crediário recebido (com a opção de ver a vendida), e o crediário ganhou um quadro com o que está a vencer e em atraso (ponte 2.6).
- **Crediário → Histórico:** aba com as compras do cliente no período, à vista e no crediário (ponte 2.7, rota `/clientes/:id/compras`).
- **Controlados** (Consultas Trier): conferência do movimento dos controlados como o Rel_0187 do Trier, com conferido e anotação em cada movimento, e contagem do estoque por lote (ponte 2.0, rotas `/controlados` e `/controlados/estoque`).
- **Pedidos da loja online** (página separada `loja/pedidos.html`): fila e página do pedido lendo o banco do site, pedidos em aberto na Agenda e aviso de pedido novo.
