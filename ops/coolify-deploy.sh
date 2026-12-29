#!/usr/bin/env bash
# Publica um commit já validado na aplicação Docker Compose de produção do Coolify.
# Uso: coolify-deploy.sh <sha-40> <ref>
# Ambiente: COOLIFY_URL (sem barra final), COOLIFY_API_TOKEN, COOLIFY_APP_UUID, SITE_HEALTH_URL.
# Opcionais (testes): DEPLOY_TIMEOUT (segundos, padrão 3600), READY_TIMEOUT (padrão 120), POLL_INTERVAL (padrão 10).
# Nunca imprime segredos: os valores das variáveis do Coolify não saem do jq.
set -euo pipefail

sha="${1:-}"
ref="${2:-}"
deploy_timeout="${DEPLOY_TIMEOUT:-3600}"
ready_timeout="${READY_TIMEOUT:-120}"
poll="${POLL_INTERVAL:-10}"

if [[ ! "${sha}" =~ ^[0-9a-f]{40}$ ]] || [ -z "${ref}" ]; then
  echo "Uso: coolify-deploy.sh <sha de 40 caracteres> <ref>."
  exit 1
fi
for name in COOLIFY_URL COOLIFY_API_TOKEN COOLIFY_APP_UUID SITE_HEALTH_URL; do
  if [ -z "${!name:-}" ]; then
    echo "O segredo ${name} precisa estar configurado no ambiente production."
    exit 1
  fi
done

api() {
  local method="$1" path="$2" body="${3:-}"
  local args=(-fsS --max-time 30 -X "${method}" -H "Authorization: Bearer ${COOLIFY_API_TOKEN}" -H 'Accept: application/json')
  if [ -n "${body}" ]; then
    args+=(-H 'Content-Type: application/json' --data "${body}")
  fi
  curl "${args[@]}" "${COOLIFY_URL}/api/v1${path}"
}

set_commit() {
  api PATCH "/applications/${COOLIFY_APP_UUID}" "$(jq -cn --arg sha "$1" '{git_commit_sha: $sha}')" >/dev/null
}

# Dispara o deploy e espera o Coolify terminar. Saída 0: finished. Saída 1: falhou ou estourou o tempo.
run_deployment() {
  local deployment status deadline
  deployment=$(api POST "/deploy?uuid=${COOLIFY_APP_UUID}&force=false" | jq -r '.deployments[0].deployment_uuid // empty')
  if [ -z "${deployment}" ]; then
    echo "O Coolify não devolveu o identificador do deploy."
    return 1
  fi
  echo "Deploy ${deployment} iniciado no Coolify."
  deadline=$((SECONDS + deploy_timeout))
  while [ "${SECONDS}" -lt "${deadline}" ]; do
    status=$(api GET "/deployments/${deployment}" | jq -r '.status // empty' || true)
    case "${status}" in
      finished) return 0 ;;
      failed|cancelled-by-user|cancelled) echo "O deploy terminou com status ${status}."; return 1 ;;
    esac
    sleep "${poll}"
  done
  echo "O deploy não terminou em ${deploy_timeout}s."
  return 1
}

service_logs() {
  api GET "/applications/${COOLIFY_APP_UUID}/logs?service_name=$1&lines=${2:-200}" | jq -r '.logs // empty'
}

wait_ready() {
  local deadline bot_ok site_ok code
  deadline=$((SECONDS + ready_timeout))
  while [ "${SECONDS}" -lt "${deadline}" ]; do
    bot_ok=0
    site_ok=0
    if service_logs bot 500 2>/dev/null | grep -F -q 'Bot pronto'; then
      bot_ok=1
    fi
    code=$(curl -fsS --max-time 10 -o /dev/null -w '%{http_code}' "${SITE_HEALTH_URL}" || true)
    if [ "${code}" = "200" ]; then
      site_ok=1
    fi
    if [ "${bot_ok}" -eq 1 ] && [ "${site_ok}" -eq 1 ]; then
      return 0
    fi
    sleep "${poll}"
  done
  return 1
}

app=$(api GET "/applications/${COOLIFY_APP_UUID}")
if [ "$(jq -r '.build_pack // empty' <<<"${app}")" != "dockercompose" ]; then
  echo "COOLIFY_APP_UUID não aponta para uma aplicação Docker Compose. Nada foi alterado."
  exit 1
fi
prev=$(jq -r '.git_commit_sha // empty' <<<"${app}")
# Só um SHA fixo serve de restauração: "HEAD" ou vazio voltaria para a ponta da branch, não para o que estava no ar.
if [[ ! "${prev}" =~ ^[0-9a-f]{40}$ ]]; then
  prev=""
fi

# Os segredos de runtime precisam existir com valor no recurso antes de qualquer mudança. Só nomes são impressos.
missing=$(api GET "/applications/${COOLIFY_APP_UUID}/envs" | jq -r '
  [ .[] | select((.value // "") | gsub("\\s"; "") | length > 0) | .key ] as $present
  | [ "SITE_DATABASE_URL", "DATABASE_URL" ] - $present | join(", ")')
if [ -n "${missing}" ]; then
  echo "Segredos ausentes ou vazios no Coolify: ${missing}. Os contêineres em execução não foram alterados."
  exit 1
fi

set_commit "${sha}"
if ! run_deployment; then
  # Falha de build ou de migration acontece antes de recriar bot e site: só o commit fixado volta.
  if [ -n "${prev}" ]; then set_commit "${prev}"; fi
  echo "A publicação falhou antes da ativação. Os contêineres anteriores continuam no ar."
  exit 1
fi

if ! wait_ready; then
  echo "A publicação não ficou saudável em ${ready_timeout}s. Restaurando o commit anterior."
  service_logs site 100 || echo "Não foi possível ler os logs do site."
  service_logs bot 100 || echo "Não foi possível ler os logs do bot."
  if [ -n "${prev}" ] && [ "${prev}" != "${sha}" ]; then
    set_commit "${prev}"
    run_deployment || echo "O deploy de restauração também falhou."
  fi
  exit 1
fi

printf 'KURUTTINA_DEPLOYED_REF=%s\n' "${ref}"
printf 'KURUTTINA_DEPLOYED_COMMIT=%s\n' "${sha}"
