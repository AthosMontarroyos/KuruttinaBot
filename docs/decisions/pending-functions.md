# Funções pendentes de Components

## Contexto

Exportar um modelo com seus Components para outro servidor não pode levar o que é do servidor de origem (cargos, canais, grupos e categorias de cargos, tipos de ticket, modelos citados por nome). Até a versão 0.4.0 toda função precisava estar completa para ser salva, então não existia como manter um botão ou menu no modelo sem configurá-lo. O plano de exportação está em [mensagens: exportar e importar](../project/message-editor.md).

## Decisão

Status — 21 de dezembro de 2026: implementada na PR de função pendente; a exportação e a importação vêm em outra PR.

- **Pendente é um estado da função, não do Component.** O `config` da função leva `pending: true` e só os valores que já valem (por exemplo `ephemeral`). A marca vive no JSON do `config`, sem coluna nova nem migration; o banco já aceita objeto livre de até 4 KB.
- **O servidor decide o estado.** `validateFunctions` (`packages/message-templates/custom-functions.js`) aceita função incompleta somente com `pending: true`, descarta o que não é válido e remove a marca quando o tipo já tem tudo o que exige. Sem a marca, função incompleta continua sendo recusada. `settleFunction` aplica a mesma regra no editor.
- **O bot não executa Component com função pendente nem Component sem funções.** Nenhuma função do clique roda, nem as completas, porque rodar só parte de um fluxo com passo faltando seria pior; quem clicou recebe um aviso que só ele vê (emoji `settings`). Antes, o clique em Component vazio não respondia e o Discord mostrava "Esta interação falhou".
- **Painel.** O editor deixa de bloquear o Salvar por função incompleta: ela é salva como pendente e o aviso explica isso. A lista de Components mostra "Precisa configurar" nos que têm função pendente (`pending` em `customActions.list`).
- **Referências conferidas.** O que a função pendente já tem (um grupo de cargos, um modelo) segue passando pela conferência de existência e de cargo perigoso.
