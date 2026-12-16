// 顶栏头像（从 DesktopApp 外提，守住 800 行棘轮）。
import { mediaUrl } from '../platform/mediaUrl.js';

export default function ShellAvatar({ uri, name, size = 40 }) {
  const src = uri ? mediaUrl(uri) : null;
  if (src) {
    return <img src={src} alt="" style={{ width: size, height: size, borderRadius: size / 2, objectFit: 'cover', flex: 'none' }} />;
  }
  return (
    <div style={{
      width: size,
      height: size,
      borderRadius: size / 2,
      flex: 'none',
      display: 'flex',
      alignItems: 'center',
      justifyContent: 'center',
      background: '#2a2f3d',
      color: '#9aa3b5',
      fontSize: size * 0.42,
      fontWeight: 700,
    }}
    >
      {String(name || '?').slice(0, 1).toUpperCase()}
    </div>
  );
}
