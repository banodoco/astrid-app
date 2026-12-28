#!/usr/bin/env python3
"""Validate focused-proof selectors and run each separately with a JUnit report."""
import os
import re
import subprocess
import sys
import unittest
import xml.etree.ElementTree as ET
from pathlib import Path

KIND = 'app'

VITEST_FILE = r"(?:src|config/vite|supabase/functions)/(?:[A-Za-z0-9_][A-Za-z0-9_.-]*/)*[A-Za-z0-9_][A-Za-z0-9_.-]*\.test\.tsx?"
# These run under Node's built-in test runner (`node --test`), never under Vitest.
NODE_TEST_FILE = r"scripts/(?:[A-Za-z0-9_][A-Za-z0-9_.-]*/)*[A-Za-z0-9_][A-Za-z0-9_.-]*\.test\.mjs"

def selectors(value):
    words = value.split()
    if not words:
        raise ValueError("empty Proof selector list")
    for word in words:
        if KIND == "python":
            pattern = r"tests/(?:[A-Za-z0-9_][A-Za-z0-9_.-]*/)*[A-Za-z0-9_][A-Za-z0-9_.-]*\.py(?:::[A-Za-z0-9_][A-Za-z0-9_]*(?:\[[A-Za-z0-9_.-]+\])?)*"
        else:
            pattern = f"{VITEST_FILE}|{NODE_TEST_FILE}"
        if not re.fullmatch(pattern, word) or any(part in ('.', '..') for part in word.split('/')):
            raise ValueError(f"invalid selector: {word!r}")
    return words

def trailer(message):
    # git's trailer parser excludes lookalikes in the body and handles the final block.
    p = subprocess.run(['git', 'interpret-trailers', '--parse'], input=message, text=True, capture_output=True, check=True)
    values = [line[6:].strip() for line in p.stdout.splitlines() if line.lower().startswith('proof:')]
    if len(values) != 1:
        raise ValueError('expected exactly one Proof: trailer')
    return values[0]

def command_for(selector, report):
    """Return (command, extra_env) running one selector and writing its JUnit report."""
    if KIND == 'python':
        return [sys.executable, '-m', 'pytest', '-q', '-rA', selector, f'--junitxml={report}'], {}
    if re.fullmatch(NODE_TEST_FILE, selector):
        # Node 20.11+ ships the junit reporter; it emits one <testcase> per test.
        return ['node', '--test', '--test-reporter=junit', f'--test-reporter-destination={report}', selector], {}
    return ['./node_modules/.bin/vitest', 'run', '--config', '.github/focused-proof.config.ts', '--reporter=default', '--reporter=junit', f'--outputFile.junit={report}'], {'FOCUSED_PROOF_FILE': selector}

def run():
    explicit = os.environ.get('PROOF_SELECTORS', '')
    message = subprocess.check_output(['git', 'show', '-s', '--format=%B', 'HEAD'], text=True)
    chosen = selectors(explicit if explicit.strip() else trailer(message))
    reports = Path(os.environ['REPORT_DIR'])
    reports.mkdir(parents=True, exist_ok=True)
    failed = False
    for index, selector in enumerate(chosen):
        report = reports / f'proof-{index + 1}.xml'
        command, extra_env = command_for(selector, report)
        env = dict(os.environ, **extra_env)
        print(f'Running {selector}', flush=True)
        result = subprocess.run(command, env=env)
        try:
            cases = ET.parse(report).getroot().findall('.//testcase')
            executed = sum(case.find('skipped') is None for case in cases)
            if not executed:
                print(f'{selector}: no test ran', file=sys.stderr)
                failed = True
        except (OSError, ET.ParseError) as exc:
            print(f'{selector}: missing or invalid report: {exc}', file=sys.stderr)
            failed = True
        failed |= result.returncode != 0
    return int(failed)

class SelectorTests(unittest.TestCase):
    def test_valid(self):
        example = 'tests/test_example.py::TestThing::test_case[param-1]' if KIND == 'python' else 'src/example.test.tsx'
        self.assertEqual(selectors(example), [example])
    def test_valid_node_test_files(self):
        if KIND == 'python':
            self.skipTest('app selectors only')
        for value in ('scripts/check-before-push.test.mjs', 'scripts/quality/check-no-remote-hosts.test.mjs'):
            self.assertEqual(selectors(value), [value])
    def test_reject(self):
        for value in ('', '--help', '../tests/test_a.py', 'tests/../test_x.py', 'src/a.test.ts;touch', 'src/a.test.ts\n--help'):
            with self.subTest(value=value), self.assertRaises(ValueError): selectors(value)
    def test_reject_node_test_lookalikes(self):
        if KIND == 'python':
            self.skipTest('app selectors only')
        for value in ('scripts/a.test.mjs;touch', 'scripts/a.test.mjs\n--help', 'scripts/../a.test.mjs', 'scripts/./a.test.mjs', 'scripts/a.test.js', 'scripts/a.test.mjs/extra', 'scripts/.test.mjs'):
            with self.subTest(value=value), self.assertRaises(ValueError): selectors(value)
    def test_command_for_routes_node_test_files_to_node(self):
        if KIND == 'python':
            self.skipTest('app selectors only')
        command, env = command_for('scripts/quality/check-no-remote-hosts.test.mjs', 'report.xml')
        self.assertEqual(command, ['node', '--test', '--test-reporter=junit', '--test-reporter-destination=report.xml', 'scripts/quality/check-no-remote-hosts.test.mjs'])
        self.assertEqual(env, {})
    def test_command_for_keeps_vitest_selectors_on_vitest(self):
        if KIND == 'python':
            self.skipTest('app selectors only')
        command, env = command_for('src/example.test.tsx', 'report.xml')
        self.assertEqual(command, ['./node_modules/.bin/vitest', 'run', '--config', '.github/focused-proof.config.ts', '--reporter=default', '--reporter=junit', '--outputFile.junit=report.xml'])
        self.assertEqual(env, {'FOCUSED_PROOF_FILE': 'src/example.test.tsx'})
    def test_trailer(self):
        self.assertEqual(trailer('Subject\n\nProof: one two\n'), 'one two')
        for message in ('Subject\n\nbody Proof: nope\n', 'Subject\n\nProof: a\nProof: b\n'):
            with self.assertRaises(ValueError): trailer(message)

if __name__ == '__main__':
    if sys.argv[1:] == ['--self-test']:
        unittest.main(argv=[sys.argv[0]])
    else:
        try: sys.exit(run())
        except (ValueError, subprocess.CalledProcessError) as exc:
            print(f'focused proof: {exc}', file=sys.stderr)
            sys.exit(1)
