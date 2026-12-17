/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      colors: {
        ink: { DEFAULT: '#14192B', soft: '#4A5168', faint: '#7B829A' },
        chalk: { DEFAULT: '#F4F5F8', card: '#FFFFFF', line: '#E3E6EE' },
        signal: { DEFAULT: '#3150F5', dark: '#2540D6', tint: '#ECEFFF' },
        ok: { DEFAULT: '#12804A', tint: '#E4F6EC' },
        warn: { DEFAULT: '#9A5B00', tint: '#FFF1D6' },
        bad: { DEFAULT: '#B42336', tint: '#FDE8EB' },
        hold: { DEFAULT: '#5B4B9A', tint: '#EEEAFB' },
      },
      fontFamily: {
        display: ['"Bricolage Grotesque"', 'ui-sans-serif', 'system-ui', 'sans-serif'],
        sans: ['"Instrument Sans"', 'ui-sans-serif', 'system-ui', '-apple-system', 'Segoe UI', 'sans-serif'],
      },
      boxShadow: { pop: '0 12px 40px -12px rgba(20,25,43,0.35)' },
    },
  },
  plugins: [],
};
