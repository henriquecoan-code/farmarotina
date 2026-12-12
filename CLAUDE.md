# FarmaRotina

## Visão geral do código

App (PWA) da Farmácia São Benedito para rotinas, registros de saúde, trocas, POPs e consultas ao sistema da farmácia (Trier). HTML/CSS/JS puros, sem build, publicado no GitHub Pages, com dados no Firebase. As consultas ao Trier passam por uma ponte Node local, somente leitura.

**Stack:** módulos ES sem bundler, Firebase Auth + Firestore (SDK por CDN), Chart.js e SheetJS por CDN, Node + `pg` na ponte.
**Estrutura:**
- `js/`: app principal; um schema por módulo em `js/modulos/`, telas genéricas em `js/paginas/`.
- `consultas/`: páginas que leem o Trier pela ponte.
- `compras/`: código do pedido e do histórico de vendas (as páginas ficam em `consultas/pedido.html` e `consultas/historico.html`).
- `ponte/`: servidor local do Trier.
- `firestore.rules`: segurança.

Para a arquitetura detalhada, veja [docs/CODEBASE_MAP.md](docs/CODEBASE_MAP.md).

## Cuidados

- O repositório é **público**: nunca commitar senhas (`C:\FarmaRotinaPonte\config.json`, `ponte/config.exemplo.json` só com exemplos) nem relatórios, `.db` ou `.json` com dados de vendas ou de clientes.
- Depois de mudar o `firestore.rules`, ele precisa ser **publicado à mão** no console do Firebase.
- Depois de mudar a `ponte/`, subir o `VERSAO` em `ponte/servidor.js` e rodar `node ponte/assinar.js` (no PC do dono, com a chave privada em `C:\FarmaRotinaChave`, que nunca vai para o repositório); commitar o `ponte/manifesto.json` junto. Sem manifesto assinado e com os hashes certos, os computadores recusam a atualização. Desde a 2.0 os computadores da farmácia se atualizam sozinhos (`ponte/atualizar.js`) quando o `VERSAO` maior chega ao `main`; arquivo novo na ponte entra na lista `ARQUIVOS` de `atualizar.js` e em `js/ponte-zip.js`.
- Para testar sem tocar nos dados reais: uma cópia com `projectId` vazio em `js/config.js` entra em modo demonstração.
