// Tailwind v4 подключается PostCSS-плагином — без этого файла
// `@import 'tailwindcss'` в globals.css молча не раскрывается.
export default {
  plugins: {
    '@tailwindcss/postcss': {},
  },
};
