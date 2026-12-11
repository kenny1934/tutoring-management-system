"""Safety tests use in-memory cloud state and never open a database or server."""
from copy import deepcopy
import importlib.util
import json
import os
from pathlib import Path
import tempfile
import contextlib
import io
import unittest
from unittest.mock import patch
from unittest.mock import Mock

MODULE = Path(__file__).resolve().parents[1] / 'update.py'
spec = importlib.util.spec_from_file_location('demo_update', MODULE)
update = importlib.util.module_from_spec(spec)
spec.loader.exec_module(update)
SOURCE = 'a' * 40
OTHER = 'b' * 40


def config():
    return {'project': 'example-demo-project', 'region': 'asia-east2', 'artifact_repository': 'csm-demo',
            'staging_bucket': 'gs://example-demo-builds',
            'build_service_account': 'csm-demo-build@example-demo-project.iam.gserviceaccount.com',
            'updater_service_account': 'csm-demo-update@example-demo-project.iam.gserviceaccount.com',
            'instance': 'example-demo-project:asia-east2:example-instance', 'database_user': 'csm_demo_verify',
            'database_password_secret': 'csm-demo-verify-password', 'jwt_secret': 'csm-demo-jwt-secret',
            'smoke_tutor_id': 5, 'expected_schema_digest': 'c' * 64,
            'expected_runtime': {'backend': 'd' * 64, 'frontend': 'e' * 64},
            'frontend_origin': 'https://csm-demo.example.invalid', 'reset_job': 'csm-demo-reset'}


def service(component):
    env = [{'name': key, 'value': value} for key, value in {
        'DB_NAME': 'csm_demo', 'DB_USER': 'csm_demo_app', 'ENVIRONMENT': 'production', 'ARK_DEMO': '1',
        'GOOGLE_CLIENT_ID': 'example-client', 'BILLING_DEMO_DATE': '2026-02-15',
    }.items()] if component == 'backend' else []
    return {'spec': {'template': {'spec': {'containers': [{'image': 'old-image', 'env': env}],
        'serviceAccountName': 'csm-demo-runtime@example-demo-project.iam.gserviceaccount.com'}}}, 'status': {
        'url': f'https://example-{component}.run.app', 'latestReadyRevisionName': component + '-old',
        'traffic': [{'revisionName': component + '-old', 'percent': 100, 'latestRevision': True}]}}


