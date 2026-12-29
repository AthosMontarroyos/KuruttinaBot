# Inventário dos túneis Cloudflare

> **Domínio atual:** a Home e o `/healthz` de produção são servidos em `kuruttina.kurutta.dev`, e o túnel de produção aponta só para esse domínio. As seções abaixo são histórico datado e citam o domínio antigo `kuruttina.athosmontarroyos.com` de propósito; não as use como estado atual. Desenvolvimento não tem domínio público nem túnel: a Home de dev fica só no loopback, na máquina local ou na VPS.

## Histórico de setembro de 2026

Foi configurado o túnel `kuruttina-production` (`b1460ee3-03f7-49e7-a35c-12d6a6f07ba7`), com o CNAME `kuruttina.athosmontarroyos.com`. Um túnel de development também existiu, mas foi descartado: desenvolvimento ficou só local. Na época a origem registrada era `http://localhost:3666`. Os launchers locais e a validação do manifesto de túneis foram aposentados. A configuração remota permanece fora deste repositório. Veja o [registro de ferramentas aposentadas](tooling-retirement.md). Não reative esses launchers.

## Conferido em 14 de outubro de 2026

Consulta à API da Cloudflare, na conta do domínio `athosmontarroyos.com`:

- O CNAME `kuruttina.athosmontarroyos.com` continua proxied e aponta para `b1460ee3-03f7-49e7-a35c-12d6a6f07ba7.cfargotunnel.com`. Ele não foi alterado.
- O túnel `kuruttina-production` usa configuração remota. A regra de `kuruttina.athosmontarroyos.com` passou de `http://localhost:3666` para `http://127.0.0.1:3666`. A regra final `http_status:404` e `warp-routing` desativado foram preservados. A versão da configuração ficou em 2.
- Não havia conector ativo antes nem depois da alteração. O túnel permanece `inactive`.

O bot não usa o túnel. A porta HTTP não deve ser aberta para acesso externo direto. Token e credenciais do conector ficam no serviço `cloudflared`, fora dos processos Node.

## Estado em dezembro de 2026

O conector `cloudflared` roda no host da VPS para o túnel `kuruttina-production`, com configuração remota, e publica `kuruttina.kurutta.dev` em `http://127.0.0.1:3666`. Em 13 de dezembro de 2026 a publicação conferiu `https://kuruttina.kurutta.dev/healthz` com 200. O token do conector fica só no host, fora do repositório e dos contêineres.

## Troca para a Hostinger — dezembro de 2026

`kuruttina.kurutta.dev` sai do túnel `kuruttina-production`: o hostname passa a ser registro A para a VPS Hostinger, com proxy da Cloudflare, e o proxy do Coolify publica o serviço `site` ([ADR](../decisions/vps-hostinger-coolify.md)). A regra do hostname é removida do túnel na troca. O túnel continua na Contabo para `dev-kuruttina.kurutta.dev` (atrás do Cloudflare Access) até a migração do desenvolvimento.
