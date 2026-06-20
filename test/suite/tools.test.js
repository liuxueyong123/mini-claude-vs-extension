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

    expect(result).to.equal('1: alpha\n2: beta\n3: gamma\n4: delta');
  });

  it('read_file starts at offset line when provided', async () => {
    const { readFile } = createTools(workspaceRoot);

    const result = await readFile.invoke({ filePath: 'sample.txt', offset: 2 });

    expect(result).to.equal('3: gamma\n4: delta');
  });

  it('read_file limits returned lines when limit is provided', async () => {
    const { readFile } = createTools(workspaceRoot);

    const result = await readFile.invoke({ filePath: 'sample.txt', offset: 1, limit: 2 });

    expect(result).to.equal('2: beta\n3: gamma');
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

  it('grep searches content only inside files matching fileGlob', async () => {
    fs.mkdirSync(path.join(workspaceRoot, 'src'), { recursive: true });
    fs.writeFileSync(path.join(workspaceRoot, 'src/app.ts'), 'alpha\nneedle here', 'utf8');
    fs.writeFileSync(path.join(workspaceRoot, 'src/readme.md'), 'needle in docs', 'utf8');
    const { grep } = createTools(workspaceRoot);

    const result = await grep.invoke({ fileGlob: 'src/**/*.ts', contentPattern: 'needle' });

    expect(result).to.equal('src/app.ts:2:needle here');
  });
});
