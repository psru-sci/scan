import './globals.css';

export const metadata = {
  title: 'สแกน • Scan to PDF',
  description: 'ถ่ายภาพเอกสาร แปลงเป็น PDF ขนาด A4 พร้อมฟิลเตอร์สแกนอัตโนมัติ และถอดข้อความด้วย AI',
};

export default function RootLayout({ children }) {
  return (
    <html lang="th">
      <body>{children}</body>
    </html>
  );
}
