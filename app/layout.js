import './globals.css';

export const metadata = {
  title: 'Hyperliquid 作戰中心',
  description: 'Hyperliquid 營運、HYPE 相對強弱與部位風控儀表板'
};

export default function RootLayout({ children }) {
  return (
    <html lang="zh-Hant">
      <body>{children}</body>
    </html>
  );
}
