const path = require('path');
const HtmlWebpackPlugin = require('html-webpack-plugin');
const webpack = require("webpack");
const dotenv = require("dotenv");
dotenv.config();
const CopyWebpackPlugin = require('copy-webpack-plugin');

const production = process.env.NODE_ENV === 'production';

// The same settings.json the editor's image serves, from the same variables. Without
// REGISTRY_URL the server says nothing and public/settings.json is served.
function settingsFromEnvironment() {
  const env = process.env;
  return {
    registryUrl: env.REGISTRY_URL,
    catalogPackage: env.BIOCHEF_CATALOG_PACKAGE,
    siteListRegistryUrl: env.SITE_LIST_REGISTRY_URL,
    siteListPublicKey: env.SITE_LIST_PUBLIC_KEY,
    studiesUrl: env.STUDIES_URL,
    coordinatorUrl: env.COORDINATOR_URL,
    loginIssuer: env.LS_LOGIN_ISSUER,
    loginClientId: env.BIOCHEF_EDITOR_CLIENT_ID,
  };
}

module.exports = {
  entry: './src/index.tsx',
  output: {
    path: path.resolve(__dirname, 'dist'),
    filename: '[name].[contenthash].js',
    publicPath: 'auto',
    webassemblyModuleFilename: 'wasm/[hash].wasm',
  },
  module: {
    rules: [
      {
        test: /\.(js|tsx?)$/,
        exclude: /node_modules|public\/wasm/,
        use: {
          loader: 'babel-loader',
          options: {
            presets: ['@babel/preset-env', '@babel/preset-react', '@babel/preset-typescript'],
          },
        },
      },
      {
        test: /\.css$/,
        use: ['style-loader', { loader: 'css-loader', options: { importLoaders: 1 } }, 'postcss-loader'],
      },
      {
        test: /\.wasm$/,
        type: 'webassembly/async',
      },
      {
        test: /\.svg$/,
        type: 'asset/inline',
      },
      {
        test: /\.m?js/,
        resolve: {
          fullySpecified: false
        }
      },
    ],
  },
  plugins: [
    new HtmlWebpackPlugin({
      template: './public/index.html',
      templateParameters: {
        process: {
          env: {
            NODE_ENV: process.env.NODE_ENV
          }
        }
      }
    }),
    new webpack.ProvidePlugin({
      Buffer: ['buffer', 'Buffer'],
      process: 'process/browser',
      React: 'react',
    }),
    new CopyWebpackPlugin({
      patterns: [
        {
          from: 'public',
          to: '',
          globOptions: {
            ignore: ['**/index.html'],
          },
        },
        // The templates the builder offers, with their index.
        { from: 'examples/workflows', to: 'examples/workflows' },
      ],
    }),
    new webpack.DefinePlugin({
      // A production build never opens a catalogue nobody signed.
      "process.env.BIOCHEF_ALLOW_UNSIGNED_LOCAL_CATALOG": JSON.stringify(
        production ? undefined : process.env.BIOCHEF_ALLOW_UNSIGNED_LOCAL_CATALOG,
      ),
    }),
  ],
  resolve: {
    fallback: {
      crypto: false,
      stream: require.resolve('stream-browserify'),
      buffer: require.resolve('buffer/'),
      path: require.resolve('path-browserify'),
      fs: false,
      vm: require.resolve('vm-browserify'),
    },
    alias: {
      wasm: path.resolve(__dirname, 'public/wasm'),
    },
    extensions: ['.js', '.jsx', '.ts', '.tsx', '.wasm'], // Ensure .wasm files are resolved
  },
  experiments: {
    asyncWebAssembly: true,
    topLevelAwait: true,
  },
  devServer: {
    static: {
      directory: path.join(__dirname, 'public'),
    },
    compress: true,
    host: '0.0.0.0',       // Added this line to specify the host
    port: 8082,            // Changed the port to 8082
    historyApiFallback: true,
    open: true,
    setupMiddlewares: (middlewares) => {
      if (process.env.REGISTRY_URL) {
        middlewares.unshift({
          name: 'settings',
          path: '/settings.json',
          middleware: (req, res) => {
            res.setHeader('Content-Type', 'application/json');
            res.setHeader('Cache-Control', 'no-store');
            res.end(JSON.stringify(settingsFromEnvironment()));
          },
        });
      }
      return middlewares;
    },
  },
  optimization: {
    splitChunks: {
      chunks: 'all',
    },
  },
  performance: {
    maxAssetSize: 5000000, // 5 MB
    maxEntrypointSize: 5000000, // 5 MB
  },
};
