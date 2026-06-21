const fs = require('fs');
const os = require('os');
const path = require('path');
const { expect } = require('chai');

const extPath = path.resolve(__dirname, '../../dist/extension.js');

describe('Permission Review', () => {
  let workspaceRoot;
  let reviewToolCalls;
  let createDeniedToolMessage;
  let resolveToolCallsForExecution;

  before(() => {
    ({ reviewToolCalls, createDeniedToolMessage, resolveToolCallsForExecution } = require(extPath));
  });

  beforeEach(() => {
    workspaceRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'mini-claude-review-'));
    fs.writeFileSync(path.join(workspaceRoot, 'sample.txt'), 'sample', 'utf8');
    fs.writeFileSync(path.join(workspaceRoot, 'package.json'), '{}', 'utf8');
    fs.writeFileSync(path.join(workspaceRoot, '.env'), 'TOKEN=secret', 'utf8');
  });

  afterEach(() => {
    fs.rmSync(workspaceRoot, { recursive: true, force: true });
  });

  it('allows ordinary file tool calls', async () => {
    const result = await reviewToolCalls(workspaceRoot, [
      { id: 'call-read', name: 'read_file', args: { filePath: 'sample.txt' } },
    ]);

    expect(result.pendingApprovals).to.deep.equal([]);
    expect(result.deniedMessages).to.have.lengthOf(0);
    expect(result.allowedToolCalls).to.deep.equal([
      { id: 'call-read', name: 'read_file', args: { filePath: 'sample.txt' } },
    ]);
  });

  it('creates denied tool messages for denied tool calls', async () => {
    const result = await reviewToolCalls(workspaceRoot, [
      { id: 'call-secret', name: 'read_file', args: { filePath: '.env' } },
    ]);

    expect(result.pendingApprovals).to.deep.equal([]);
    expect(result.allowedToolCalls).to.have.lengthOf(0);
    expect(result.deniedMessages).to.have.lengthOf(1);
    expect(result.deniedMessages[0].tool_call_id).to.equal('call-secret');
    expect(result.deniedMessages[0].content).to.equal('Permission denied: secret path.');
  });

  it('returns a pending approval request for ask tool calls', async () => {
    const result = await reviewToolCalls(workspaceRoot, [
      { id: 'call-write', name: 'write_file', args: { filePath: 'package.json', content: '{}' } },
    ]);

    expect(result.allowedToolCalls).to.have.lengthOf(0);
    expect(result.deniedMessages).to.have.lengthOf(0);
    expect(result.pendingApprovals).to.deep.equal([
      {
        toolCallId: 'call-write',
        toolName: 'write_file',
        args: { filePath: 'package.json', content: '{}' },
        reason: 'protected path',
      },
    ]);
  });

  it('collects every pending approval instead of stopping at the first ask', async () => {
    const result = await reviewToolCalls(workspaceRoot, [
      { id: 'call-command', name: 'execute_command', args: { command: 'pwd' } },
      { id: 'call-deny', name: 'read_file', args: { filePath: '.env' } },
      { id: 'call-write', name: 'write_file', args: { filePath: 'package.json', content: '{}' } },
    ]);

    expect(result.pendingApprovals.map((approval) => approval.toolCallId)).to.deep.equal([
      'call-command',
      'call-write',
    ]);
    expect(result.deniedMessages).to.have.lengthOf(1);
    expect(result.deniedMessages[0].tool_call_id).to.equal('call-deny');
    expect(result.allowedToolCalls).to.have.lengthOf(0);
  });

  it('truncates long approval args', async () => {
    const result = await reviewToolCalls(workspaceRoot, [
      {
        id: 'call-write',
        name: 'write_file',
        args: { filePath: 'package.json', content: 'x'.repeat(250) },
      },
    ]);

    expect(result.pendingApprovals[0].args.content).to.have.lengthOf(200);
  });

  it('requests every ask before returning executable tool calls', async () => {
    const approvals = [];
    const result = await resolveToolCallsForExecution(
      workspaceRoot,
      [
        { id: 'call-read', name: 'read_file', args: { filePath: 'sample.txt' } },
        { id: 'call-command', name: 'execute_command', args: { command: 'pwd' } },
        { id: 'call-secret', name: 'read_file', args: { filePath: '.env' } },
        {
          id: 'call-write',
          name: 'write_file',
          args: { filePath: 'package.json', content: '{}' },
        },
      ],
      (approval) => {
        approvals.push(approval.toolCallId);
        return { approved: approval.toolCallId === 'call-command' };
      },
    );

    expect(approvals).to.deep.equal(['call-command', 'call-write']);
    expect(result.executableToolCalls.map((toolCall) => toolCall.id)).to.deep.equal([
      'call-read',
      'call-command',
    ]);
    expect(result.deniedMessages.map((message) => message.tool_call_id)).to.deep.equal([
      'call-secret',
      'call-write',
    ]);
  });

  it('creates a stable rejected tool message', () => {
    const message = createDeniedToolMessage(
      { id: 'call-reject', name: 'write_file', args: {} },
      'User rejected this operation.',
    );

    expect(message.tool_call_id).to.equal('call-reject');
    expect(message.content).to.equal('User rejected this operation.');
    expect(message.status).to.equal('error');
  });
});
