const path = require('path');

/** @type {import('webpack').Configuration} */
module.exports = (env, argv) => ({
  target: 'node',
  mode: argv.mode || 'production',
  entry: './src/extension.ts',
  output: {
    path: path.resolve(__dirname, 'dist'),
    filename: 'extension.js',
    libraryTarget: 'commonjs2',
    clean: true,
  },
  externals: {
    vscode: 'commonjs vscode',
  },
  resolve: {
    extensions: ['.ts', '.js'],
  },
  module: {
    rules: [
      {
        test: /\.ts$/,
        exclude: /node_modules/,
        use: 'ts-loader',
      },
    ],
  },
  devtool: argv.mode === 'development' ? 'eval-source-map' : 'source-map',
  infrastructureLogging: {
    level: 'log',
  },
});
