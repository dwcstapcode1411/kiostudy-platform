import type { Metadata } from 'next';
import { Be_Vietnam_Pro } from 'next/font/google';
import 'katex/dist/katex.min.css';
import './globals.css';
import { AuthProvider } from '@/contexts/AuthContext';
import { ToastProvider } from '@/components/ui/ToastProvider';
import AppNavbar from '@/components/AppNavbar';
import MobileBottomNav from '@/components/MobileBottomNav';
import RouteSurface from '@/components/theme/RouteSurface';

const beVietnamPro = Be_Vietnam_Pro({
  subsets: ['latin', 'vietnamese'],
  weight: ['400', '500', '600', '700', '800'],
  variable: '--font-be-vietnam',
  display: 'swap',
});

export const metadata: Metadata = {
  title: 'KIOSTUDY – Học tập có khó, có bạn đây | Nền tảng học tập Lớp 6–12',
  description:
    'Nền tảng học tập thông minh cho học sinh lớp 6–12: kết nối bạn học 1-1 & nhóm Pomodoro, trợ lý AI chẩn đoán lỗ hổng kiến thức, đấu trường Quiz và Cố vấn xác thực 3 bước.',
  icons: {
    icon: '/logo.png',
    apple: '/logo.png',
  },
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="vi" className={beVietnamPro.variable}>
      <head>
        <meta charSet="utf-8" />
        <link rel="preconnect" href="https://fonts.googleapis.com" />
        <link rel="preconnect" href="https://fonts.gstatic.com" crossOrigin="anonymous" />
        {/* eslint-disable-next-line @next/next/no-page-custom-font */}
        <link
          rel="stylesheet"
          href="https://fonts.googleapis.com/css2?family=Baloo+2:wght@600;700;800&display=swap"
        />
      </head>
      <body className="kio-app-bg min-h-screen font-sans text-slate-900 antialiased selection:bg-meadow-100 selection:text-meadow-900">
        <AuthProvider>
          <ToastProvider>
            <AppNavbar />
            <RouteSurface>{children}</RouteSurface>
            <MobileBottomNav />
          </ToastProvider>
        </AuthProvider>
      </body>
    </html>
  );
}
