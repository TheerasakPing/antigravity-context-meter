import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import {
  classifyRemainingQuota,
  classifyUsage,
  findLatestConversationId,
  formatResetCountdown,
  inferCapacity,
  parseAgentActivity,
  parseAgyUsageJson,
  parseTranscriptText,
  readTailTextBounded,
} from './meter_core.mjs';

test('classifyUsage enforces 4-level green/yellow/orange/red scale', () => {
  assert.equal(classifyUsage(449_999, 1_000_000).level, 'green');
  assert.equal(classifyUsage(450_000, 1_000_000).level, 'yellow');
  assert.equal(classifyUsage(450_000, 1_000_000).approachingOrange, true);
  assert.equal(classifyUsage(450_000, 2_000_000).level, 'yellow');
  assert.equal(classifyUsage(90_000, 200_000).level, 'yellow');
  assert.equal(classifyUsage(600_000, 1_000_000).level, 'orange');
  assert.equal(classifyUsage(799_999, 1_000_000).level, 'orange');
  assert.equal(classifyUsage(800_000, 1_000_000).level, 'red');
});

test('inferCapacity detects model capacities and overrides', () => {
  assert.equal(inferCapacity('gemini-4-neon-high'), 1_000_000);
  assert.equal(inferCapacity('claude-sonnet-5-5-medium'), 200_000);
  assert.equal(inferCapacity('auto', 500_000), 500_000);
});

test('parseTranscriptText computes input + cache_read tokens and history', () => {
  const sample = [
    'bad-line',
    JSON.stringify({ step_index: 1, type: 'PLANNER_RESPONSE', model: 'gemini-4-neon-high', input_tokens: 20_000, cache_read_tokens: 0, output_tokens: 500 }),
    JSON.stringify({ step_index: 5, type: 'PLANNER_RESPONSE', model: 'gemini-4-neon-high', input_tokens: 4_000, cache_read_tokens: 616_000, output_tokens: 700 }),
  ].join('\n');
  const parsed = parseTranscriptText(sample);
  assert.equal(parsed.available, true);
  assert.equal(parsed.usedTokens, 620_000);
  assert.equal(parsed.percent, 62.0);
  assert.equal(parsed.level, 'orange');
  assert.equal(parsed.turnsRecorded, 2);
  assert.equal(parsed.history.length, 2);
});

test('parseAgyUsageJson extracts Gemini and Claude/GPT quota pools and countdowns', () => {
  const now = Date.parse('2026-12-23T14:00:00Z');
  const sample = JSON.stringify({
    command: {
      name: 'usage',
      data: {
        groups: [
          {
            name: 'Gemini Models',
            buckets: [
              { id: 'gemini-weekly', window: 'weekly', remaining_fraction: 0.923, reset_time: '2026-12-30T06:00:00Z' },
              { id: 'gemini-5h', window: '5h', remaining_fraction: 0.18, reset_time: '2026-12-23T15:30:00Z' },
            ],
          },
          {
            name: 'Claude and GPT models',
            buckets: [
              { id: '3p-weekly', window: 'weekly', remaining_fraction: 1 },
              { id: '3p-5h', window: '5h', remaining_fraction: 0.08 },
            ],
          },
        ],
      },
    },
  });
  const parsed = parseAgyUsageJson(sample, now);
  assert.equal(parsed.available, true);
  assert.equal(parsed.groups.length, 2);
  assert.equal(parsed.groups[0].shortName, 'Gemini');
  assert.equal(parsed.groups[0].buckets[0].remainingPct, 92);
  assert.equal(parsed.groups[0].buckets[0].level, 'green');
  assert.equal(parsed.groups[0].buckets[0].resetIn, '6d 16h');
  assert.equal(parsed.groups[0].buckets[1].remainingPct, 18);
  assert.equal(parsed.groups[0].buckets[1].level, 'orange');
  assert.equal(parsed.groups[0].buckets[1].resetIn, '1h 30m');
  assert.equal(parsed.groups[1].buckets[1].level, 'red');
  assert.equal(classifyRemainingQuota(35), 'yellow');
  assert.equal(formatResetCountdown('2026-12-23T14:45:00Z', now), '45m');
});

