import { execFileSync, spawnSync } from 'node:child_process';
import { chmodSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const deployWorkflow = readFileSync(new URL('../.github/workflows/deploy.yml', import.meta.url), 'utf8');
const publishWorkflow = readFileSync(new URL('../.github/workflows/publish-commands.yml', import.meta.url), 'utf8');
const productionCompose = readFileSync(new URL('../compose.yaml', import.meta.url), 'utf8');
const deployScript = new URL('../ops/coolify-deploy.sh', import.meta.url);
const shellPath = process.platform === 'win32' ? process.env.PATH : '/usr/bin:/bin';

/** O comando `sh -c` do serviço migrate, já com `$$` do Compose desfeito em `$`. */
function migrateCommand(): string {
  const block = serviceBlock(productionCompose, 'migrate');
  const match = block.match(/ - >-\n((?: {8}.*\n?)+)/u);
  if (!match?.[1]) throw new Error('comando do migrate ausente');
  return match[1].split('\n').map((line) => line.trim()).filter(Boolean).join(' ').replace(/\$\$/gu, '$');
}

function runMigrate(value: string | undefined): string {
  const root = mkdtempSync(path.join(tmpdir(), 'migrate-'));
  const node = path.join(root, 'node');
  writeFileSync(node, '#!/bin/sh\necho "node $*"\n');
  chmodSync(node, 0o755);
  const env: NodeJS.ProcessEnv = { PATH: `${root}:${shellPath}`, HOME: root };
  if (value !== undefined) env.DATABASE_MIGRATION_URL = value;
  return execFileSync('sh', ['-c', migrateCommand()], { encoding: 'utf8', env });
}

describe('migration no Compose de produção', () => {
  const secret = 'postgres://migrator:s3cret@db.example/kuruttina';

  it('pula quando o segredo não existe, está vazio ou só tem espaço', () => {
    for (const value of [undefined, '', ' \t \r\n']) {
      expect(runMigrate(value)).toBe('Migration ignorada: DATABASE_MIGRATION_URL ausente ou vazio.\n');
    }
  });

  it('roda a migration de produção quando há valor e não imprime o segredo', () => {
    const stdout = runMigrate(`  ${secret}\r`);
    expect(stdout).toBe('node packages/database/cli.js migrate production\n');
    expect(stdout).not.toContain('s3cret');
  });

  it('bot e site esperam a migration terminar com sucesso, e ela não reinicia', () => {
    for (const name of ['bot', 'site']) {
      expect(serviceBlock(productionCompose, name)).toMatch(/depends_on:\n\s+migrate:\n\s+condition: service_completed_successfully/u);
    }
    const migrate = serviceBlock(productionCompose, 'migrate');
    expect(migrate).toContain('restart: "no"');
    expect(migrate).not.toContain('profiles');
    expect(migrate).toContain('DATABASE_MIGRATION_URL: ${DATABASE_MIGRATION_URL:-}');
    for (const name of ['bot', 'site']) {
      expect(serviceBlock(productionCompose, name)).not.toContain('${DATABASE_MIGRATION_URL');
    }
  });

  it('cada serviço recebe só os seus segredos e zera os outros, porque o Coolify entrega o .env inteiro', () => {
    const controls = new Set(['APP_ENV', 'SITE_URL', 'HOST', 'PORT']);
    const example = readFileSync(new URL('../.env.example', import.meta.url), 'utf8');
    const secrets = [...example.matchAll(/^([A-Z][A-Z0-9_]*)=/gmu)].map((m) => m[1] as string).filter((name) => !controls.has(name));
    expect(secrets).toContain('DISCORD_PUBLIC_KEY');
    const allowed: Record<string, string[]> = {
      migrate: ['DATABASE_MIGRATION_URL', 'DATABASE_CA'],
      bot: ['DISCORD_BOT_TOKEN', 'DISCORD_BOT_ID', 'DATABASE_URL', 'DATABASE_CA', 'MESSAGE_CACHE_KEY'],
      site: ['ASSETS_BASE_URL', 'DISCORD_BOT_TOKEN', 'DISCORD_BOT_ID', 'DISCORD_CLIENT_SECRET', 'DATABASE_URL', 'DATABASE_CA'],
    };
    for (const [service, own] of Object.entries(allowed)) {
      const block = serviceBlock(productionCompose, service);
      for (const name of secrets) {
        if (own.includes(name)) {
          expect(block, `${service} recebe ${name}`).toMatch(new RegExp(`\\n {6}${name}: \\$\\{[A-Z_]+:-\\}`, 'u'));
        } else {
          expect(block, `${service} zera ${name}`).toContain(`\n      ${name}: ""`);
        }
      }
    }
    expect(productionCompose).not.toMatch(/^\s+container_name:/mu);
  });

  it('o site não publica porta no host: o Coolify roteia o domínio', () => {
    expect(serviceBlock(productionCompose, 'site')).not.toContain('ports:');
    expect(productionCompose).toMatch(/networks:\n {2}kuruttina-prd:\n {4}external: true/u);
  });
});

const SHA = 'a'.repeat(40);
const PREV = 'b'.repeat(40);

interface FakeCoolify {
  buildPack?: string;
  prev?: string;
  envs?: Array<{ key: string; value: string }>;
  statuses?: string[];
  botLog?: string;
  health?: string;
}

/** Roda ops/coolify-deploy.sh com um curl falso que imita a API do Coolify e registra as chamadas. */
function runDeploy(fake: FakeCoolify = {}, args: string[] = [SHA, 'v1.2.3']) {
  const root = mkdtempSync(path.join(tmpdir(), 'coolify-'));
  const calls = path.join(root, 'calls.log');
  writeFileSync(calls, '');
  const state = {
    build_pack: fake.buildPack ?? 'dockercompose',
    git_commit_sha: fake.prev ?? PREV,
  };
  writeFileSync(path.join(root, 'app.json'), JSON.stringify(state));
  writeFileSync(path.join(root, 'envs.json'), JSON.stringify(fake.envs ?? [
    { key: 'DATABASE_URL', value: 'postgres://kuruttina_bot:s3cret-bot@db/k' },
    { key: 'SITE_DATABASE_URL', value: 'postgres://kuruttina_site:s3cret-site@db/k' },
  ]));
  writeFileSync(path.join(root, 'statuses'), (fake.statuses ?? ['in_progress', 'finished']).join('\n') + '\n');
  writeFileSync(path.join(root, 'bot.log'), fake.botLog ?? 'Conectando\nBot pronto\n');
  const curl = path.join(root, 'curl');
  writeFileSync(curl, `#!/bin/bash
set -euo pipefail
root="$(dirname "$0")"
method=GET; data=""; url=""; out=""; fmt=""
while [ $# -gt 0 ]; do
  case "$1" in
    -X) method="$2"; shift 2 ;;
    --data) data="$2"; shift 2 ;;
    -H|--max-time) shift 2 ;;
    -o) out="$2"; shift 2 ;;
    -w) fmt="$2"; shift 2 ;;
    -*) shift ;;
    *) url="$1"; shift ;;
  esac
done
echo "\${method} \${url} \${data}" >> "\${root}/calls.log"
case "\${url}" in
  */healthz) printf '%s' "\${FAKE_HEALTH}"; exit 0 ;;
  */api/v1/deploy\\?*) echo '{"deployments":[{"deployment_uuid":"dep-1"}]}' ;;
  */api/v1/deployments/*)
    status=$(head -n 1 "\${root}/statuses")
    [ "$(wc -l < "\${root}/statuses")" -gt 1 ] && sed -i '1d' "\${root}/statuses"
    echo "{\\"status\\":\\"\${status}\\"}" ;;
  */logs\\?service_name=bot*) jq -cn --rawfile l "\${root}/bot.log" '{logs: $l}' ;;
  */logs\\?service_name=site*) echo '{"logs":"site log"}' ;;
  */envs) cat "\${root}/envs.json" ;;
  */applications/*)
    if [ "\${method}" = PATCH ]; then
      jq --argjson b "\${data}" '. + $b' "\${root}/app.json" > "\${root}/app.tmp" && mv "\${root}/app.tmp" "\${root}/app.json"
      echo '{}'
    else cat "\${root}/app.json"; fi ;;
  *) echo "url inesperada \${url}" >&2; exit 22 ;;
esac
`);
  chmodSync(curl, 0o755);
  const result = spawnSync('bash', [fileURLToPath(deployScript), ...args], {
    encoding: 'utf8',
    env: {
      PATH: `${root}:${shellPath}`,
      HOME: root,
      COOLIFY_URL: 'https://coolify.test',
      COOLIFY_API_TOKEN: 'tok-s3cret',
      COOLIFY_APP_UUID: 'app-1',
      SITE_HEALTH_URL: 'https://site.test/healthz',
      FAKE_HEALTH: fake.health ?? '200',
      POLL_INTERVAL: '0',
      READY_TIMEOUT: '1',
      DEPLOY_TIMEOUT: '5',
    },
  });
  const log = readFileSync(calls, 'utf8');
  const app = JSON.parse(readFileSync(path.join(root, 'app.json'), 'utf8')) as { git_commit_sha: string };
  return { status: result.status, out: result.stdout + result.stderr, calls: log, commit: app.git_commit_sha };
}

describe('ops/coolify-deploy.sh', () => {
  it('fixa o commit, espera o deploy e confirma bot e site', () => {
    const run = runDeploy();
    expect(run.status).toBe(0);
    // Coolify 4.7: o disparo do deploy é POST; GET responde "This endpoint has changed to a POST request".
    expect(run.calls).toMatch(/^POST https:\/\/coolify\.test\/api\/v1\/deploy\?uuid=app-1&force=false/mu);
    expect(run.commit).toBe(SHA);
    expect(run.out).toContain(`KURUTTINA_DEPLOYED_COMMIT=${SHA}`);
    expect(run.out).toContain('KURUTTINA_DEPLOYED_REF=v1.2.3');
    expect(run.out).not.toContain('s3cret');
  });

  it('não altera nada quando faltam os segredos de runtime, e imprime só os nomes', () => {
    const run = runDeploy({ envs: [{ key: 'DATABASE_URL', value: 'postgres://kuruttina_bot:s3cret@db/k' }, { key: 'SITE_DATABASE_URL', value: ' \t ' }] });
    expect(run.status).toBe(1);
    expect(run.out).toContain('Segredos ausentes ou vazios no Coolify: SITE_DATABASE_URL.');
    expect(run.calls).not.toContain('PATCH');
    expect(run.calls).not.toContain('/deploy?');
    expect(run.out).not.toContain('s3cret');
  });

  it('recusa uma aplicação que não é Docker Compose sem alterar nada', () => {
    const run = runDeploy({ buildPack: 'nixpacks' });
    expect(run.status).toBe(1);
    expect(run.calls).not.toContain('PATCH');
  });

  it('falha de build ou migration só devolve o commit fixado, sem novo deploy', () => {
    const run = runDeploy({ statuses: ['in_progress', 'failed'] });
    expect(run.status).toBe(1);
    expect(run.commit).toBe(PREV);
    expect(run.calls.match(/\/deploy\?/gu)).toHaveLength(1);
    expect(run.out).toContain('Os contêineres anteriores continuam no ar.');
  });

  it('sem saúde imprime os logs de site e bot antes de restaurar o commit anterior', () => {
    const run = runDeploy({ botLog: 'Conectando\n' });
    expect(run.status).toBe(1);
    const logsAt = run.calls.lastIndexOf('service_name=site');
    const restoreAt = run.calls.lastIndexOf(`"git_commit_sha":"${PREV}"`);
    expect(logsAt).toBeGreaterThan(-1);
    expect(restoreAt).toBeGreaterThan(logsAt);
    expect(run.calls.match(/\/deploy\?/gu)).toHaveLength(2);
    expect(run.commit).toBe(PREV);
  });

  it('não restaura para HEAD: sem SHA anterior fixo não há redeploy', () => {
    const run = runDeploy({ prev: 'HEAD', health: '503' });
    expect(run.status).toBe(1);
    expect(run.calls.match(/\/deploy\?/gu)).toHaveLength(1);
    expect(run.commit).toBe(SHA);
  });

  it('recusa SHA inválido antes de chamar a API', () => {
    const run = runDeploy({}, ['main', 'v1.2.3']);
    expect(run.status).toBe(1);
    expect(run.calls).toBe('');
  });
});

describe('workflows de produção', () => {
  it('não usam Doppler nem SSH para publicar', () => {
    expect(deployWorkflow.toLowerCase()).not.toContain('doppler');
    expect(deployWorkflow).not.toContain('ssh ');
    expect(deployWorkflow).toContain('bash ops/coolify-deploy.sh "${DEPLOY_SHA}" "${DEPLOY_REF}"');
    expect(deployWorkflow).toContain('environment: production');
    expect(deployWorkflow).toContain('group: deploy-production');
    expect(publishWorkflow.toLowerCase()).not.toContain('doppler');
  });

  it('valida a ref antes de publicar e só aceita vX.Y.Z na Release', () => {
    const resolve = deployWorkflow.indexOf('git merge-base --is-ancestor "${resolved}" origin/main');
    const publish = deployWorkflow.indexOf('bash ops/coolify-deploy.sh');
    expect(resolve).toBeGreaterThan(-1);
    expect(publish).toBeGreaterThan(resolve);
    expect(deployWorkflow).toContain('^v[0-9]+\\.[0-9]+\\.[0-9]+$');
  });

  it('publish-commands não envia script: o comando é o forçado pela chave', () => {
    expect(publishWorkflow).not.toContain('bash -s');
    expect(publishWorkflow).toContain('</dev/null');
    expect(publishWorkflow).toContain('deploy-central.js');
  });
});

function serviceBlock(raw: string, name: string): string {
  const source = raw.replace(/\r\n/gu, '\n');
  const marker = `\n  ${name}:\n`;
  const start = source.indexOf(marker);
  if (start < 0) throw new Error(`serviço ${name} ausente`);
  const rest = source.slice(start + 1);
  const next = rest.slice(1).search(/\n  [a-z]/u);
  return next < 0 ? rest : rest.slice(0, next + 1);
}


describe('compose database env', () => {
  it('entrega SITE_DATABASE_URL só ao site, nos dois Composes', () => {
    for (const file of ['../compose.yaml', '../compose.dev.yaml']) {
      const source = readFileSync(new URL(file, import.meta.url), 'utf8');
      const bot = serviceBlock(source, 'bot');
      const site = serviceBlock(source, 'site');
      expect(bot).toContain('DATABASE_URL: ${DATABASE_URL:-}');
      expect(bot).toContain('DATABASE_CA: ${DATABASE_CA:-}');
      expect(bot).not.toContain('${SITE_DATABASE_URL');
      expect(site).toContain('DATABASE_URL: ${SITE_DATABASE_URL:-}');
      expect(site).toContain('DATABASE_CA: ${DATABASE_CA:-}');
      expect(site).not.toContain('DATABASE_URL: ${DATABASE_URL:-}');
    }
  });

  it('entrega ao site nos dois Composes o token do bot e o par do OAuth (id e client secret)', () => {
    const production = readFileSync(new URL('../compose.yaml', import.meta.url), 'utf8');
    const development = readFileSync(new URL('../compose.dev.yaml', import.meta.url), 'utf8');
    const devSite = serviceBlock(development, 'site');
    const devBot = serviceBlock(development, 'bot');
    expect(production).not.toContain('OWNER_ID');
    expect(development).not.toContain('OWNER_ID');
    expect(devSite).toContain('DISCORD_BOT_TOKEN: ${DISCORD_BOT_TOKEN:-}');
    expect(devSite).toContain('DISCORD_BOT_ID: ${DISCORD_BOT_ID:-}');
    expect(devSite).toContain('DISCORD_CLIENT_SECRET: ${DISCORD_CLIENT_SECRET:-}');
    expect(devBot).not.toContain('DISCORD_CLIENT_SECRET');
    expect(devBot).toContain('DISCORD_BOT_ID: ${DISCORD_BOT_ID:-}');
    expect(devBot).toContain('DISCORD_BOT_TOKEN: ${DISCORD_BOT_TOKEN:-}');
    // Decisão aprovada em 29 de outubro de 2026 (docs/decisions/site-holds-bot-token.md): o site de produção também recebe o token.
    expect(serviceBlock(production, 'site')).toContain('DISCORD_BOT_TOKEN: ${DISCORD_BOT_TOKEN:-}');
    expect(serviceBlock(production, 'site')).toContain('DISCORD_BOT_ID: ${DISCORD_BOT_ID:-}');
    expect(serviceBlock(production, 'site')).toContain('DISCORD_CLIENT_SECRET: ${DISCORD_CLIENT_SECRET:-}');
    expect(serviceBlock(production, 'bot')).not.toContain('${DISCORD_CLIENT_SECRET');
    expect(serviceBlock(production, 'site')).not.toContain('DISCORD_BOT_TOKEN_PRODUCTION');
  });

  it('entrega GITHUB_WORKFLOW_TOKEN só ao bot de development', () => {
    const production = readFileSync(new URL('../compose.yaml', import.meta.url), 'utf8');
    const development = readFileSync(new URL('../compose.dev.yaml', import.meta.url), 'utf8');
    expect(serviceBlock(development, 'bot')).toContain('GITHUB_WORKFLOW_TOKEN: ${GITHUB_WORKFLOW_TOKEN:-}');
    expect(serviceBlock(development, 'site')).not.toContain('GITHUB_WORKFLOW_TOKEN');
    expect(production).not.toContain('${GITHUB_WORKFLOW_TOKEN');
  });
});

describe('pasta dos anexos do log', () => {
  it('só o bot monta a pasta noexec do host, sem o Compose criá-la, em prd e no dev da VPS', () => {
    const production = readFileSync(new URL('../compose.yaml', import.meta.url), 'utf8');
    const devVps = readFileSync(new URL('../ops/compose.dev-vps.yaml', import.meta.url), 'utf8');
    for (const [source, folder] of [[production, '/srv/kuruttina-log-files/prd'], [devVps, '/srv/kuruttina-log-files/dev']] as const) {
      const bot = serviceBlock(source, 'bot');
      expect(bot).toContain(`source: ${folder}`);
      expect(bot).toContain('target: /var/lib/kuruttina/log-files');
      expect(bot).toContain('create_host_path: false');
      expect(serviceBlock(source, 'site')).not.toContain('kuruttina-log-files');
    }
    expect(serviceBlock(devVps, 'bot')).toContain('volumes: !override');
    expect(production).not.toMatch(/^volumes:/mu);
  });
});
