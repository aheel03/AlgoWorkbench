import { createContext, useContext, useState } from 'react';

export const PictureRevision = createContext({ userId: '', version: 0 });

export function Avatar({ userId, name, className }: { userId: string; name: string; className: string }) {
  const revision = useContext(PictureRevision);
  const version = revision.userId === userId ? revision.version : 0;
  const src = `/api/public/pictures/${encodeURIComponent(userId)}${version ? `?v=${version}` : ''}`;
  const [loaded, setLoaded] = useState('');
  return <span className={`${className} profile-picture`}>
    {name.slice(0, 2).toUpperCase()}
    <img key={src} src={src} alt="" loading="lazy" style={{ opacity: loaded === src ? 1 : 0 }}
      onLoad={() => setLoaded(src)} onError={() => setLoaded('')} />
  </span>;
}

export async function makeThumbnail(file: File) {
  if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type)) {
    throw new Error('Choose a JPEG, PNG, or WebP image.');
  }
  if (file.size > 5 * 1024 * 1024) throw new Error('Choose an image of 5 MB or smaller.');
  const url = URL.createObjectURL(file);
  try {
    const image = new Image();
    image.src = url;
    await image.decode().catch(() => { throw new Error('The image could not be opened. Choose another file.'); });
    const side = Math.min(image.naturalWidth, image.naturalHeight);
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = 192;
    const context = canvas.getContext('2d');
    if (!context) throw new Error('This browser could not prepare your picture.');
    context.fillStyle = '#ffffff';
    context.fillRect(0, 0, 192, 192);
    context.drawImage(image, (image.naturalWidth - side) / 2, (image.naturalHeight - side) / 2, side, side, 0, 0, 192, 192);
    return canvas.toDataURL('image/jpeg', 0.85).split(',')[1];
  } finally {
    URL.revokeObjectURL(url);
  }
}
