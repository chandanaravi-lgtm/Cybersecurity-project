/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      colors: {
        ink: { 950: '#070B16', 900: '#0B1020', 850: '#0E1428', 800: '#111831', 750: '#151D3A', 700: '#1B2547', 600: '#243056', 500: '#33407055' },
        line: '#243056',
        fg: { DEFAULT: '#E6EAF5', muted: '#A3AECB', subtle: '#7B87A8' },
        accent: { DEFAULT: '#22D3EE', strong: '#06B6D4', soft: '#22D3EE1F' },
        ai: { DEFAULT: '#A78BFA', soft: '#A78BFA1F' },
        sev: { critical: '#F43F5E', high: '#FB923C', medium: '#FACC15', low: '#38BDF8' },
        out: { pass: '#34D399', fail: '#F87171', inconclusive: '#FBBF24', error: '#94A3B8' },
      },
      fontFamily: {
        sans: ['Inter', 'ui-sans-serif', 'system-ui', '-apple-system', 'Segoe UI', 'Roboto', 'Helvetica Neue', 'Arial', 'sans-serif'],
        mono: ['ui-monospace', 'SFMono-Regular', 'Menlo', 'Consolas', 'Liberation Mono', 'monospace'],
      },
      boxShadow: { panel: '0 1px 0 0 #ffffff08 inset, 0 8px 24px -12px #00000080' },
      maxWidth: { content: '1440px' },
    },
  },
  plugins: [],
};
