# Grupos de cargos são administrados só pelo site

## Contexto

O servidor precisa agrupar cargos já existentes para oferecê-los juntos. Um grupo não é um cargo do Discord: não cria, não renomeia e não concede nenhum cargo por si só. Ele é um metadado do app, guardado no banco, com nome e a lista ordenada de cargos do próprio servidor.

## Decisão

Aprovada pelo responsável em 30 de outubro de 2026: grupos de cargos são **criados, editados e apagados exclusivamente pelo painel do site**, pelo administrador do servidor. Não existe comando de Discord, slash ou `k!`, para essa administração, no mesmo padrão de [configuração de templates exclusiva do site](site-owns-template-config.md).

O bot apenas lê os grupos. A role `kuruttina_bot` tem `SELECT` nas tabelas `bot_private.role_groups` e `bot_private.role_group_roles`, com RLS por servidor, e nenhum grant de escrita.

Quem administra o servidor é quem passa na autorização do painel (dono, Administrador ou Gerenciar servidor), a mesma regra usada pelos templates.

## Impacto

- Tabelas: `bot_private.role_groups` e `bot_private.role_group_roles`, na migration `packages/database/migrations/20261030120000_role_groups.sql`. A FK composta garante que o cargo fica no mesmo servidor do grupo.
- Limites: 25 grupos por servidor (trigger, código `KT006`) e 25 cargos por grupo (`position` entre 0 e 24, com `UNIQUE (group_id, position)`). O limite de 25 segue o máximo de opções de um seletor do Discord.
- Os cargos enviados são conferidos na lista do Discord do servidor: precisam existir e não podem ser gerenciados (bots e integrações).
- A migration foi aplicada no projeto Supabase de development em 30 de outubro de 2026. Na migração para a VPS, em 13 de dezembro de 2026, a conferência de migrations não mostrou diferença entre development e production.
- A API está em `apps/site/server/role-groups.ts` e a aba **Cargos** do painel em `apps/site/src/app/dashboard/[serverId]/role-groups/`.

## Exceção: importação de cargos pré-prontos

Aprovada em 14 de dezembro de 2026 ([cargos pré-prontos](role-presets.md)): o bot não ganha escrita direta nas tabelas de grupos nem de categorias; a única exceção ao “bot só lê” é `bot_private.finish_role_preset_import(pedido)`, função `SECURITY DEFINER` de `kuruttina_owner`, que só opera sobre um pedido em processamento do próprio servidor.

## Categorias dos grupos

Aprovadas pelo responsável em 14 de dezembro de 2026: uma categoria é só uma **pasta organizadora** do painel (`bot_private.role_group_categories`, migration `20261214140000_role_group_categories.sql`), no mesmo padrão das pastas de templates. Cada grupo fica em no máximo uma categoria (`role_groups.category_id`, do mesmo servidor, garantido por trigger `KT010`) ou sem categoria. Limite de 25 categorias por servidor (trigger `KT009`), ordem manual (`position`) e, ao apagar uma categoria, os grupos dela ficam sem categoria. Só o site administra; o bot não recebe grant na tabela. A API está em `apps/site/server/role-groups.ts` (`/api/guilds/:guildId/role-group-categories`). A interface está na aba **Cargos** (`role-groups/categories.tsx` e `view.tsx`), seguindo o design aprovado em 14 de dezembro de 2026.

## Condição de revisão

Reavaliar se um comando de Discord for pedido para consultar ou montar grupos, ou se o bot passar a usar os grupos em mensagens com botões e menus. O bot já lê os grupos nas funções de cargo dos botões e menus e no [menu de cargos por categoria](role-menu.md), sempre sem escrita.
