import type { Config } from 'tailwindcss';

const config: Config = {
  content: [
    './src/pages/**/*.{js,ts,jsx,tsx,mdx}',
    './src/components/**/*.{js,ts,jsx,tsx,mdx}',
    './src/app/**/*.{js,ts,jsx,tsx,mdx}',
  ],
  theme: {
    extend: {
      fontFamily: {
        sans: ['var(--font-be-vietnam)', 'system-ui', 'sans-serif'],
      },
      colors: {
        surface: '#F6F8FC',
        ink: {
          DEFAULT: '#0F172A',
          body: '#334155',
          muted: '#64748B',
        },
      },
      boxShadow: {
        'kio-sm':
          '0 1px 2px rgba(15, 23, 42, 0.04), 0 4px 12px -2px rgba(15, 23, 42, 0.05)',
        'kio-card':
          '0 10px 30px -12px rgba(15, 23, 42, 0.10), 0 1px 2px rgba(15, 23, 42, 0.04)',
        'kio-hover':
          '0 4px 12px rgba(15, 23, 42, 0.06), 0 20px 38px -12px rgba(79, 70, 229, 0.14)',
        'kio-indigo':
          '0 6px 20px -4px rgba(79, 70, 229, 0.36), inset 0 1px 0 rgba(255, 255, 255, 0.25)',
        'kio-amber':
          '0 6px 20px -4px rgba(245, 158, 11, 0.34), inset 0 1px 0 rgba(255, 255, 255, 0.35)',
      },
      keyframes: {
        'fade-in-up': {
          '0%': { opacity: '0', transform: 'translateY(8px)' },
          '100%': { opacity: '1', transform: 'translateY(0)' },
        },
      },
      animation: {
        'fade-in-up': 'fade-in-up 0.28s cubic-bezier(0.16, 1, 0.3, 1) forwards',
      },
    },
  },
  plugins: [],
};

export default config;
