const fs = require('fs');
const os = require('os');
const path = require('path');
const { expect } = require('chai');

const extPath = path.resolve(__dirname, '../../dist/extension.js');

describe('Agent Tools', () => {
  let workspaceRoot;
  let createTools;

  before(() => {
    ({ createTools } = require(extPath));
  });

  beforeEach(() => {
    workspaceRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'mini-claude-tools-'));
    fs.writeFileSync(path.join(workspaceRoot, 'sample.txt'), 'alpha\nbeta\ngamma\ndelta', 'utf8');
  });

  afterEach(() => {
    fs.rmSync(workspaceRoot, { recursive: true, force: true });
  });

  it('does not expose list_directory', () => {
    const tools = createTools(workspaceRoot);

    expect(tools).to.not.have.property('listDirectory');
  });

  it('read_file returns all lines with line numbers by default', async () => {
    const { readFile } = createTools(workspaceRoot);

    const result = await readFile.invoke({ filePath: 'sample.txt' });

    expect(result).to.equal('1: alpha\n2: beta\n3: gamma\n4: delta\n\nShowing lines 1-4 of 4.');
  });

  it('read_file starts at offset line when provided', async () => {
    const { readFile } = createTools(workspaceRoot);

    const result = await readFile.invoke({ filePath: 'sample.txt', offset: 2 });

    expect(result).to.equal('3: gamma\n4: delta\n\nShowing lines 3-4 of 4.');
  });

  it('read_file limits returned lines when limit is provided', async () => {
    const { readFile } = createTools(workspaceRoot);

    const result = await readFile.invoke({ filePath: 'sample.txt', offset: 1, limit: 2 });

    expect(result).to.equal(
      '2: beta\n3: gamma\n\n... (truncated)\nShowing lines 2-3 of 4.\nUse offset=3 limit=2 to continue.',
    );
  });

  it('read_file defaults to a bounded preview for large files', async () => {
    const content = Array.from({ length: 1001 }, (_, i) => `line ${i + 1}`).join('\n');
    fs.writeFileSync(path.join(workspaceRoot, 'large.txt'), content, 'utf8');
    const { readFile } = createTools(workspaceRoot);

    const result = await readFile.invoke({ filePath: 'large.txt' });

    expect(result).to.contain('1: line 1');
    expect(result).to.contain('1000: line 1000');
    expect(result).to.not.contain('1001: line 1001');
    expect(result).to.contain('Use offset=1000 limit=1000 to continue.');
  });

  it('read_file caps requested limit at the hard line maximum', async () => {
    const content = Array.from({ length: 2001 }, (_, i) => `line ${i + 1}`).join('\n');
    fs.writeFileSync(path.join(workspaceRoot, 'huge.txt'), content, 'utf8');
    const { readFile } = createTools(workspaceRoot);

    const result = await readFile.invoke({ filePath: 'huge.txt', limit: 3000 });

    expect(result).to.contain('2000: line 2000');
    expect(result).to.not.contain('2001: line 2001');
    expect(result).to.contain('Use offset=2000 limit=2000 to continue.');
  });

  it('read_file rejects binary files', async () => {
    fs.writeFileSync(path.join(workspaceRoot, 'binary.bin'), Buffer.from([0x61, 0x00, 0x62]));
    const { readFile } = createTools(workspaceRoot);

    const result = await readFile.invoke({ filePath: 'binary.bin' });

    expect(result).to.equal('Error: file appears to be binary and cannot be read as text.');
  });

  it('read_file caps returned text by bytes', async () => {
    fs.writeFileSync(path.join(workspaceRoot, 'long-line.txt'), 'x'.repeat(1024 * 1024 + 1000));
    const { readFile } = createTools(workspaceRoot);

    const result = await readFile.invoke({ filePath: 'long-line.txt' });

    expect(Buffer.byteLength(result, 'utf8')).to.be.lessThan(1024 * 1024 + 500);
    expect(result).to.contain('... (truncated)');
  });

  it('write_file creates missing parent directories', async () => {
    const { writeFile } = createTools(workspaceRoot);

    const result = await writeFile.invoke({
      filePath: 'nested/deep/output.txt',
      content: 'created',
    });

    expect(result).to.equal('File written: nested/deep/output.txt (7 chars)');
    expect(fs.readFileSync(path.join(workspaceRoot, 'nested/deep/output.txt'), 'utf8')).to.equal(
      'created',
    );
  });

  it('write_file allows ordinary files without confirmation', async () => {
    let confirmCalls = 0;
    const { writeFile } = createTools(workspaceRoot, async () => {
      confirmCalls += 1;
      return false;
    });

    const result = await writeFile.invoke({
      filePath: 'ordinary.txt',
      content: 'created',
    });

    expect(result).to.equal('File written: ordinary.txt (7 chars)');
    expect(confirmCalls).to.equal(0);
    expect(fs.readFileSync(path.join(workspaceRoot, 'ordinary.txt'), 'utf8')).to.equal('created');
  });

  it('write_file asks before writing protected paths', async () => {
    let confirmCalls = 0;
    const { writeFile } = createTools(workspaceRoot, async (_id, toolName, args) => {
      confirmCalls += 1;
      expect(toolName).to.equal('write_file');
      expect(args.filePath).to.equal('package.json');
      return false;
    });

    const result = await writeFile.invoke({
      filePath: 'package.json',
      content: '{"changed":true}',
    });

    expect(result).to.equal('User rejected this operation.');
    expect(confirmCalls).to.equal(1);
    expect(fs.existsSync(path.join(workspaceRoot, 'package.json'))).to.equal(false);
  });

  it('write_file denies protected paths when confirmation is unavailable', async () => {
    const { writeFile } = createTools(workspaceRoot);

    const result = await writeFile.invoke({
      filePath: 'package.json',
      content: '{"changed":true}',
    });

    expect(result).to.equal('Permission denied: confirmation unavailable.');
    expect(fs.existsSync(path.join(workspaceRoot, 'package.json'))).to.equal(false);
  });

  it('read_file denies secret files', async () => {
    fs.writeFileSync(path.join(workspaceRoot, '.env'), 'TOKEN=secret', 'utf8');
    const { readFile } = createTools(workspaceRoot);

    const result = await readFile.invoke({ filePath: '.env' });

    expect(result).to.equal('Permission denied: secret path.');
  });

  it('edit_file replaces a unique match', async () => {
    const { editFile } = createTools(workspaceRoot);

    const result = await editFile.invoke({
      filePath: 'sample.txt',
      oldString: 'beta',
      newString: 'BETA',
    });

    expect(result).to.equal('File edited: sample.txt (1 replacement)');
    expect(fs.readFileSync(path.join(workspaceRoot, 'sample.txt'), 'utf8')).to.equal(
      'alpha\nBETA\ngamma\ndelta',
    );
  });

  it('edit_file allows ordinary files without confirmation', async () => {
    let confirmCalls = 0;
    const { editFile } = createTools(workspaceRoot, async () => {
      confirmCalls += 1;
      return false;
    });

    const result = await editFile.invoke({
      filePath: 'sample.txt',
      oldString: 'beta',
      newString: 'BETA',
    });

    expect(result).to.equal('File edited: sample.txt (1 replacement)');
    expect(confirmCalls).to.equal(0);
  });

  it('edit_file rejects non-unique matches unless replaceAll is set', async () => {
    fs.writeFileSync(path.join(workspaceRoot, 'repeat.txt'), 'one fish one fish', 'utf8');
    const { editFile } = createTools(workspaceRoot);

    const result = await editFile.invoke({
      filePath: 'repeat.txt',
      oldString: 'one',
      newString: 'two',
    });

    expect(result).to.equal(
      'Error: old_string is not unique (2 occurrences). Use replace_all option or provide a more specific string.',
    );
    expect(fs.readFileSync(path.join(workspaceRoot, 'repeat.txt'), 'utf8')).to.equal(
      'one fish one fish',
    );
  });

  it('edit_file replaces all matches when replaceAll is set', async () => {
    fs.writeFileSync(path.join(workspaceRoot, 'repeat.txt'), 'one fish one fish', 'utf8');
    const { editFile } = createTools(workspaceRoot);

    const result = await editFile.invoke({
      filePath: 'repeat.txt',
      oldString: 'one',
      newString: 'two',
      replaceAll: true,
    });

    expect(result).to.equal('File edited: repeat.txt (2 replacements)');
    expect(fs.readFileSync(path.join(workspaceRoot, 'repeat.txt'), 'utf8')).to.equal(
      'two fish two fish',
    );
  });

  it('edit_file returns an error when oldString is missing', async () => {
    const { editFile } = createTools(workspaceRoot);

    const result = await editFile.invoke({
      filePath: 'sample.txt',
      oldString: 'missing',
      newString: 'replacement',
    });

    expect(result).to.equal('Error: old_string not found in file. Consider using write_file instead.');
    expect(fs.readFileSync(path.join(workspaceRoot, 'sample.txt'), 'utf8')).to.equal(
      'alpha\nbeta\ngamma\ndelta',
    );
  });

  it('edit_file rejects an empty oldString', async () => {
    const { editFile } = createTools(workspaceRoot);

    try {
      await editFile.invoke({
        filePath: 'sample.txt',
        oldString: '',
        newString: 'prefix',
      });
      throw new Error('Expected edit_file to reject empty oldString');
    } catch (error) {
      expect(String(error)).to.contain('oldString');
    }
  });

  it('glob lists files matching a fileGlob filter', async () => {
    fs.mkdirSync(path.join(workspaceRoot, 'src/nested'), { recursive: true });
    fs.writeFileSync(path.join(workspaceRoot, 'src/app.ts'), 'const app = true;', 'utf8');
    fs.writeFileSync(path.join(workspaceRoot, 'src/nested/view.tsx'), '<View />', 'utf8');
    fs.writeFileSync(path.join(workspaceRoot, 'src/style.css'), '.app {}', 'utf8');
    const { glob } = createTools(workspaceRoot);

    const result = await glob.invoke({ fileGlob: 'src/**/*.ts*' });

    expect(result).to.equal('src/app.ts\nsrc/nested/view.tsx');
  });

  it('glob filters secret paths from results', async () => {
    fs.writeFileSync(path.join(workspaceRoot, '.env.local'), 'TOKEN=secret', 'utf8');
    fs.mkdirSync(path.join(workspaceRoot, 'certs'), { recursive: true });
    fs.writeFileSync(path.join(workspaceRoot, 'certs/dev.pem'), 'secret', 'utf8');
    const { glob } = createTools(workspaceRoot);

    const result = await glob.invoke({ fileGlob: '**/*', maxResults: 20 });

    expect(result).to.contain('sample.txt');
    expect(result).to.not.contain('.env.local');
    expect(result).to.not.contain('certs/dev.pem');
  });

  it('list_files recursively matches file name patterns', async () => {
    fs.mkdirSync(path.join(workspaceRoot, 'src/nested'), { recursive: true });
    fs.writeFileSync(path.join(workspaceRoot, 'src/app.ts'), 'const app = true;', 'utf8');
    fs.writeFileSync(path.join(workspaceRoot, 'src/nested/view.ts'), 'const view = true;', 'utf8');
    fs.writeFileSync(path.join(workspaceRoot, 'src/readme.md'), '# docs', 'utf8');
    const { listFiles } = createTools(workspaceRoot);

    const result = await listFiles.invoke({ dirPath: 'src', pattern: '*.ts', maxDepth: 3 });

    expect(result).to.equal('src/app.ts\nsrc/nested/view.ts');
  });

  it('list_files filters secret paths from results', async () => {
    fs.writeFileSync(path.join(workspaceRoot, '.env.local'), 'TOKEN=secret', 'utf8');
    const { listFiles } = createTools(workspaceRoot);

    const result = await listFiles.invoke({ pattern: '*' });

    expect(result).to.contain('sample.txt');
    expect(result).to.not.contain('.env.local');
  });

  it('grep searches content only inside files matching fileGlob', async () => {
    fs.mkdirSync(path.join(workspaceRoot, 'src'), { recursive: true });
    fs.writeFileSync(path.join(workspaceRoot, 'src/app.ts'), 'alpha\nneedle here', 'utf8');
    fs.writeFileSync(path.join(workspaceRoot, 'src/readme.md'), 'needle in docs', 'utf8');
    const { grep } = createTools(workspaceRoot);

    const result = await grep.invoke({ fileGlob: 'src/**/*.ts', contentPattern: 'needle' });

    expect(result).to.equal('src/app.ts:2:needle here');
  });

  it('execute_command asks before ordinary commands and denies dangerous commands', async () => {
    const calls = [];
    const { executeCommand } = createTools(workspaceRoot, async (_id, toolName, args) => {
      calls.push({ toolName, args });
      return false;
    });

    const ordinaryResult = await executeCommand.invoke({ command: 'pwd' });
    const dangerousResult = await executeCommand.invoke({ command: 'sudo rm -rf /' });

    expect(ordinaryResult).to.equal('User rejected this operation.');
    expect(dangerousResult).to.equal('Permission denied: dangerous command.');
    expect(calls).to.have.lengthOf(1);
    expect(calls[0].toolName).to.equal('execute_command');
  });

  it('execute_command denies ordinary commands when confirmation is unavailable', async () => {
    const { executeCommand } = createTools(workspaceRoot);

    const result = await executeCommand.invoke({ command: 'pwd' });

    expect(result).to.equal('Permission denied: confirmation unavailable.');
  });
});