class FakeController(update.Controller):
    def __init__(self, state_dir):
        self.services = {component: service(component) for component in update.SERVICES}
        cfg = config()
        cfg['expected_runtime'] = {component: update.digest(update.runtime_spec(value))
                                   for component, value in self.services.items()}
        super().__init__(cfg, state_dir)
        self.events, self.failures = [], set()
        self.sources = [SOURCE]
        self.schema = cfg['expected_schema_digest']
        self.revisions = {component + '-old': {'metadata': {'labels': {}},
            'status': {'imageDigest': 'old-image', 'conditions': [{'type': 'Ready', 'status': 'True'}]}}
            for component in update.SERVICES}
        self.issues = []
        self.reset_state = 'PAUSED'

    def production_source(self):
        return self.sources.pop(0) if len(self.sources) > 1 else self.sources[0]

    def database_snapshot(self):
        return self.schema, (5, 'example@example.invalid', 'Example Tutor', 'Super Admin', None), (1, 2)

    def gh(self, endpoint):
        return self.issues

    def build(self, env):
        self.events.append('build')
        if 'build' in self.failures:
            raise RuntimeError('simulated failure')
        return {key: f'example-{key}@sha256:' + 'f' * 64 for key in update.SERVICES}, '1.0.0'

    def smoke(self, *args, candidate):
        self.events.append('candidate-smoke' if candidate else 'live-smoke')
        if ('candidate-smoke' if candidate else 'live-smoke') in self.failures:
            raise RuntimeError('simulated failure')

    def request(self, *args):
        return {'database': 'connected'}

    def cloud(self, *args, **kwargs):
        if args[:2] == ('auth', 'list'):
            return [{'account': self.config['updater_service_account']}]
        if args[:3] == ('scheduler', 'jobs', 'describe'):
            return {'state': self.reset_state}
        if args[:3] == ('run', 'services', 'describe'):
            return deepcopy(self.services[args[3].removeprefix('csm-demo-')])
        if args[:3] == ('run', 'revisions', 'describe'):
            return deepcopy(self.revisions[args[3]])
        if args[:2] == ('run', 'deploy'):
            component = args[2].removeprefix('csm-demo-')
            self.events.append('stage-' + component)
            assert '--no-traffic' in args and '--tag=demo-candidate' in args
            current = self.services[component]
            revision = component + '-new'
            image = next(value.split('=', 1)[1] for value in args if value.startswith('--image='))
            current['spec']['template']['spec']['containers'][0]['image'] = image
            current['status']['latestReadyRevisionName'] = revision
            current['status']['traffic'].append({'revisionName': revision, 'percent': 0,
                'tag': 'demo-candidate', 'url': f'https://candidate-{component}.run.app'})
            self.revisions[revision] = {'metadata': {'labels': {update.SOURCE_LABEL: SOURCE}},
                'status': {'imageDigest': image, 'conditions': [{'type': 'Ready', 'status': 'True'}]}}
            return {}
        if args[:3] == ('run', 'services', 'update-traffic'):
            component = args[3].removeprefix('csm-demo-')
            target = next(value for value in args if value.startswith('--to-revisions='))
            revision = target.split('=', 1)[1].rsplit('=', 1)[0]
            self.events.append('traffic-' + revision)
            current = self.services[component]
            tag = next(item for item in current['status']['traffic'] if item.get('tag'))
            current['status']['traffic'] = [{'revisionName': revision, 'percent': 100}, {**tag, 'percent': 0}]
            if 'remote-promotion' in self.failures and revision == 'frontend-new':
                self.failures.remove('remote-promotion')
                raise RuntimeError('The remote promotion succeeded but its local command failed.')
            return {}
        raise AssertionError(args)


class SafetyTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.controller = FakeController(self.temp.name)
        policy = json.loads((update.ROOT / 'scripts/demo_update/policy.json').read_text())
        patcher = patch.object(update, 'source_schema_digest', return_value=policy['source_schema_digest'])
        patcher.start()
        self.addCleanup(patcher.stop)

    def assert_original_traffic(self):
        for component in update.SERVICES:
            self.assertEqual(update.serving_revision(self.controller.service(component)), component + '-old')

    def attempt_and_recover(self):
        try:
            return self.controller.reconcile()
        except (RuntimeError, update.Hold):
            self.controller.recover()
            raise

    def test_success_tests_candidates_before_any_promotion(self):
        self.assertEqual(self.controller.reconcile(), 'updated')
        self.assertEqual(self.controller.events, ['build', 'stage-backend', 'stage-frontend',
            'candidate-smoke', 'traffic-backend-new', 'traffic-frontend-new', 'live-smoke'])
        self.assertTrue(self.controller.state['complete'])

    def test_browser_receives_only_the_short_lived_token_over_stdin(self):
        self.controller.state['candidates'] = {
            component: {'url': f'https://candidate-{component}.example.invalid'}
            for component in update.SERVICES}
        self.controller.secret = Mock(return_value='synthetic-demo-signing-key')
        self.controller.execute = Mock(return_value='')
        with patch.dict(os.environ, {'DEMO_BROWSER_IMAGE': update.BROWSER_IMAGE}):
            update.Controller.smoke(self.controller,
                (5, 'example@example.invalid', 'Example Tutor', 'Super Admin', None), (1, 2), '1.0.0', candidate=True)
        args, kwargs = self.controller.execute.call_args
        payload = json.loads(kwargs['input'])
        self.assertEqual(args[0][0], 'docker')
        self.assertIn('token', payload)
        self.assertNotIn(payload['token'], ' '.join(args[0]))
        self.assertNotIn('synthetic-demo-signing-key', ' '.join(args[0]))
        self.assertNotIn('--env', args[0])

    def test_live_schema_drift_holds_before_building(self):
        self.controller.schema = '0' * 64
        with self.assertRaises(update.Hold):
            self.controller.reconcile()
        self.assertEqual(self.controller.events, [])
        self.assert_original_traffic()

    def test_migration_source_change_holds_before_building(self):
        with patch.object(update, 'source_schema_digest', return_value='0' * 64):
            with self.assertRaises(update.Hold):
                self.controller.reconcile()
        self.assertEqual(self.controller.events, [])

    def test_changed_runtime_holds_before_building(self):
        self.controller.services['backend']['spec']['template']['spec']['containers'][0]['env'].append(
            {'name': 'OUTSIDE_CHANGE', 'value': 'true'})
        with self.assertRaises(update.Hold):
            self.controller.reconcile()
        self.assertEqual(self.controller.events, [])

    def test_reset_resume_holds_before_building(self):
        self.controller.reset_state = 'ENABLED'
        with self.assertRaises(update.Hold):
            self.controller.reconcile()
        self.assertEqual(self.controller.events, [])

    def test_shared_runtime_identity_is_rejected_even_if_its_fingerprint_was_approved(self):
        current = self.controller.services['frontend']
        current['spec']['template']['spec']['serviceAccountName'] = '123-compute@developer.gserviceaccount.com'
        self.controller.config['expected_runtime']['frontend'] = update.digest(update.runtime_spec(current))
        with self.assertRaises(update.Hold):
            self.controller.reconcile()
        self.assertEqual(self.controller.events, [])

    def test_recovery_failure_is_not_reported_as_a_successful_hold(self):
        self.controller.state['original']['backend'] = {'revision': 'backend-old'}
        self.controller.reconcile = Mock(side_effect=update.Hold('An update was held.'))
        self.controller.recover = Mock(side_effect=update.Hold('Recovery needs review.'))
        with patch.object(update, 'Controller', return_value=self.controller), \
             patch('sys.argv', ['update.py', '--state-dir', self.temp.name]), \
             contextlib.redirect_stdout(io.StringIO()):
            self.assertEqual(update.main(), 1)
        result = json.loads((Path(self.temp.name) / 'result.json').read_text())
        self.assertTrue(result['recovery_failed'])

    def test_build_failure_preserves_both_serving_revisions(self):
        self.controller.failures.add('build')
        with self.assertRaises(RuntimeError):
            self.attempt_and_recover()
        self.assert_original_traffic()

    def test_candidate_failure_never_promotes(self):
        self.controller.failures.add('candidate-smoke')
        with self.assertRaises(RuntimeError):
            self.attempt_and_recover()
        self.assert_original_traffic()
        self.assertFalse(any(item.startswith('traffic-') for item in self.controller.events))

    def test_post_promotion_failure_restores_both_previous_revisions(self):
        self.controller.failures.add('live-smoke')
        with self.assertRaises(RuntimeError):
            self.attempt_and_recover()
        self.assert_original_traffic()
        self.assertTrue(self.controller.state['recovered'])

    def test_an_operator_rollback_during_final_smoke_is_not_marked_complete(self):
        original = self.controller.smoke
        def operator_rollback(*args, candidate):
            original(*args, candidate=candidate)
            if not candidate:
                self.controller.services['frontend']['status']['traffic'] = [
                    {'revisionName': 'frontend-old', 'percent': 100}]
        self.controller.smoke = operator_rollback
        with self.assertRaises(update.Hold):
            self.attempt_and_recover()
        self.assert_original_traffic()
        self.assertFalse(self.controller.state.get('complete'))

    def test_remote_success_with_local_error_still_recovers_both(self):
        self.controller.failures.add('remote-promotion')
        with self.assertRaises(RuntimeError):
            self.attempt_and_recover()
        self.assert_original_traffic()

    def test_external_traffic_change_is_not_overwritten_by_recovery(self):
        self.controller.reconcile()
        self.controller.services['frontend']['status']['traffic'] = [{'revisionName': 'someone-elses-revision', 'percent': 100}]
        with self.assertRaises(update.Hold):
            self.controller.recover()
        self.assertEqual(update.serving_revision(self.controller.service('frontend')), 'someone-elses-revision')

    def test_new_production_during_build_defers_without_candidates(self):
        self.controller.sources = [SOURCE, OTHER]
        with self.assertRaises(update.Hold):
            self.controller.reconcile()
        self.assertEqual(self.controller.events, ['build'])

    def test_new_production_during_smoke_never_promotes(self):
        self.controller.sources = [SOURCE, SOURCE, OTHER]
        with self.assertRaises(update.Hold):
            self.controller.reconcile()
        self.assert_original_traffic()

    def test_duplicate_commit_skips_build_even_when_version_number_is_same(self):
        for revision in self.controller.revisions.values():
            revision['metadata']['labels'][update.SOURCE_LABEL] = SOURCE
        self.assertEqual(self.controller.reconcile(), 'current')
        self.assertEqual(self.controller.events, [])

    def test_prior_failed_source_needs_explicit_manual_retry(self):
        self.controller.issues = [{'user': {'login': 'github-actions[bot]'},
            'body': update.ISSUE_MARKER + json.dumps({'source': SOURCE, 'stage': 'smoke'}) + ' -->'}]
        with self.assertRaises(update.Hold):
            self.controller.reconcile()
        self.assertEqual(self.controller.events, [])
        self.assertEqual(self.controller.reconcile(retry=True), 'updated')

    def test_schema_change_after_candidate_checks_holds(self):
        original = self.controller.smoke
        def change_schema(*args, **kwargs):
            original(*args, **kwargs)
            self.controller.schema = '0' * 64
        self.controller.smoke = change_schema
        with self.assertRaises(update.Hold):
            self.controller.reconcile()
        self.assert_original_traffic()


