#!/usr/bin/env bash
# Publica um commit já validado nos três recursos Docker Compose de produção do Coolify:
# kuruttina-migrate (roda e termina), depois kuruttina-site e kuruttina-bot.
# Uso: coolify-deploy.sh <sha-40> <ref>
# Ambiente: COOLIFY_URL (sem barra final), COOLIFY_API_TOKEN, COOLIFY_MIGRATE_UUID, COOLIFY_BOT_UUID,
# COOLIFY_SITE_UUID e SITE_HEALTH_URL.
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
for name in COOLIFY_URL COOLIFY_API_TOKEN COOLIFY_MIGRATE_UUID COOLIFY_BOT_UUID COOLIFY_SITE_UUID SITE_HEALTH_URL; do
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
  api PATCH "/applications/$1" "$(jq -cn --arg sha "$2" '{git_commit_sha: $sha}')" >/dev/null
}

# Dispara o deploy de um recurso e espera o Coolify terminar. Saída 0: finished. Saída 1: falhou ou estourou o tempo.
# Coolify 4.7: o disparo é POST.
run_deployment() {
  local uuid="$1" label="$2" deployment status deadline
  deployment=$(api POST "/deploy?uuid=${uuid}&force=false" | jq -r '.deployments[0].deployment_uuid // empty')
  if [ -z "${deployment}" ]; then
    echo "O Coolify não devolveu o identificador do deploy de ${label}."
    return 1
  fi
  echo "Deploy de ${label} (${deployment}) iniciado no Coolify."
  deadline=$((SECONDS + deploy_timeout))
  while [ "${SECONDS}" -lt "${deadline}" ]; do
    status=$(api GET "/deployments/${deployment}" | jq -r '.status // empty' || true)
    case "${status}" in
      finished) return 0 ;;
      failed|cancelled-by-user|cancelled) echo "O deploy de ${label} terminou com status ${status}."; return 1 ;;
    esac
    sleep "${poll}"
  done
  echo "O deploy de ${label} não terminou em ${deploy_timeout}s."
  return 1
}

service_logs() {
  api GET "/applications/$1/logs?service_name=$2&lines=${3:-200}" | jq -r '.logs // empty'
}

wait_ready() {
  local deadline bot_ok site_ok code
  deadline=$((SECONDS + ready_timeout))
  while [ "${SECONDS}" -lt "${deadline}" ]; do
    bot_ok=0
    site_ok=0
    if service_logs "${COOLIFY_BOT_UUID}" bot 500 2>/dev/null | grep -F -q 'Bot pronto'; then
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

# Só um SHA fixo serve de restauração: "HEAD" ou vazio voltaria para a ponta da branch, não para o que estava no ar.
current_commit() {
  local value
  value=$(jq -r '.git_commit_sha // empty' <<<"$1")
  if [[ "${value}" =~ ^[0-9a-f]{40}$ ]]; then printf '%s' "${value}"; fi
}

declare -A prev
for res in migrate bot site; do
  var="COOLIFY_${res^^}_UUID"
  app=$(api GET "/applications/${!var}")
  if [ "$(jq -r '.build_pack // empty' <<<"${app}")" != "dockercompose" ]; then
    echo "${var} não aponta para uma aplicação Docker Compose. Nada foi alterado."
    exit 1
  fi
  prev[${res}]=$(current_commit "${app}")
done

# Os segredos de runtime precisam existir com valor no recurso de cada serviço. Só nomes são impressos.
missing_in() {
  api GET "/applications/$1/envs" | jq -r --arg want "$2" '
    [ .[] | select((.value // "") | gsub("\\s"; "") | length > 0) | .key ] as $present
    | ($want | split(",")) - $present | join(", ")'
}
missing=""
for check in "${COOLIFY_BOT_UUID}:DATABASE_URL:bot" "${COOLIFY_SITE_UUID}:SITE_DATABASE_URL:site"; do
  IFS=: read -r uuid names label <<<"${check}"
  absent=$(missing_in "${uuid}" "${names}")
  if [ -n "${absent}" ]; then missing="${missing:+${missing}; }${label}: ${absent}"; fi
done
if [ -n "${missing}" ]; then
  echo "Segredos ausentes ou vazios no Coolify (${missing}). Os contêineres em execução não foram alterados."
  exit 1
fi

restore_commits() {
  for res in "$@"; do
    local var="COOLIFY_${res^^}_UUID"
    if [ -n "${prev[${res}]}" ]; then set_commit "${!var}" "${prev[${res}]}"; fi
  done
}

for res in migrate bot site; do
  var="COOLIFY_${res^^}_UUID"
  set_commit "${!var}" "${sha}"
done

# A migration roda antes de tudo. Falha nela, ou no build dela, não toca em site nem bot.
if ! run_deployment "${COOLIFY_MIGRATE_UUID}" migration; then
  restore_commits migrate bot site
  echo "A migration falhou. Site e bot anteriores continuam no ar."
  exit 1
fi

activated=1
attempted=(site)
run_deployment "${COOLIFY_SITE_UUID}" site || activated=0
if [ "${activated}" -eq 1 ]; then
  attempted+=(bot)
  run_deployment "${COOLIFY_BOT_UUID}" bot || activated=0
fi

if [ "${activated}" -eq 1 ] && wait_ready; then
  printf 'KURUTTINA_DEPLOYED_REF=%s\n' "${ref}"
  printf 'KURUTTINA_DEPLOYED_COMMIT=%s\n' "${sha}"
  exit 0
fi

echo "A publicação não ficou saudável. Restaurando o commit anterior de site e bot."
service_logs "${COOLIFY_SITE_UUID}" site 100 || echo "Não foi possível ler os logs do site."
service_logs "${COOLIFY_BOT_UUID}" bot 100 || echo "Não foi possível ler os logs do bot."
# Só o que chegou a ser publicado volta a ser publicado; o resto só tem o commit fixado devolvido.
restore_commits migrate bot site
for res in "${attempted[@]}"; do
  var="COOLIFY_${res^^}_UUID"
  if [ -n "${prev[${res}]}" ] && [ "${prev[${res}]}" != "${sha}" ]; then
    run_deployment "${!var}" "${res} (restauração)" || echo "O deploy de restauração de ${res} também falhou."
  fi
done
exit 1
