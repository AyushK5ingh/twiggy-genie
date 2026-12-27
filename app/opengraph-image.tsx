import { ImageResponse } from 'next/og';

export const size = { width: 1200, height: 630 };
export const contentType = 'image/png';
export const alt = 'Twiggy Genie: say what you feel like eating';

export default function Image() {
  return new ImageResponse(
    <div style={{ width: '100%', height: '100%', display: 'flex', flexDirection: 'column', justifyContent: 'space-between', padding: 80, background: '#12452f', color: '#fff' }}>
      <div style={{ display: 'flex', fontSize: 40 }}>Twiggy<span style={{ color: '#f4b52e', marginLeft: 12 }}>Genie</span></div>
      <div style={{ display: 'flex', fontSize: 104, lineHeight: 1.02, letterSpacing: -4, maxWidth: 1000 }}>Say what you feel like eating.</div>
      <div style={{ display: 'flex', fontSize: 34, color: '#cfe3d7' }}>Checks your diet, allergies and budget. Orders only after your yes.</div>
    </div>, size);
}
