import type { Config } from 'tailwindcss';

/**
 * KIOSTUDY "Meadow & Savanna" Design System
 * - `indigo` được tái ánh xạ sang thang Xanh đồng cỏ học thuật (Meadow) để toàn bộ
 *   điểm nhấn thương hiệu cũ tự động chuyển sang bảng màu mới đồng bộ.
 * - `night` giữ lại thang Indigo gốc dành riêng cho Bầu trời sao Nhật ký & bậc Kim Cương.
 */
const meadow = {
  50: '#F2FAEA',
  100: '#E3F5D2',
  200: '#C9EAA9',
  300: '#9BD46A',
  400: '#66B821',
  500: '#4A931C',
  600: '#3F8417',
  700: '#356F12',
  800: '#2E620E',
  900: '#234A0B',
  950: '#142C06',
};

const night = {
  50: '#EEF2FF',
  100: '#E0E7FF',
  200: '#C7D2FE',
  300: '#A5B4FC',
  400: '#818CF8',
  500: '#6366F1',
  600: '#4F46E5',
  700: '#4338CA',
  800: '#3730A3',
  900: '#312E81',
  950: '#1E1B4B',
};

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
        display: ['var(--font-baloo)', 'var(--font-be-vietnam)', 'system-ui', 'sans-serif'],
      },
      colors: {
        indigo: meadow,
        meadow,
        night,
        slate: {
          700: '#3F5243',
          800: '#2B3B2E',
          900: '#1B2A1E',
          950: '#0F1A11',
        },
        sky: {
          pastel: '#BCEAFF',
          mist: '#E6F7FF',
        },
        sun: {
          DEFAULT: '#FDB827',
          deep: '#F59E0B',
          soft: '#FFF4D6',
        },
        savanna: {
          50: '#FDF9F3',
          100: '#FDF6EC',
          200: '#FCEAD2',
          300: '#EFC68E',
          400: '#E3B272',
          600: '#8A5634',
          700: '#6B3E26',
          800: '#522F1C',
        },
        ocean: {
          50: '#EFFBFF',
          100: '#DFF7FF',
          200: '#C4F1FF',
          300: '#93E2FA',
          coral: '#FF80B5',
          seaweed: '#68B82E',
          navy: '#1B3142',
          deep: '#132431',
        },
        ink: {
          DEFAULT: '#1B2A1E',
          body: '#3F5243',
          muted: '#64748B',
        },
        surface: '#F4FBFF',
      },
      boxShadow: {
        'kio-sm': '0 1px 2px rgba(27, 42, 30, 0.05), 0 4px 12px -4px rgba(27, 42, 30, 0.06)',
        'kio-card': '0 6px 0 rgba(70, 130, 22, 0.07), 0 14px 30px -18px rgba(27, 42, 30, 0.18)',
        'kio-hover': '0 8px 0 rgba(70, 130, 22, 0.10), 0 22px 40px -18px rgba(27, 42, 30, 0.22)',
        'kio-ocean': '0 6px 0 rgba(27, 49, 66, 0.08), 0 14px 30px -18px rgba(27, 49, 66, 0.22)',
        'kio-savanna': '0 6px 0 rgba(107, 62, 38, 0.07), 0 14px 30px -18px rgba(82, 47, 28, 0.18)',
        'kio-indigo': '0 6px 18px -6px rgba(63, 132, 23, 0.45)',
        'kio-amber': '0 6px 18px -6px rgba(245, 158, 11, 0.45)',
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
