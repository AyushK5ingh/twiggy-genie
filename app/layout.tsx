import type { Metadata, Viewport } from 'next';
import './globals.css';

export const metadata: Metadata = {
  metadataBase: new URL(process.env.VERCEL_PROJECT_PRODUCTION_URL ? `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL}` : 'http://localhost:3000'),
  title: 'Twiggy Genie: order food by asking',
  description: 'Tell Genie what you feel like eating. It respects your diet, allergies and budget, and never orders without your yes.',
  applicationName: 'Twiggy Genie', appleWebApp: { capable: true, title: 'Twiggy Genie' },
};
export const viewport: Viewport = { width: 'device-width', initialScale: 1, themeColor: '#12452f' };

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return <html lang="en"><body>{children}</body></html>;
}
