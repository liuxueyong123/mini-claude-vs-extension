const path = require('path');
const HtmlWebpackPlugin = require('html-webpack-plugin');

/** @type {import('webpack').Configuration[]} */
module.exports = (env, argv) => {
  const mode = argv.mode || 'production';
  const isDev = mode === 'development';

  return [
    // Entry 1: Extension (Node.js / CommonJS)
    {
      target: 'node',
      mode,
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
      devtool: isDev ? 'eval-source-map' : false,
      infrastructureLogging: { level: 'log' },
    },

    // Entry 2: Webview (React / Browser)
    {
      target: 'web',
      mode,
      entry: './src/webview/index.tsx',
      output: {
        path: path.resolve(__dirname, 'dist', 'webview'),
        filename: 'bundle.js',
        clean: true,
      },
      resolve: {
        extensions: ['.tsx', '.ts', '.js', '.jsx'],
      },
      module: {
        rules: [
          {
            test: /\.tsx?$/,
            exclude: /node_modules/,
            use: 'ts-loader',
          },
          {
            test: /\.css$/,
            use: ['style-loader', 'css-loader'],
          },
        ],
      },
      plugins: [
        new HtmlWebpackPlugin({
          template: './src/webview/index.html',
          filename: 'index.html',
          inject: true,
        }),
      ],
      devtool: isDev ? 'eval-source-map' : false,
      infrastructureLogging: { level: 'log' },
    },
  ];
};
