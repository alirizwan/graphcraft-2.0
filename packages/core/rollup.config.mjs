import typescript from '@rollup/plugin-typescript';
import resolve from '@rollup/plugin-node-resolve';
import commonjs from '@rollup/plugin-commonjs';

export default {
  input: 'src/index.ts',
  output: {
    file: 'dist/amd-bundle/index.js',
    format: 'amd',
    sourcemap: true,
    amd: { id: '@lib/core' },
  },
  external: ['@lib/utils'],
  plugins: [resolve(), commonjs(), typescript({ tsconfig: './tsconfig.esm.json' })],
};
