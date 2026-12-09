import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

test('the CLI reports the outcome of the current SDK run', async (t) => {
  const cwd = mkdtempSync(join(tmpdir(), 'resume-generator-'));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  for (const file of ['package.json', 'resume-generator.ts']) {
    copyFileSync(new URL(file, import.meta.url), join(cwd, file));
  }
  const sdk = join(cwd, 'node_modules', '@anthropic-ai', 'claude-agent-sdk');
  mkdirSync(sdk, { recursive: true });
  writeFileSync(join(sdk, 'index.js'), `
    exports.query = async function* () {
      const result = JSON.parse(process.env.SDK_RESULT);
      if (result.subtype === 'success' && !result.is_error) {
        require('node:fs').writeFileSync('agent/custom_scripts/resume.docx', 'Jane Doe');
      }
      yield result;
    };
  `);

  const resume = join(cwd, 'agent', 'custom_scripts', 'resume.docx');
  const result = {
    type: 'result', uuid: '00000000-0000-4000-8000-000000000001', session_id: '00000000-0000-4000-8000-000000000002',
    duration_ms: 10, duration_api_ms: 8, num_turns: 1, total_cost_usd: 0, modelUsage: {}, permission_denials: [],
    usage: { input_tokens: 1, output_tokens: 1, cache_creation_input_tokens: 0, cache_read_input_tokens: 0 },
  };
  function run(person, outcome) {
    return spawnSync(process.execPath, ['--import', import.meta.resolve('tsx'), 'resume-generator.ts', person], {
      cwd, encoding: 'utf8', env: { ...process.env, SDK_RESULT: JSON.stringify({ ...result, ...outcome }) },
    });
  }

  await t.test('success', () => {
    const saved = run('Jane Doe', { subtype: 'success', is_error: false, result: 'Done' });
    assert.equal(saved.status, 0, saved.stderr);
    assert.match(saved.stdout, /Resume saved to/);
    assert.equal(readFileSync(resume, 'utf8'), 'Jane Doe');
  });

  for (const [outcome, reason] of [
    [{ subtype: 'error_max_turns', is_error: false, errors: [] }, /error_max_turns/],
    [{ subtype: 'success', is_error: true, result: 'Could not generate resume' }, /Could not generate resume/],
  ]) {
    await t.test(reason.source, () => {
      const failed = run('Alex Doe', outcome);
      assert.equal(failed.status, 1, failed.stderr + failed.stdout);
      assert.match(failed.stderr, reason);
      assert.doesNotMatch(failed.stdout, /Resume saved to/);
      assert.equal(readFileSync(resume, 'utf8'), 'Jane Doe');
    });
  }
});
