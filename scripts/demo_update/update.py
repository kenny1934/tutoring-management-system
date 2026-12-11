"""Reconcile the isolated demo with a successful production commit.

This controller never executes migrations, restores data or changes settings.
Credentials, schema details and service snapshots stay in the runner's temp dir.
"""
from __future__ import annotations

import argparse
from copy import deepcopy
from datetime import datetime, timedelta, timezone
import hashlib
import io
import json
import os
from pathlib import Path
import re
import subprocess
import tarfile
import time
import urllib.request


ROOT = Path(__file__).resolve().parents[2]
SERVICES = {component: f'csm-demo-{component}' for component in ('backend', 'frontend')}
SOURCE_LABEL = 'csm-demo-source'
ISSUE_MARKER = '<!-- csm-demo-update '
BROWSER_IMAGE = 'mcr.microsoft.com/playwright:v1.58.1-noble'
SCHEMA_QUERIES = {
    'columns': 'SELECT table_name,column_name,column_type,is_nullable,column_default,extra,collation_name FROM information_schema.columns WHERE table_schema=%s ORDER BY table_name,ordinal_position',
    'tables': 'SELECT table_name,table_type,engine,table_collation FROM information_schema.tables WHERE table_schema=%s ORDER BY table_name',
    'views': 'SELECT table_name,view_definition,check_option,is_updatable,security_type FROM information_schema.views WHERE table_schema=%s ORDER BY table_name',
    'indexes': 'SELECT table_name,index_name,non_unique,seq_in_index,column_name,sub_part,collation,index_type,is_visible,expression FROM information_schema.statistics WHERE table_schema=%s ORDER BY table_name,index_name,seq_in_index',
    'keys': 'SELECT table_name,constraint_name,column_name,referenced_table_schema,referenced_table_name,referenced_column_name,ordinal_position FROM information_schema.key_column_usage WHERE table_schema=%s ORDER BY table_name,constraint_name,ordinal_position',
}


class Hold(RuntimeError):
    """An update needs review before it can proceed."""


def digest(value):
    return hashlib.sha256(json.dumps(value, sort_keys=True, separators=(',', ':'), default=str).encode()).hexdigest()


def write_json(path, value):
    temporary = path.with_suffix('.tmp')
    with temporary.open('w') as stream:
        stream.write(json.dumps(value, indent=2))
        stream.flush()
        os.fsync(stream.fileno())
    temporary.chmod(0o600)
    temporary.replace(path)


def browser_command(script, image=None):
    if script not in {'smoke.cjs', 'probe.cjs'}:
        raise Hold('The browser entry point is not approved.')
    if not image:
        return ['node', str(ROOT / 'scripts/demo_update' / script)]
    if image != BROWSER_IMAGE:
        raise Hold('The browser image must match the reviewed Playwright runtime.')
    # Mount only public verifier code and installed packages. In particular,
    # the checkout root, federation file and cloud credentials are not mounted.
    return ['docker', 'run', '--rm', '-i', '--shm-size=1g',
        '--mount', f'type=bind,source={ROOT / "scripts/demo_update"},target=/work/scripts/demo_update,readonly',
        '--mount', f'type=bind,source={ROOT / "webapp/frontend/node_modules"},target=/work/webapp/frontend/node_modules,readonly',
        '--workdir', '/work', image, 'node', '/work/scripts/demo_update/' + script]


def run(args, *, cwd=ROOT, input=None):
    process = subprocess.run(args, cwd=cwd, input=input, capture_output=True, text=True, timeout=2400)
    if process.returncode:
        # Cloud, database and browser errors can contain credentials or names.
        # Keep the exception suitable for public Actions output and issues.
        tool = Path(args[0]).name
        print(json.dumps({'failed_tool': tool, 'exit_code': process.returncode}))
        if tool in {'node', 'docker'} and Path(args[-1]).name == 'smoke.cjs':
            try:
                diagnostic = json.loads(process.stderr)['check']
                if isinstance(diagnostic, dict):
                    allowed = {'mobile', 'status', 'signedIn', 'hasContent', 'errors', 'failures',
                               'overflow', 'blocked', 'proxyErrors', 'versionMatches'}
                    print(json.dumps({'browser_check': {key: value for key, value in diagnostic.items()
                        if key in allowed and isinstance(value, (int, bool))}}))
                    route = diagnostic.get('route')
                    if isinstance(route, str) and re.fullmatch(r'/(?:students|sessions)(?:/:id)?|/(?:billing|admin/(?:renewals|autopay)|whats-new)?', route):
                        print(json.dumps({'browser_route': route}))
            except (ValueError, KeyError, TypeError):
                pass
        raise RuntimeError(f'{tool} command failed; private command output was not published.')
    return process.stdout


