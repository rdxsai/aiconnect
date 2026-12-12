import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { ToolDefinition } from '../types.ts';
import { decideApproval } from './approvalPolicy.ts';
import type { ApprovalPolicy, ApprovalRule } from './approvalPolicy.ts';

function bookshopTool(name: string, readOnlyHint: boolean): ToolDefinition {
  return { name, description: `The bookshop's ${name}`, inputSchema: {}, annotations: { readOnlyHint } };
}

const TOOLS: Record<string, ToolDefinition> = {
  place_order: bookshopTool('place_order', false),
  search_books: bookshopTool('search_books', true),
};

// The decision for a call the model made to one of the tools above, or to a tool it was not offered.
function decide(policy: ApprovalPolicy, name: string, args: Record<string, unknown> = {}, approvedKinds?: Set<string>) {
  return decideApproval({ call: { id: 'call_1', name, arguments: args }, tool: TOOLS[name], policy, approvedKinds });
}

test('refuses a call to a tool the model was not offered, before any rule and in every mode', () => {
  const policy: ApprovalPolicy = { mode: 'trust', rules: [{ tool: 'delete_user', effect: 'allow' }] };
  assert.deepEqual(decide(policy, 'delete_user'), { action: 'deny', reason: 'not-offered' });
});

test('settles a call that no rule, approved kind or read only hint settled by the mode', () => {
  assert.deepEqual(decide({ mode: 'ask' }, 'place_order'), { action: 'ask', reason: 'mode' });
  assert.deepEqual(decide({ mode: 'auto' }, 'place_order'), { action: 'classify', reason: 'mode' });
  assert.deepEqual(decide({ mode: 'trust' }, 'place_order'), { action: 'run', reason: 'mode' });
});

test('runs a tool annotated read only, and a tool whose kind the visitor approved, before the mode is read', () => {
  assert.deepEqual(decide({ mode: 'ask' }, 'search_books'), { action: 'run', reason: 'read-only' });
  const approved = new Set(['place_order', 'search_books']);
  assert.deepEqual(decide({ mode: 'auto' }, 'place_order', {}, approved), { action: 'run', reason: 'approved-kind' });
  assert.deepEqual(decide({ mode: 'ask' }, 'search_books', {}, approved), { action: 'run', reason: 'approved-kind' });
});

test('a rule settles a call in every mode: deny holds in Trust, and ask shows a card in Auto and Trust', () => {
  const actions = [['allow', 'run'], ['ask', 'ask'], ['deny', 'deny']] as const;
  for (const mode of ['ask', 'auto', 'trust'] as const) {
    for (const [effect, action] of actions) {
      const policy: ApprovalPolicy = { mode, rules: [{ tool: 'place_order', effect }] };
      assert.deepEqual(decide(policy, 'place_order'), { action, reason: 'rule' }, `${effect} in ${mode}`);
    }
  }
});

test('a rule settles a call before the kinds the visitor approved and the read only hint', () => {
  const policy: ApprovalPolicy = { mode: 'trust', rules: [{ tool: 'search_books', effect: 'ask' }] };
  assert.deepEqual(decide(policy, 'search_books', {}, new Set(['search_books'])), { action: 'ask', reason: 'rule' });
});

test('a rule with a condition matches only the calls that meet it, and the first rule that matches wins', () => {
  const small: ApprovalRule = { tool: 'place_order', when: (args) => Number(args.total) < 20, effect: 'allow' };
  const all: ApprovalRule = { tool: 'place_order', effect: 'deny' };
  const order = (rules: ApprovalRule[], total: number) => decide({ mode: 'ask', rules }, 'place_order', { total });
  assert.deepEqual(order([small], 90), { action: 'ask', reason: 'mode' });
  assert.deepEqual(order([small, all], 12), { action: 'run', reason: 'rule' });
  assert.deepEqual(order([small, all], 90), { action: 'deny', reason: 'rule' });
  assert.deepEqual(order([all, small], 12), { action: 'deny', reason: 'rule' });
});

test('a string names one tool exactly, and a regular expression every tool whose name it matches', () => {
  const rules: ApprovalRule[] = [
    { tool: 'order', effect: 'deny' }, { tool: 'place.order', effect: 'deny' }, { tool: /^search_/, effect: 'ask' },
  ];
  assert.deepEqual(decide({ mode: 'trust', rules }, 'place_order'), { action: 'run', reason: 'mode' });
  assert.deepEqual(decide({ mode: 'trust', rules }, 'search_books'), { action: 'ask', reason: 'rule' });
});

test('a global or sticky expression gives the same decision at every call and keeps its position', () => {
  for (const tool of [/order/g, /place_/y]) {
    const policy: ApprovalPolicy = { mode: 'trust', rules: [{ tool, effect: 'deny' }] };
    for (const attempt of [1, 2]) {
      assert.deepEqual(decide(policy, 'place_order'), { action: 'deny', reason: 'rule' }, `${tool}, call ${attempt}`);
    }
    assert.equal(tool.lastIndex, 0);
  }
});
