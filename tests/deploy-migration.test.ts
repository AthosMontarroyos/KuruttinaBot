import { execFileSync, spawnSync } from 'node:child_process';
import { chmodSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const read = (file: string): string => readFileSync(new URL(file, import.meta.url), 'utf8');
const deployWorkflow = read('../.github/workflows/deploy.yml');
const publishWorkflow = read('../.github/workflows/publish-commands.yml');
const productionFiles = {
  migrate: read('../compose.migrate.yaml'),
  bot: read('../compose.bot.yaml'),
  site: read('../compose.site.yaml'),
} as const;
const deployScript = new URL('../ops/coolify-deploy.sh', import.meta.url);
const shellPath = process.platform === 'win32' ? process.env.PATH : '/usr/bin:/bin';

function serviceBlock(raw: string, name: string): string {
  const source = raw.replace(/\r\n/gu, '\n');
  const marker = `\n  ${name}:\n`;
  const start = source.indexOf(marker);
  if (start < 0) throw new Error(`serviço ${name} ausente`);
  const rest = source.slice(start + 1);
  const next = rest.slice(1).search(/\n  [a-z]/u);
  return next < 0 ? rest : rest.slice(0, next + 1);
}

/** O comando `sh -c` do serviço migrate, já com `$$` do Compose desfeito em `$`. */
function migrateCommand(): string {
  const block = serviceBlock(productionFiles.migrate, 'migrate');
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

describe('migration de produção', () => {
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

  it('não reinicia e não tem profile: é um recurso próprio que roda e termina', () => {
    const migrate = serviceBlock(productionFiles.migrate, 'migrate');
    expect(migrate).toContain('restart: "no"');
    expect(migrate).not.toContain('profiles');
    expect(productionFiles.migrate).toContain('--exit-code-from migrate');
  });
});

describe('Compose de produção no Coolify', () => {
  it('um arquivo por recurso, cada um com um serviço só, e compose.yaml junta os três', () => {
    for (const [name, source] of Object.entries(productionFiles)) {
      const normalized = source.replace(/\r\n/gu, '\n');
      const section = normalized.slice(normalized.indexOf('\nservices:\n'), normalized.indexOf('\nnetworks:\n'));
      const services = [...section.matchAll(/^ {2}([a-z][a-z0-9-]*):\n/gmu)].map((m) => m[1]);
      expect(services, name).toEqual([name]);
      expect(source).toMatch(/networks:\n {2}kuruttina-prd:\n {4}external: true/u);
      expect(source).not.toMatch(/^\s+container_name:/mu);
    }
    const aggregate = read('../compose.yaml');
    for (const file of ['compose.migrate.yaml', 'compose.bot.yaml', 'compose.site.yaml']) {
      expect(aggregate).toContain(`  - ${file}`);
    }
  });

  it('cada recurso interpola só os seus segredos, porque o Coolify entrega o .env inteiro do recurso', () => {
    const controls = new Set(['APP_ENV', 'SITE_URL', 'HOST', 'PORT']);
    const secrets = [...read('../.env.example').matchAll(/^([A-Z][A-Z0-9_]*)=/gmu)]
      .map((m) => m[1] as string)
      .filter((name) => !controls.has(name));
    expect(secrets).toContain('DISCORD_PUBLIC_KEY');
    const own: Record<keyof typeof productionFiles, string[]> = {
      migrate: ['DATABASE_MIGRATION_URL', 'DATABASE_CA'],
      bot: ['DISCORD_BOT_TOKEN', 'DISCORD_BOT_ID', 'DATABASE_URL', 'DATABASE_CA', 'MESSAGE_CACHE_KEY', 'GITHUB_WORKFLOW_TOKEN'],
      site: ['ASSETS_BASE_URL', 'DISCORD_BOT_TOKEN', 'DISCORD_BOT_ID', 'DISCORD_CLIENT_SECRET', 'SITE_DATABASE_URL', 'DATABASE_CA'],
    };
    for (const [name, source] of Object.entries(productionFiles) as Array<[keyof typeof productionFiles, string]>) {
      const used = new Set([...source.matchAll(/\$\{([A-Z][A-Z0-9_]*)/gu)].map((m) => m[1]));
      for (const secret of secrets) {
        expect(used.has(secret), `${name} ${own[name].includes(secret) ? 'recebe' : 'não recebe'} ${secret}`).toBe(own[name].includes(secret));
      }
    }
  });

  it('o site não publica porta no host: o Coolify roteia o domínio', () => {
    expect(serviceBlock(productionFiles.site, 'site')).not.toContain('ports:');
  });
});

const SHA = 'a'.repeat(40);
const PREV = 'b'.repeat(40);
const UUIDS = { migrate: 'uuid-migrate', bot: 'uuid-bot', site: 'uuid-site' } as const;

interface FakeCoolify {
  buildPack?: string;
  prev?: string;
  botEnvs?: Array<{ key: string; value: string }>;
  siteEnvs?: Array<{ key: string; value: string }>;
  /** Status finais por recurso (o primeiro poll devolve in_progress). */
  result?: Partial<Record<keyof typeof UUIDS, string>>;
  botLog?: string;
  health?: string;
}

/** Roda ops/coolify-deploy.sh com um curl falso que imita a API do Coolify e registra as chamadas. */
function runDeploy(fake: FakeCoolify = {}, args: string[] = [SHA, 'v1.2.3']) {
  const root = mkdtempSync(path.join(tmpdir(), 'coolify-'));
  const calls = path.join(root, 'calls.log');
  writeFileSync(calls, '');
  for (const [res, uuid] of Object.entries(UUIDS)) {
    writeFileSync(path.join(root, `${uuid}.json`), JSON.stringify({ build_pack: fake.buildPack ?? 'dockercompose', git_commit_sha: fake.prev ?? PREV }));
    writeFileSync(path.join(root, `${uuid}.result`), (fake.result?.[res as keyof typeof UUIDS] ?? 'finished') + '\n');
  }
  writeFileSync(path.join(root, `${UUIDS.bot}.envs`), JSON.stringify(fake.botEnvs ?? [{ key: 'DATABASE_URL', value: 'postgres://kuruttina_bot:s3cret-bot@db/k' }]));
  writeFileSync(path.join(root, `${UUIDS.site}.envs`), JSON.stringify(fake.siteEnvs ?? [{ key: 'SITE_DATABASE_URL', value: 'postgres://kuruttina_site:s3cret-site@db/k' }]));
  writeFileSync(path.join(root, 'bot.log'), fake.botLog ?? 'Conectando\nBot pronto\n');
  const curl = path.join(root, 'curl');
  writeFileSync(curl, `#!/bin/bash
set -euo pipefail
root="$(dirname "$0")"
method=GET; data=""; url=""
while [ $# -gt 0 ]; do
  case "$1" in
    -X) method="$2"; shift 2 ;;
    --data) data="$2"; shift 2 ;;
    -H|--max-time|-o|-w) shift 2 ;;
    -*) shift ;;
    *) url="$1"; shift ;;
  esac
done
echo "\${method} \${url} \${data}" >> "\${root}/calls.log"
path="\${url#*/api/v1}"
case "\${url}" in
  */healthz) printf '%s' "\${FAKE_HEALTH}"; exit 0 ;;
esac
case "\${path}" in
  /deploy\\?uuid=*)
    uuid="\${path#/deploy?uuid=}"; uuid="\${uuid%%&*}"
    n=$(grep -c "/deploy?uuid=\${uuid}&" "\${root}/calls.log")
    echo "\${uuid}" > "\${root}/dep-\${uuid}-\${n}"
    echo "{\\"deployments\\":[{\\"deployment_uuid\\":\\"\${uuid}-\${n}\\"}]}" ;;
  /deployments/*)
    dep="\${path#/deployments/}"; uuid="\${dep%-*}"; n="\${dep##*-}"
    if [ ! -f "\${root}/seen-\${dep}" ]; then touch "\${root}/seen-\${dep}"; echo '{"status":"in_progress"}'
    elif [ "\${n}" = 1 ]; then echo "{\\"status\\":\\"$(cat "\${root}/\${uuid}.result")\\"}"
    else echo '{"status":"finished"}'; fi ;;
  /applications/*/logs\\?service_name=bot*) jq -cn --rawfile l "\${root}/bot.log" '{logs: $l}' ;;
  /applications/*/logs\\?*) echo '{"logs":"outro log"}' ;;
  /applications/*/envs) uuid="\${path#/applications/}"; cat "\${root}/\${uuid%/envs}.envs" ;;
  /applications/*)
    uuid="\${path#/applications/}"
    if [ "\${method}" = PATCH ]; then
      jq --argjson b "\${data}" '. + $b' "\${root}/\${uuid}.json" > "\${root}/tmp.json" && mv "\${root}/tmp.json" "\${root}/\${uuid}.json"
      echo '{}'
    else cat "\${root}/\${uuid}.json"; fi ;;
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
      COOLIFY_MIGRATE_UUID: UUIDS.migrate,
      COOLIFY_BOT_UUID: UUIDS.bot,
      COOLIFY_SITE_UUID: UUIDS.site,
      SITE_HEALTH_URL: 'https://site.test/healthz',
      FAKE_HEALTH: fake.health ?? '200',
      POLL_INTERVAL: '0',
      READY_TIMEOUT: '1',
      DEPLOY_TIMEOUT: '5',
    },
  });
  const log = readFileSync(calls, 'utf8');
  const commit = (res: keyof typeof UUIDS) =>
    (JSON.parse(readFileSync(path.join(root, `${UUIDS[res]}.json`), 'utf8')) as { git_commit_sha: string }).git_commit_sha;
  const deploys = [...log.matchAll(/^POST \S+\/deploy\?uuid=([a-z-]+)&/gmu)].map((m) => m[1]);
  return { status: result.status, out: result.stdout + result.stderr, calls: log, commit, deploys };
}

describe('ops/coolify-deploy.sh', () => {
  it('migration primeiro, depois site e bot, com POST, e confirma bot e site', () => {
    const run = runDeploy();
    expect(run.status).toBe(0);
    expect(run.deploys).toEqual([UUIDS.migrate, UUIDS.site, UUIDS.bot]);
    for (const res of ['migrate', 'bot', 'site'] as const) expect(run.commit(res)).toBe(SHA);
    expect(run.out).toContain(`KURUTTINA_DEPLOYED_COMMIT=${SHA}`);
    expect(run.out).toContain('KURUTTINA_DEPLOYED_REF=v1.2.3');
    expect(run.out).not.toContain('s3cret');
  });

  it('não altera nada quando faltam os segredos de runtime, e imprime só os nomes', () => {
    const run = runDeploy({ siteEnvs: [{ key: 'SITE_DATABASE_URL', value: ' \t ' }] });
    expect(run.status).toBe(1);
    expect(run.out).toContain('Segredos ausentes ou vazios no Coolify (site: SITE_DATABASE_URL).');
    expect(run.calls).not.toContain('PATCH');
    expect(run.deploys).toEqual([]);
    expect(run.out).not.toContain('s3cret');
  });

  it('recusa um recurso que não é Docker Compose sem alterar nada', () => {
    const run = runDeploy({ buildPack: 'nixpacks' });
    expect(run.status).toBe(1);
    expect(run.calls).not.toContain('PATCH');
  });

  it('falha da migration não toca em site nem bot e devolve os commits', () => {
    const run = runDeploy({ result: { migrate: 'failed' } });
    expect(run.status).toBe(1);
    expect(run.deploys).toEqual([UUIDS.migrate]);
    for (const res of ['migrate', 'bot', 'site'] as const) expect(run.commit(res)).toBe(PREV);
    expect(run.out).toContain('Site e bot anteriores continuam no ar.');
  });

  it('sem saúde imprime os logs antes de restaurar site e bot', () => {
    const run = runDeploy({ botLog: 'Conectando\n' });
    expect(run.status).toBe(1);
    const logsAt = run.calls.lastIndexOf('service_name=site');
    const restoreAt = run.calls.lastIndexOf(`"git_commit_sha":"${PREV}"`);
    expect(logsAt).toBeGreaterThan(-1);
    expect(restoreAt).toBeGreaterThan(logsAt);
    expect(run.deploys).toEqual([UUIDS.migrate, UUIDS.site, UUIDS.bot, UUIDS.site, UUIDS.bot]);
    for (const res of ['migrate', 'bot', 'site'] as const) expect(run.commit(res)).toBe(PREV);
  });

  it('falha no deploy do site restaura o site e não mexe no bot', () => {
    const run = runDeploy({ result: { site: 'failed' } });
    expect(run.status).toBe(1);
    expect(run.deploys).toEqual([UUIDS.migrate, UUIDS.site, UUIDS.site]);
    expect(run.commit('bot')).toBe(PREV);
  });

  it('não restaura para HEAD: sem SHA anterior fixo não há redeploy', () => {
    const run = runDeploy({ prev: 'HEAD', health: '503' });
    expect(run.status).toBe(1);
    expect(run.deploys).toEqual([UUIDS.migrate, UUIDS.site, UUIDS.bot]);
    expect(run.commit('bot')).toBe(SHA);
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
    for (const name of ['COOLIFY_MIGRATE_UUID', 'COOLIFY_BOT_UUID', 'COOLIFY_SITE_UUID']) {
      expect(deployWorkflow).toContain(`${name}: \${{ secrets.${name} }}`);
    }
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

describe('compose database env', () => {
  it('entrega SITE_DATABASE_URL só ao site, em produção e no dev', () => {
    const development = read('../compose.dev.yaml');
    for (const [bot, site] of [
      [serviceBlock(productionFiles.bot, 'bot'), serviceBlock(productionFiles.site, 'site')],
      [serviceBlock(development, 'bot'), serviceBlock(development, 'site')],
    ] as const) {
      expect(bot).toContain('DATABASE_URL: ${DATABASE_URL:-}');
      expect(bot).toContain('DATABASE_CA: ${DATABASE_CA:-}');
      expect(bot).not.toContain('SITE_DATABASE_URL');
      expect(site).toContain('DATABASE_URL: ${SITE_DATABASE_URL:-}');
      expect(site).toContain('DATABASE_CA: ${DATABASE_CA:-}');
      expect(site).not.toContain('DATABASE_URL: ${DATABASE_URL:-}');
    }
  });

  it('entrega ao site o token do bot e o par do OAuth (id e client secret)', () => {
    const development = read('../compose.dev.yaml');
    const devSite = serviceBlock(development, 'site');
    const devBot = serviceBlock(development, 'bot');
    for (const source of [...Object.values(productionFiles), development]) expect(source).not.toContain('OWNER_ID');
    expect(devSite).toContain('DISCORD_BOT_TOKEN: ${DISCORD_BOT_TOKEN:-}');
    expect(devSite).toContain('DISCORD_BOT_ID: ${DISCORD_BOT_ID:-}');
    expect(devSite).toContain('DISCORD_CLIENT_SECRET: ${DISCORD_CLIENT_SECRET:-}');
    expect(devBot).not.toContain('DISCORD_CLIENT_SECRET');
    expect(devBot).toContain('DISCORD_BOT_ID: ${DISCORD_BOT_ID:-}');
    expect(devBot).toContain('DISCORD_BOT_TOKEN: ${DISCORD_BOT_TOKEN:-}');
    // Decisão aprovada em 29 de outubro de 2026 (docs/decisions/site-holds-bot-token.md): o site de produção também recebe o token.
    const site = serviceBlock(productionFiles.site, 'site');
    expect(site).toContain('DISCORD_BOT_TOKEN: ${DISCORD_BOT_TOKEN:-}');
    expect(site).toContain('DISCORD_BOT_ID: ${DISCORD_BOT_ID:-}');
    expect(site).toContain('DISCORD_CLIENT_SECRET: ${DISCORD_CLIENT_SECRET:-}');
    expect(productionFiles.bot).not.toContain('DISCORD_CLIENT_SECRET');
    expect(site).not.toContain('DISCORD_BOT_TOKEN_PRODUCTION');
  });

  it('entrega GITHUB_WORKFLOW_TOKEN só aos bots', () => {
    const development = read('../compose.dev.yaml');
    expect(serviceBlock(development, 'bot')).toContain('GITHUB_WORKFLOW_TOKEN: ${GITHUB_WORKFLOW_TOKEN:-}');
    expect(serviceBlock(development, 'site')).not.toContain('GITHUB_WORKFLOW_TOKEN');
    expect(serviceBlock(productionFiles.bot, 'bot')).toContain('GITHUB_WORKFLOW_TOKEN: ${GITHUB_WORKFLOW_TOKEN:-}');
    expect(productionFiles.site).not.toContain('GITHUB_WORKFLOW_TOKEN');
    expect(productionFiles.migrate).not.toContain('GITHUB_WORKFLOW_TOKEN');
  });
});

describe('pasta dos anexos do log', () => {
  it('só o bot monta a pasta noexec do host, sem o Compose criá-la, em prd e no dev da VPS', () => {
    const devVps = read('../ops/compose.dev-vps.yaml');
    for (const [source, folder] of [[productionFiles.bot, '/srv/kuruttina-log-files/prd'], [devVps, '/srv/kuruttina-log-files/dev']] as const) {
      const bot = serviceBlock(source, 'bot');
      expect(bot).toContain(`source: ${folder}`);
      expect(bot).toContain('target: /var/lib/kuruttina/log-files');
      expect(bot).toContain('create_host_path: false');
    }
    expect(serviceBlock(devVps, 'site')).not.toContain('kuruttina-log-files');
    for (const name of ['migrate', 'site'] as const) expect(productionFiles[name]).not.toContain('kuruttina-log-files');
    // O dev da VPS é independente da produção: não herda nem sobrescreve os Composes do Coolify.
    expect(devVps).not.toContain('!override');
    expect(serviceBlock(devVps, 'bot')).toContain('target: bot');
    for (const source of Object.values(productionFiles)) expect(source).not.toMatch(/^volumes:/mu);
  });
});

describe('workflows de desenvolvimento na caixa do Hermes', () => {
  const deployDev = read('../.github/workflows/deploy-development.yml');
  const migrateDev = read('../.github/workflows/migrate-development.yml');
  it('só mandam "publicar <ref>" ou "migrar <ref>" para a chave de comando forçado, sem Doppler nem script remoto', () => {
    expect(deployDev).toContain('"publicar ${DEPLOY_REF}"');
    expect(migrateDev).toContain('"migrar ${RESOLVED_REF}"');
    for (const source of [deployDev, migrateDev]) {
      expect(source.toLowerCase()).not.toContain('doppler');
      expect(source).not.toContain('base64');
      expect(source).not.toContain('bash -s');
      expect(source).toContain('ssh -n -T');
      expect(source).toContain('StrictHostKeyChecking=yes');
      expect(source).toContain('KURUTTINA_DEV_COMMIT=');
    }
  });
  it('a migration manual só aceita SHA ou tag alcançável a partir de main', () => {
    expect(migrateDev).toContain('git merge-base --is-ancestor "${resolved}" origin/main');
    expect(migrateDev).toContain('^[0-9a-f]{40}$');
  });
});