def source_schema_digest(source, *, execute=run):
    names = execute(['git', 'ls-tree', '-r', '--name-only', source]).splitlines()
    names = sorted(name for name in names if
                   (name.startswith('database/') and name.endswith('.sql')) or
                   (name.startswith('webapp/backend/') and
                    (name.endswith('/models.py') or name.rsplit('/', 1)[-1].endswith('_models.py'))))
    if not names:
        raise Hold('The source schema inventory is empty.')
    return digest([(name, execute(['git', 'rev-parse', f'{source}:{name}']).strip()) for name in names])


def runtime_spec(service):
    spec = deepcopy(service['spec']['template']['spec'])
    for container in spec['containers']:
        container.pop('image', None)
    generated = {'run.googleapis.com/client-name', 'run.googleapis.com/client-version',
                 'run.googleapis.com/operation-id', 'run.googleapis.com/urls',
                 'run.googleapis.com/ingress-status', 'run.googleapis.com/user-image'}
    def annotations(metadata):
        return {key: value for key, value in metadata.get('annotations', {}).items()
                if key not in generated and key.startswith(('run.googleapis.com/',
                    'autoscaling.knative.dev/', 'networking.knative.dev/'))}
    return {'spec': spec, 'service_annotations': annotations(service.get('metadata', {})),
            'template_annotations': annotations(service['spec']['template'].get('metadata', {}))}


def serving_revision(service):
    traffic = [item for item in service['status']['traffic'] if item.get('percent', 0)]
    if len(traffic) != 1 or traffic[0]['percent'] != 100 or not traffic[0].get('revisionName'):
        raise Hold('Automatic updates require one serving revision with 100% traffic.')
    return traffic[0]['revisionName']


def validate_config(config):
    required = {'project', 'region', 'artifact_repository', 'staging_bucket', 'build_service_account',
                'updater_service_account', 'instance', 'database_user', 'database_password_secret',
                'jwt_secret', 'smoke_tutor_id', 'expected_schema_digest', 'expected_runtime',
                'frontend_origin', 'reset_job'}
    if required - config.keys():
        raise Hold('Demo automation configuration is incomplete.')
    if not re.fullmatch(r'[a-z][a-z0-9-]{4,61}[a-z0-9]', config['project']):
        raise Hold('The configured cloud project is invalid.')
    if not re.fullmatch(r'[a-z]+-[a-z]+[0-9]', config['region']):
        raise Hold('The configured cloud region is invalid.')
    if not re.fullmatch(r'csm-demo[a-z0-9-]*', config['artifact_repository']):
        raise Hold('Builds require a dedicated demo artifact repository.')
    if not re.fullmatch(r'gs://[a-z0-9][a-z0-9._-]+', config['staging_bucket']):
        raise Hold('The demo build bucket is invalid.')
    if config['database_user'] != 'csm_demo_verify' or not config['reset_job'].startswith('csm-demo-'):
        raise Hold('Verification must use the limited demo reader and demo reset job.')
    for key in ['build_service_account', 'updater_service_account']:
        if not re.fullmatch(r'csm-demo-[a-z0-9-]+@' + re.escape(config['project']) + r'\.iam\.gserviceaccount\.com', config[key]):
            raise Hold('Automation requires dedicated demo service accounts.')
    if not config['instance'].startswith(config['project'] + ':' + config['region'] + ':'):
        raise Hold('The database instance must belong to the configured project and region.')
    if not re.fullmatch(r'https://csm-demo\.[a-z0-9.-]+', config['frontend_origin']):
        raise Hold('The configured browser origin must be the demo origin.')
    if not isinstance(config['smoke_tutor_id'], int) or config['smoke_tutor_id'] <= 0:
        raise Hold('Choose an existing demo tutor for verification.')
    for value in [config['expected_schema_digest'], *config['expected_runtime'].values()]:
        if not isinstance(value, str) or not re.fullmatch(r'[a-f0-9]{64}', value):
            raise Hold('Approved schema and runtime fingerprints are required.')
    if set(config['expected_runtime']) != set(SERVICES):
        raise Hold('Both demo runtime fingerprints are required.')
    for key in ['database_password_secret', 'jwt_secret']:
        if not re.fullmatch(r'csm-demo-[a-zA-Z0-9_-]+', config[key]):
            raise Hold('Only dedicated demo secrets may be read.')
    return config


