import type { Metadata, Viewport } from 'next';
import { SyncWaveProvider } from '@/components/SyncWaveProvider';
import './globals.css';

export const metadata: Metadata = {
  title: 'SyncWave — Synchronized Listening',
  description: 'Real-time synchronized listening rooms powered by WebRTC',
  manifest: '/manifest.json',
  appleWebApp: {
    capable: true,
    statusBarStyle: 'black-translucent',
    title: 'SyncWave',
  },
  icons: {
    icon: '/icons/icon.svg',
    apple: '/icons/icon.svg',
  },
};

export const viewport: Viewport = {
  themeColor: '#0B0B0D',
  width: 'device-width',
  initialScale: 1,
  maximumScale: 1,
  viewportFit: 'cover',
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en" className="dark">
      <body className="min-h-dvh bg-[#0B0B0D] text-[#F4F4F5] antialiased selection:bg-[#2EB88A]/25 selection:text-white">
        <SyncWaveProvider>{children}</SyncWaveProvider>
      </body>
    </html>
  );
}
