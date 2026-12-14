import neostandard from 'neostandard'

export default [
  ...neostandard({
    env: ['browser'],
    ignores: ['data/**', 'dist/**', 'coverage/**']
  }),
  {
    languageOptions: {
      globals: {
        Temporal: 'readonly'
      }
    }
  }
]
