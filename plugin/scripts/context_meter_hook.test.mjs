import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { handleContextMeter } from './context_meter_hook.mjs';

function makeTranscript(dir, stepIndex, inputTokens, cacheReadTokens) {
  const transcript = join(dir, 'transcript.jsonl');
  const line = JSON.stringify({
    step_index: stepIndex,
    type: 'PLANNER_RESPONSE',
    model: 'gemini-4-neon-high',
    input_tokens: inputTokens,
    cache_read_tokens: cacheReadTokens,
    output_tokens: 200,
  });
  writeFileSync(transcript, `${line}\n`, 'utf-8');
  return transcript;
}

test('handleContextMeter renders animated SVG, alerts on yellow, and deduplicates shared state', () => {
  const dir = mkdtempSync(join(tmpdir(), 'cm-hook-'));
  try {
    const artDir = join(dir, 'art');
    const transcript = makeTranscript(dir, 10, 5_000, 455_000);

    const first = handleContextMeter({
      transcriptPath: transcript,
      conversationId: 'conv-test-01',
      artifactDirectoryPath: artDir,
      invocationNum: 0,
    }, 'pre-invocation');

    const msg = first.injectSteps[0].systemMessage;
    assert.match(msg.systemMessage, /YELLOW/);
    assert.match(msg.metadata.user_markdown, /!\[🟡 Memory Context Usage/);
    assert.match(msg.metadata.user_markdown, /file:\/\//);

    const svgs = readdirSync(join(artDir, 'scratch')).filter((f) => f.startsWith('ctx_') && f.endsWith('.svg'));
    assert.equal(svgs.length, 1);
    const svgText = readFileSync(join(artDir, 'scratch', svgs[0]), 'utf-8');
    assert.match(svgText, /<svg/);
    assert.match(svgText, /<animateTransform/);

    const dup = handleContextMeter({
      transcriptPath: transcript,
      conversationId: 'conv-test-01',
      artifactDirectoryPath: artDir,
      invocationNum: 1,
    }, 'post-invocation');
    assert.deepEqual(dup, {});

    const sameStepStart = handleContextMeter({
      transcriptPath: transcript,
      conversationId: 'conv-test-01',
      artifactDirectoryPath: artDir,
      invocationNum: 0,
    }, 'pre-invocation');
    assert.deepEqual(sameStepStart, {});
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('handleContextMeter resets alert level when usage returns to green and re-alerts on next crossing', () => {
  const dir = mkdtempSync(join(tmpdir(), 'cm-reset-'));
  try {
    const artDir = join(dir, 'art');
    mkdirSync(artDir, { recursive: true });
    const tYellow1 = makeTranscript(dir, 1, 10_000, 450_000);
    const r1 = handleContextMeter({ transcriptPath: tYellow1, conversationId: 'c2', artifactDirectoryPath: artDir, invocationNum: 0 });
    assert.match(r1.injectSteps[0].systemMessage.systemMessage, /YELLOW/);

    const tGreen = makeTranscript(dir, 2, 10_000, 100_000);
    const r2 = handleContextMeter({ transcriptPath: tGreen, conversationId: 'c2', artifactDirectoryPath: artDir, invocationNum: 0 });
    assert.equal(r2.injectSteps[0].systemMessage.systemMessage, '');

    const tYellow2 = makeTranscript(dir, 3, 10_000, 470_000);
    const r3 = handleContextMeter({ transcriptPath: tYellow2, conversationId: 'c2', artifactDirectoryPath: artDir, invocationNum: 0 });
    assert.match(r3.injectSteps[0].systemMessage.systemMessage, /YELLOW/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('handleContextMeter fails open on missing transcript', () => {
  assert.deepEqual(handleContextMeter({}), {});
  assert.deepEqual(handleContextMeter({ transcriptPath: '/nonexistent/path/transcript.jsonl' }), {});
});