class BoundaryTests(unittest.TestCase):
    def test_browser_diagnostics_publish_only_fixed_routes_and_numeric_counters(self):
        for route, expected in [('/students/:id', True), ('/students/private-name', False)]:
            process = type('Result', (), {'returncode': 1, 'stdout': '', 'stderr': json.dumps({
                'check': {'route': route, 'errors': 1, 'token': 'private-token'}})})()
            output = io.StringIO()
            with patch.object(update.subprocess, 'run', return_value=process), contextlib.redirect_stdout(output):
                with self.assertRaises(RuntimeError): update.run(['node', '/verifier/smoke.cjs'])
            self.assertNotIn('private-token', output.getvalue())
            self.assertNotIn('private-name', output.getvalue())
            self.assertEqual('browser_route' in output.getvalue(), expected)

    def test_browser_container_mounts_only_verifier_code_and_dependencies(self):
        command = update.browser_command('smoke.cjs', update.BROWSER_IMAGE)
        self.assertEqual(command[:4], ['docker', 'run', '--rm', '-i'])
        mounts = [command[i + 1] for i, arg in enumerate(command) if arg == '--mount']
        self.assertEqual(len(mounts), 2)
        self.assertTrue(all(mount.endswith(',readonly') for mount in mounts))
        self.assertTrue(any('/scripts/demo_update,target=' in mount for mount in mounts))
        self.assertTrue(any('/webapp/frontend/node_modules,target=' in mount for mount in mounts))
        self.assertNotIn('DEMO_UPDATE_CONFIG', ' '.join(command))
        self.assertNotIn('access_token', ' '.join(command))
        self.assertEqual(command[-1], '/work/scripts/demo_update/smoke.cjs')

    def test_browser_container_rejects_other_images_and_entry_points(self):
        with self.assertRaises(update.Hold): update.browser_command('smoke.cjs', 'unknown-image')
        with self.assertRaises(update.Hold): update.browser_command('../../credentials.json', update.BROWSER_IMAGE)

    def test_failed_commands_do_not_publish_credentials_or_private_output(self):
        process = type('Result', (), {'returncode': 1, 'stdout': 'private-output', 'stderr': 'private-password'})()
        output = io.StringIO()
        with patch.object(update.subprocess, 'run', return_value=process), contextlib.redirect_stdout(output):
            with self.assertRaises(RuntimeError) as error:
                update.run(['gcloud', 'secrets', 'versions'])
        self.assertNotIn('private-output', output.getvalue() + str(error.exception))
        self.assertNotIn('private-password', output.getvalue() + str(error.exception))

    def test_journal_replacement_is_private_and_always_valid_json(self):
        with tempfile.TemporaryDirectory() as directory:
            file = Path(directory) / 'state.json'
            update.write_json(file, {'revision': 'old'})
            update.write_json(file, {'revision': 'new'})
            self.assertEqual(json.loads(file.read_text()), {'revision': 'new'})
            self.assertEqual(file.stat().st_mode & 0o777, 0o600)
            self.assertFalse(file.with_suffix('.tmp').exists())

    def test_config_rejects_production_accounts_secrets_and_shared_artifact_targets(self):
        changes = [('updater_service_account', '123-compute@developer.gserviceaccount.com'),
            ('build_service_account', 'production@example-demo-project.iam.gserviceaccount.com'),
            ('database_user', 'production_user'), ('database_password_secret', 'production-password'),
            ('artifact_repository', 'tutoring-backend'), ('frontend_origin', 'https://csm.example.invalid'),
            ('reset_job', 'production-reset'), ('expected_schema_digest', ''),
            ('instance', 'other-project:asia-east2:instance')]
        for key, value in changes:
            with self.subTest(key=key):
                candidate = config(); candidate[key] = value
                with self.assertRaises(update.Hold): update.validate_config(candidate)

    def test_latest_failed_production_run_never_falls_back_to_older_success(self):
        with tempfile.TemporaryDirectory() as directory:
            controller = update.Controller(config(), directory, execute=lambda *args: '')
            controller.gh = lambda endpoint: {'workflow_runs': [
                {'head_branch': 'main', 'head_repository': {'full_name': 'example/repo'},
                 'status': 'completed', 'conclusion': 'failure', 'head_sha': OTHER, 'run_started_at': '2026-02-02'},
                {'head_branch': 'main', 'head_repository': {'full_name': 'example/repo'},
                 'status': 'completed', 'conclusion': 'success', 'head_sha': SOURCE, 'run_started_at': '2026-02-01'}]}
            with patch.dict(os.environ, {'GITHUB_REPOSITORY': 'example/repo'}):
                with self.assertRaises(update.Hold): controller.production_source()

    def test_runtime_fingerprint_tracks_secrets_identity_and_resources_but_not_image(self):
        original = service('backend'); changed = deepcopy(original)
        changed['spec']['template']['spec']['containers'][0]['image'] = 'new-image'
        self.assertEqual(update.runtime_spec(original), update.runtime_spec(changed))
        changed['spec']['template']['spec']['serviceAccountName'] = 'other-account'
        self.assertNotEqual(update.runtime_spec(original), update.runtime_spec(changed))

    def test_runtime_fingerprint_tracks_scaling_ingress_and_sql_attachment(self):
        for key, where in [('autoscaling.knative.dev/maxScale', 'template'),
                           ('run.googleapis.com/cloudsql-instances', 'template'),
                           ('run.googleapis.com/ingress', 'service')]:
            with self.subTest(key=key):
                original = service('backend'); changed = deepcopy(original)
                metadata = changed.setdefault('metadata', {}) if where == 'service' else changed['spec']['template'].setdefault('metadata', {})
                metadata['annotations'] = {key: 'changed'}
                self.assertNotEqual(update.runtime_spec(original), update.runtime_spec(changed))

    def test_machine_generated_operation_metadata_does_not_hold_an_update(self):
        original = service('backend'); changed = deepcopy(original)
        changed['metadata'] = {'annotations': {'run.googleapis.com/operation-id': 'new-operation',
            'run.googleapis.com/client-version': 'new-cli'}}
        self.assertEqual(update.runtime_spec(original), update.runtime_spec(changed))

    def test_schema_inventory_detects_added_sql_and_model_files(self):
        inventory = ['database/migrations/001.sql', 'webapp/backend/models.py', 'webapp/frontend/page.tsx']
        def execute(args):
            return '\n'.join(inventory) if args[1] == 'ls-tree' else args[-1]
        before = update.source_schema_digest(SOURCE, execute=execute)
        inventory.append('webapp/frontend/another.tsx')
        self.assertEqual(update.source_schema_digest(SOURCE, execute=execute), before)
        inventory.append('database/migrations/002.sql')
        self.assertNotEqual(update.source_schema_digest(SOURCE, execute=execute), before)
        inventory.pop(); inventory.append('webapp/backend/billing/models.py')
        self.assertNotEqual(update.source_schema_digest(SOURCE, execute=execute), before)


if __name__ == '__main__':
    unittest.main()