test('readTailTextBounded reads only bounded tail bytes of large transcripts', () => {
  const dir = mkdtempSync(join(tmpdir(), 'cm-tail-'));
  try {
    const file = join(dir, 'transcript.jsonl');
    const filler = JSON.stringify({ step_index: 1, type: 'GENERIC', content: 'x'.repeat(2048) });
    const latest = JSON.stringify({ step_index: 99, type: 'PLANNER_RESPONSE', model: 'gemini-4-neon-high', input_tokens: 5000, cache_read_tokens: 455000, output_tokens: 200 });
    const big = `${Array(200).fill(filler).join('\n')}\n${latest}\n`;
    writeFileSync(file, big, 'utf-8');
    const tail = readTailTextBounded(file, Buffer.byteLength(big, 'utf-8'), 65536);
    assert.equal(tail.truncatedHead, true);
    const parsed = parseTranscriptText(tail.text);
    assert.equal(parsed.available, true);
    assert.equal(parsed.usedTokens, 460000);
    assert.equal(parsed.level, 'yellow');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('parseAgentActivity detects working, idle, waiting, role, and stale states', () => {
  const now = Date.parse('2026-12-26T06:00:00Z');
  const fresh = now - 5_000;
  const stale = now - 200_000;

  const userTurn = JSON.stringify({ step_index: 1, type: 'USER_INPUT', status: 'DONE', content: 'hi' });
  const s1 = parseAgentActivity(userTurn, now, fresh);
  assert.equal(s1.agentStatus, 'working');
  assert.equal(s1.activityLabel, 'Thinking...');

  const codingTurn = [
    userTurn,
    JSON.stringify({ step_index: 2, type: 'PLANNER_RESPONSE', status: 'DONE', tool_calls: [{ name: 'edit_file' }] }),
  ].join('\n');
  const s2 = parseAgentActivity(codingTurn, now, fresh);
  assert.equal(s2.agentStatus, 'working');
  assert.equal(s2.activeRole, '@builder');
  assert.equal(s2.activityLabel, 'Coding...');

  const askTurn = JSON.stringify({ step_index: 3, type: 'PLANNER_RESPONSE', status: 'DONE', tool_calls: [{ name: 'ask_question' }] });
  const s3 = parseAgentActivity(askTurn, now, fresh);
  assert.equal(s3.agentStatus, 'idle');
  assert.equal(s3.activityLabel, 'Waiting input');

  const doneTurn = JSON.stringify({ step_index: 4, type: 'PLANNER_RESPONSE', status: 'DONE', content: '[🧪 @verifier] All passed.' });
  const s4 = parseAgentActivity(doneTurn, now, fresh);
  assert.equal(s4.agentStatus, 'idle');
  assert.equal(s4.activeRole, '@verifier');
  assert.equal(s4.activityLabel, 'Ready');

  const staleTurn = parseAgentActivity(codingTurn, now, stale);
  assert.equal(staleTurn.agentStatus, 'idle');
  assert.equal(staleTurn.activityLabel, 'Standby');
});

test('findLatestConversationId picks conversation with newest transcript mtime', () => {
  const dir = mkdtempSync(join(tmpdir(), 'cm-latest-'));
  try {
    const oldLog = join(dir, 'brain', 'conv-old-0001', '.system_generated', 'logs');
    const newLog = join(dir, 'brain', 'conv-new-0002', '.system_generated', 'logs');
    mkdirSync(oldLog, { recursive: true });
    mkdirSync(newLog, { recursive: true });
    const oldFile = join(oldLog, 'transcript.jsonl');
    const newFile = join(newLog, 'transcript.jsonl');
    writeFileSync(oldFile, '{}\n', 'utf-8');
    writeFileSync(newFile, '{}\n', 'utf-8');
    utimesSync(oldFile, new Date('2026-12-26T01:00:00Z'), new Date('2026-12-26T01:00:00Z'));
    utimesSync(newFile, new Date('2026-12-26T02:00:00Z'), new Date('2026-12-26T02:00:00Z'));
    assert.equal(findLatestConversationId([dir]), 'conv-new-0002');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
