const { expect } = require('chai');

const extPath = require('path').resolve(__dirname, '../../dist/extension.js');

describe('Conversation Compression', () => {
  let splitTurns;
  let isSummaryMessage;
  let isOverBudget;
  let estimateTokens;
  let buildCompressionPrompt;

  before(() => {
    ({
      splitTurns,
      isSummaryMessage,
      isOverBudget,
      estimateTokens,
      buildCompressionPrompt,
    } = require(extPath));
  });

  // ---- splitTurns ----

  it('splitTurns groups messages by HumanMessage boundaries', () => {
    const { HumanMessage, AIMessage, ToolMessage } = require('@langchain/core/messages');

    const messages = [
      new HumanMessage('turn 1 question'),
      new AIMessage('turn 1 answer'),
      new HumanMessage('turn 2 question'),
      new AIMessage({ content: '', tool_calls: [{ id: 'tc1', name: 'read', args: {} }] }),
      new ToolMessage('result', 'tc1'),
      new AIMessage('turn 2 final'),
    ];

    const turns = splitTurns(messages);
    expect(turns).to.have.lengthOf(2);
    expect(turns[0]).to.have.lengthOf(2);
    expect(turns[1]).to.have.lengthOf(4);
  });

  it('splitTurns skips summary messages and their ack', () => {
    const { HumanMessage, AIMessage } = require('@langchain/core/messages');

    const summary = new HumanMessage('[压缩摘要] 覆盖第 1 轮\n\nsummary text');
    const ack = new AIMessage('已了解之前的对话内容。');
    const messages = [summary, ack, new HumanMessage('recent turn 1'), new AIMessage('answer 1')];

    const turns = splitTurns(messages);
    expect(turns).to.have.lengthOf(1);
    expect(turns[0][0].content).to.include('recent turn 1');
  });

  // ---- isSummaryMessage ----

  it('isSummaryMessage detects by prefix', () => {
    const { HumanMessage } = require('@langchain/core/messages');

    const summary = new HumanMessage('[压缩摘要] some content');
    const plain = new HumanMessage('hello');

    expect(isSummaryMessage(summary)).to.be.true;
    expect(isSummaryMessage(plain)).to.be.false;
  });

  // ---- token estimation ----

  it('estimateTokens sums char counts / 1.8', () => {
    const { HumanMessage, AIMessage } = require('@langchain/core/messages');
    const msgs = [new HumanMessage('hello'), new AIMessage('world')];
    const tokens = estimateTokens(msgs);
    expect(tokens).to.be.closeTo(10 / 1.8, 0.1);
  });

  // ---- buildCompressionPrompt ----

  it('buildCompressionPrompt includes turn structure', () => {
    const { HumanMessage, AIMessage } = require('@langchain/core/messages');

    const turns = [[new HumanMessage('read a file'), new AIMessage('opening file...')]];

    const prompt = buildCompressionPrompt(turns, '');
    expect(prompt).to.include('第 1 轮');
    expect(prompt).to.include('read a file');
    expect(prompt).to.include('opening file');
  });

  it('buildCompressionPrompt includes previous summary when present', () => {
    const { HumanMessage, AIMessage } = require('@langchain/core/messages');

    const turns = [[new HumanMessage('hi'), new AIMessage('hello')]];
    const prompt = buildCompressionPrompt(turns, 'old summary here');

    expect(prompt).to.include('old summary here');
  });
});
