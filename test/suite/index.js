const Mocha = require('mocha');
const path = require('path');

/**
 * @returns {Promise<void>}
 */
function run() {
  const mocha = new Mocha({
    ui: 'bdd',
    color: true,
  });

  mocha.addFile(path.resolve(__dirname, 'extension.test.js'));
  mocha.addFile(path.resolve(__dirname, 'protocol.test.js'));
  mocha.addFile(path.resolve(__dirname, 'agent.test.js'));
  mocha.addFile(path.resolve(__dirname, 'systemPrompt.test.js'));
  mocha.addFile(path.resolve(__dirname, 'compression.test.js'));
  mocha.addFile(path.resolve(__dirname, 'permissions.test.js'));
  mocha.addFile(path.resolve(__dirname, 'permissionReview.test.js'));
  mocha.addFile(path.resolve(__dirname, 'tools.test.js'));

  return new Promise((resolve, reject) => {
    mocha.run((failures) => {
      if (failures > 0) {
        reject(new Error(`${failures} tests failed`));
      } else {
        resolve();
      }
    });
  });
}

module.exports = { run };
