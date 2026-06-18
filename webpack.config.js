const path = require('path');
const HtmlWebpackPlugin = require('html-webpack-plugin');

/** @type {import('webpack').Configuration[]} */
module.exports = (env, argv) => {
  const mode = argv.mode || 'production';
  const isDev = mode === 'development';

  /** @type {import('webpack').Configuration} */
  const common = {
    cache: {
      type: 'filesystem',
      cacheDirectory: path.resolve(__dirname, 'node_modules/.cache/webpack'),
    },
    devtool: isDev ? 'eval-cheap-module-source-map' : false,
    infrastructureLogging: { level: 'log' },
  };

  return [
    // Entry 1: Extension (Node.js / CommonJS)
    {
      ...common,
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
            loader: 'esbuild-loader',
            options: {
              loader: 'ts',
              target: 'es2022',
            },
          },
        ],
      },
    },

    // Entry 2: Webview (React / Browser)
    {
      ...common,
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
            loader: 'esbuild-loader',
            options: {
              loader: 'tsx',
              target: 'es2022',
            },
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
    },
  ];
};