class Controller:
    def __init__(self, config, state_dir, *, execute=run, pause=time.sleep):
        self.config = validate_config(config)
        self.state_dir = Path(state_dir)
        self.state_dir.mkdir(mode=0o700, parents=True, exist_ok=True)
        self.execute, self.pause = execute, pause
        self.stage, self.source = 'preflight', None
        self.state = {'original': {}, 'candidates': {}, 'promoted': [], 'promotion_started': False}

    def save(self):
        self.state.update(source=self.source, stage=self.stage)
        path = self.state_dir / 'state.json'
        write_json(path, self.state)

    def cloud(self, *args, regional=True, raw=False):
        command = ['gcloud', *args, '--project=' + self.config['project'], '--quiet']
        if regional:
            command.append('--region=' + self.config['region'])
        if not raw:
            command.append('--format=json')
        output = self.execute(command)
        return output if raw else json.loads(output)

    def gh(self, endpoint):
        repo = os.environ['GITHUB_REPOSITORY']
        if not re.fullmatch(r'[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+', repo):
            raise Hold('The workflow repository is invalid.')
        request = urllib.request.Request(f'https://api.github.com/repos/{repo}/{endpoint}',
            headers={'Authorization': 'Bearer ' + os.environ['GH_TOKEN'],
                     'Accept': 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28'})
        with urllib.request.urlopen(request, timeout=60) as response:
            return json.loads(response.read())

    def production_source(self):
        # A newer failed/partial deployment must not be mistaken for an older
        # successful production state. Inspect the newest attempt, not the
        # newest success. Ignore feature-branch workflow_dispatch runs.
        runs = self.gh('actions/workflows/deploy.yml/runs?branch=main&per_page=20')['workflow_runs']
        runs = [item for item in runs if item['head_branch'] == 'main' and
                item.get('head_repository', {}).get('full_name') == os.environ['GITHUB_REPOSITORY']]
        runs.sort(key=lambda item: item.get('run_started_at') or item.get('created_at', ''), reverse=True)
        if not runs or runs[0]['status'] != 'completed' or runs[0]['conclusion'] != 'success':
            raise Hold('The latest production deployment is incomplete or unsuccessful.')
        source = runs[0]['head_sha']
        if not re.fullmatch(r'[a-f0-9]{40}', source):
            raise Hold('The production commit is invalid.')
        self.execute(['git', 'merge-base', '--is-ancestor', source, 'origin/main'])
        return source

    def secret(self, name):
        return self.cloud('secrets', 'versions', 'access', 'latest', '--secret=' + name,
                          regional=False, raw=True).strip()

    def database_snapshot(self):
        # The SQL login has only SELECT and SHOW VIEW on csm_demo. No production
        # credentials or application imports are available to this controller.
        from google.cloud.sql.connector import Connector
        password = self.secret(self.config['database_password_secret'])
        with Connector() as connector:
            connection = connector.connect(self.config['instance'], 'pymysql',
                user=self.config['database_user'], password=password, db='csm_demo')
            try:
                with connection.cursor() as cursor:
                    cursor.execute('SET SESSION TRANSACTION READ ONLY')
                    cursor.execute('SELECT DATABASE()')
                    if cursor.fetchone()[0] != 'csm_demo':
                        raise Hold('The verifier is not connected to the demo database.')
                    schema = {}
                    for label, query in SCHEMA_QUERIES.items():
                        cursor.execute(query, ('csm_demo',))
                        schema[label] = cursor.fetchall()
                    if not schema['columns'] or any(not row[1] for row in schema['views']):
                        raise Hold('The limited reader cannot inspect the complete demo schema.')
                    if any(row[3] not in (None, 'csm_demo') for row in schema['keys']):
                        raise Hold('A demo foreign key references another database.')
                    cursor.execute('SELECT id,user_email,tutor_name,role,departure_effective_on FROM tutors WHERE id=%s', (self.config['smoke_tutor_id'],))
                    tutor = cursor.fetchone()
                    if not tutor or tutor[3] != 'Super Admin' or (tutor[4] and tutor[4] < datetime.now(timezone.utc).date()):
                        raise Hold('The configured verification tutor is unavailable.')
                    cursor.execute('SELECT id,student_id FROM session_log WHERE enrollment_id IS NOT NULL ORDER BY id DESC LIMIT 1')
                    session = cursor.fetchone()
                    if not session:
                        raise Hold('The demo needs an existing student and session for smoke checks.')
                    return digest(schema), tutor, session
            finally:
                connection.close()

    def service(self, component):
        return self.cloud('run', 'services', 'describe', SERVICES[component])

    def revision(self, name):
        return self.cloud('run', 'revisions', 'describe', name)

    def reset_is_paused(self):
        job = self.cloud('scheduler', 'jobs', 'describe', self.config['reset_job'],
                         '--location=' + self.config['region'], regional=False)
        if job['state'] != 'PAUSED':
            raise Hold('The demo reset schedule differs from the approved paused state.')

    def inspect(self):
        schema, _, _ = self.database_snapshot()
        return {'expected_schema_digest': schema,
                'source_schema_digest': source_schema_digest('HEAD', execute=self.execute),
                'expected_runtime': {key: digest(runtime_spec(self.service(key))) for key in SERVICES}}

    def compatibility(self, source):
        policy = json.loads((ROOT / 'scripts/demo_update/policy.json').read_text())
        if source_schema_digest(source, execute=self.execute) != policy['source_schema_digest']:
            raise Hold('Schema-related source files changed. Review migrations and approve a new baseline.')
        schema, tutor, session = self.database_snapshot()
        if schema != self.config['expected_schema_digest']:
            raise Hold('The live demo schema differs from its approved baseline.')
        self.reset_is_paused()
        for component in SERVICES:
            service = self.service(component)
            if digest(runtime_spec(service)) != self.config['expected_runtime'][component]:
                raise Hold('Demo runtime settings differ from the approved baseline.')
            identity = service['spec']['template']['spec'].get('serviceAccountName', '')
            if not re.fullmatch(r'csm-demo(?:-[a-z0-9-]+)?@' + re.escape(self.config['project']) +
                                r'\.iam\.gserviceaccount\.com', identity):
                raise Hold('Both demo services require dedicated demo runtime identities.')
            revision = serving_revision(service)
            ready = self.revision(revision)
            if not any(c.get('type') == 'Ready' and c.get('status') == 'True' for c in ready['status']['conditions']):
                raise Hold('The currently serving demo revision is not ready.')
            self.state['original'][component] = {'revision': revision, 'runtime': runtime_spec(service),
                'url': service['status']['url'], 'source': ready['metadata'].get('labels', {}).get(SOURCE_LABEL)}
        backend = self.service('backend')
        env = {item['name']: item.get('value') for item in backend['spec']['template']['spec']['containers'][0].get('env', [])}
        required = {'DB_NAME': 'csm_demo', 'DB_USER': 'csm_demo_app', 'ARK_DEMO': '1', 'ENVIRONMENT': 'production'}
        if any(env.get(key) != value for key, value in required.items()):
            raise Hold('The backend is not configured as the isolated demo.')
        if not env.get('GOOGLE_CLIENT_ID'):
            raise Hold('Demo Google sign-in configuration is missing.')
        if any(env.get(key, 'false').lower() not in {'false', '0', ''} for key in
               ['BILLING_KMS_PREVIEW_ENABLED', 'BILLING_KMS_STOCK_STORAGE_ENABLED', 'BILLING_KMS_APPLY_ENABLED', 'BILLING_KMS_SYNC_ENABLED']):
            raise Hold('Live KMS integration is enabled. Review demo isolation before updating.')
        self.save()
        return env, tutor, session

    def previous_failure(self):
        page = 1
        while True:
            issues = self.gh(f'issues?state=all&creator=github-actions%5Bbot%5D&per_page=100&page={page}')
            for issue in issues:
                if issue.get('user', {}).get('login') != 'github-actions[bot]':
                    continue
                match = re.search(re.escape(ISSUE_MARKER) + r'(\{[^\n]+\}) -->', issue.get('body') or '')
                if match:
                    value = json.loads(match[1])
                    if value.get('source') == self.source and value.get('stage') in {'build', 'candidate', 'promotion', 'smoke'}:
                        return value
            if len(issues) < 100:
                break
            page += 1
        return None

    def build(self, env):
        export = self.state_dir / 'source'
        export.mkdir(exist_ok=True)
        # The archive is local trusted main history, never a PR workspace.
        archive = subprocess.check_output(['git', 'archive', self.source, 'webapp/backend', 'webapp/frontend', 'CHANGELOG.md'], cwd=ROOT)
        with tarfile.open(fileobj=io.BytesIO(archive)) as bundle:
            bundle.extractall(export, filter='data')
        (export / 'webapp/frontend/CHANGELOG.md').write_bytes((export / 'CHANGELOG.md').read_bytes())
        version = json.loads(self.execute(['git', 'show', f'{self.source}:.release-please-manifest.json']))['.']
        builds = {}
        for component in SERVICES:
            image = f"{self.config['region']}-docker.pkg.dev/{self.config['project']}/{self.config['artifact_repository']}/{component}:{self.source}"
            args = ['build']
            if component == 'frontend':
                values = {'NEXT_PUBLIC_API_URL': '/api', 'NEXT_PUBLIC_BACKEND_URL': '/api',
                    'NEXT_PUBLIC_GOOGLE_CLIENT_ID': env['GOOGLE_CLIENT_ID'], 'NEXT_PUBLIC_APP_VERSION': version,
                    'BACKEND_REWRITE_URL': self.state['original']['backend']['url'],
                    'NEXT_PUBLIC_SHARE_ORIGIN': self.config['frontend_origin'], 'NEXT_PUBLIC_BILLING_TEST_MODE': '1'}
                for key, value in values.items():
                    args += ['--build-arg', f'{key}={value}']
            args += ['-t', image, '.']
            config = {'steps': [{'name': 'gcr.io/cloud-builders/docker', 'args': args}], 'images': [image],
                'timeout': '1800s', 'serviceAccount': f"projects/{self.config['project']}/serviceAccounts/{self.config['build_service_account']}",
                'logsBucket': self.config['staging_bucket'] + '/logs', 'options': {'logging': 'GCS_ONLY'}}
            path = self.state_dir / (component + '-cloudbuild.json')
            path.write_text(json.dumps(config))
            builds[component] = self.cloud('builds', 'submit', str(export / 'webapp' / component),
                '--config=' + str(path), '--gcs-source-staging-dir=' + self.config['staging_bucket'] + '/sources', '--async')
        deadline = time.monotonic() + 2100
        images = {}
        while len(images) < len(builds):
            if time.monotonic() > deadline:
                raise RuntimeError('The demo build deadline expired.')
            for component, build in builds.items():
                if component in images:
                    continue
                current = self.cloud('builds', 'describe', build['id'])
                if current['status'] == 'SUCCESS':
                    item = current['results']['images'][0]
                    images[component] = item['name'].rsplit(':', 1)[0] + '@' + item['digest']
                elif current['status'] not in {'QUEUED', 'WORKING', 'PENDING'}:
                    raise RuntimeError('A dedicated demo image build failed.')
            if len(images) < len(builds):
                self.pause(20)
        return images, version

    def unchanged(self, component, *, expected_revision=None):
        current = self.service(component)
        if runtime_spec(current) != self.state['original'][component]['runtime']:
            raise Hold('Demo runtime settings changed during the update.')
        if serving_revision(current) != (expected_revision or self.state['original'][component]['revision']):
            raise Hold('Demo traffic changed outside this update.')
        return current

    def stage_candidates(self, images):
        for component in SERVICES:
            self.unchanged(component)
            self.cloud('run', 'deploy', SERVICES[component], '--image=' + images[component],
                '--no-traffic', '--tag=demo-candidate', '--update-labels=' + SOURCE_LABEL + '=' + self.source)
            current = self.unchanged(component)
            revision = current['status']['latestReadyRevisionName']
            ready = self.revision(revision)
            if ready['status']['imageDigest'] != images[component]:
                raise Hold('A candidate image digest does not match its successful build.')
            tag = next((item for item in current['status']['traffic'] if
                item.get('tag') == 'demo-candidate' and item.get('revisionName') == revision), None)
            if not tag or tag.get('percent', 0) or not tag.get('url'):
                raise Hold('The candidate is not isolated from normal demo traffic.')
            self.state['candidates'][component] = {'revision': revision, 'url': tag['url']}
            self.save()

    def request(self, url, token=None):
        headers = {'Cookie': 'access_token=' + token} if token else {}
        with urllib.request.urlopen(urllib.request.Request(url, headers=headers), timeout=60) as response:
            if response.status != 200:
                raise RuntimeError('A demo smoke request failed.')
            return json.loads(response.read())

    def smoke(self, tutor, session, version, *, candidate):
        from jose import jwt
        now = datetime.now(timezone.utc)
        key = self.secret(self.config['jwt_secret'])
        token = jwt.encode({'sub': str(tutor[0]), 'email': tutor[1], 'name': tutor[2], 'role': tutor[3],
            'iat': now, 'exp': now + timedelta(minutes=15)}, key, algorithm='HS256')
        urls = self.state['candidates'] if candidate else self.state['original']
        backend = urls['backend']['url']
        frontend = urls['frontend']['url']
        if self.request(backend + '/health').get('database') != 'connected':
            raise RuntimeError('The candidate cannot reach the demo database.')
        for path in ['/api/auth/me', '/api/billing/options', '/api/billing/settings',
                     f'/api/students/{session[1]}', f'/api/sessions/{session[0]}']:
            self.request(backend + path, token)
        payload = {'token': token, 'frontend': frontend, 'backend': backend if candidate else None,
                   'version': version, 'studentId': session[1], 'sessionId': session[0]}
        self.execute(browser_command('smoke.cjs', os.environ.get('DEMO_BROWSER_IMAGE')), input=json.dumps(payload))

    def promote(self):
        self.state['promotion_started'] = True
        self.save()
        for component in SERVICES:
            self.unchanged(component)
            revision = self.state['candidates'][component]['revision']
            self.cloud('run', 'services', 'update-traffic', SERVICES[component], '--to-revisions=' + revision + '=100')
            self.state['promoted'].append(component)
            self.save()
            self.unchanged(component, expected_revision=revision)

    def recover(self):
        # A promotion command can succeed remotely even if its local process
        # fails. Inspect traffic for BOTH services instead of trusting a list
        # of commands which returned successfully.
        for component in reversed(list(SERVICES)):
            if component not in self.state['original']:
                continue
            current = self.service(component)
            original = self.state['original'][component]
            serving = serving_revision(current)
            candidate = self.state['candidates'].get(component, {}).get('revision')
            if serving == candidate and serving != original['revision']:
                if runtime_spec(current) != original['runtime']:
                    raise Hold('Settings changed outside this update. Traffic recovery needs review.')
                self.cloud('run', 'services', 'update-traffic', SERVICES[component], '--to-revisions=' + original['revision'] + '=100')
                self.unchanged(component)
            elif serving != original['revision']:
                raise Hold('Traffic changed outside this update. Recovery needs review.')
        self.state['recovered'] = True
        self.save()

    def reconcile(self, *, retry=False):
        accounts = self.cloud('auth', 'list', '--filter=status:ACTIVE', regional=False)
        if {account['account'] for account in accounts} != {self.config['updater_service_account']}:
            raise Hold('The active identity is not the dedicated demo updater.')
        self.source = self.production_source()
        env, tutor, session = self.compatibility(self.source)
        if all(item['source'] == self.source for item in self.state['original'].values()):
            if self.request(self.state['original']['backend']['url'] + '/health').get('database') != 'connected':
                raise Hold('The current demo database health check failed.')
            return 'current'
        previous = self.previous_failure()
        if previous and not retry:
            self.stage = previous['stage']
            raise Hold('This production commit already failed an automatic attempt. Review it before a manual retry.')
        self.stage = 'build'
        self.save()
        images, version = self.build(env)
        # Production may have advanced during a long build. Defer to the next
        # trigger instead of promoting an obsolete or partially deployed source.
        if self.production_source() != self.source:
            raise Hold('Production changed during the build. The next run will reconcile it.')
        self.stage = 'candidate'
        self.save()
        self.stage_candidates(images)
        self.stage = 'smoke'
        self.save()
        self.smoke(tutor, session, version, candidate=True)
        if self.production_source() != self.source:
            raise Hold('Production changed during candidate checks. The next run will reconcile it.')
        if self.database_snapshot()[0] != self.config['expected_schema_digest']:
            raise Hold('The demo schema changed during candidate checks.')
        self.stage = 'promotion'
        self.save()
        self.promote()
        self.stage = 'smoke'
        self.save()
        self.smoke(tutor, session, version, candidate=False)
        self.reset_is_paused()
        for component in SERVICES:
            self.unchanged(component, expected_revision=self.state['candidates'][component]['revision'])
        self.state['complete'] = True
        self.save()
        return 'updated'


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--inspect', action='store_true', help='Print only fingerprints for an explicitly reviewed baseline.')
    parser.add_argument('--recover', action='store_true')
    parser.add_argument('--retry', action='store_true')
    parser.add_argument('--probe-browser', action='store_true', help='Check the pinned browser container without cloud configuration or credentials.')
    parser.add_argument('--state-dir', required=True)
    args = parser.parse_args()
    if args.probe_browser:
        print(run(browser_command('probe.cjs', os.environ.get('DEMO_BROWSER_IMAGE', BROWSER_IMAGE))).strip())
        return 0
    state_dir = Path(args.state_dir)
    result = {'status': 'failed', 'stage': 'configuration', 'source': None,
              'reason': 'Demo automation could not start. Check the private runner configuration.'}
    controller = None
    try:
        controller = Controller(json.loads(os.environ.get('DEMO_UPDATE_CONFIG', '{}')), state_dir)
        if args.recover:
            path = state_dir / 'state.json'
            if path.exists():
                controller.state = json.loads(path.read_text())
                controller.source = controller.state.get('source')
                controller.stage = controller.state.get('stage', 'recovery')
                if not controller.state.get('complete'):
                    controller.recover()
            return 0
        if args.inspect:
            print(json.dumps(controller.inspect(), indent=2))
            return 0
        result['status'] = controller.reconcile(retry=args.retry)
        result['reason'] = 'The demo matches the successfully deployed production source.'
    except Exception as error:
        result['status'] = 'held' if isinstance(error, Hold) else 'failed'
        result['reason'] = str(error) if isinstance(error, Hold) else 'The automatic update failed. Review the runner logs before retrying.'
        if args.recover:
            result['recovery_failed'] = True
            result['reason'] = 'An interrupted demo update needs manual traffic recovery.'
        if controller and controller.state['original'] and not args.recover:
            try:
                controller.recover()
            except Exception:
                result['reason'] = 'The update failed and traffic recovery needs manual review.'
                result['recovery_failed'] = True
    if controller:
        result.update(stage=controller.stage, source=controller.source)
    state_dir.mkdir(mode=0o700, parents=True, exist_ok=True)
    write_json(state_dir / 'result.json', result)
    print(json.dumps(result))
    return 0 if result['status'] in {'updated', 'current', 'held'} and not result.get('recovery_failed') else 1


if __name__ == '__main__':
    raise SystemExit(main())
