-- JIT desligado nas roles de runtime. As consultas do bot e do site são pequenas e têm timeout de 5 s. Numa tabela
-- ainda sem estatísticas (banco recém-migrado), o planejador superestima as linhas, passa do custo que liga o JIT, e a
-- primeira compilação na conexão (carregar o LLVM) pode passar desses 5 s. No CI isso fazia a primeira consulta do
-- teste de integração levar de 0,5 a mais de 5 s.
ALTER ROLE kuruttina_bot SET jit = off;
ALTER ROLE kuruttina_site SET jit = off;
