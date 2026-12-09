import { arrowHead, elementBounds, sceneBounds, type BoardDocument, type BoardElement } from '../shared/whiteboard.js';

export function ElementView({ element: e }: { element: BoardElement }) {
  const b = elementBounds(e);
  const style = { stroke: e.color, strokeWidth: e.strokeWidth, fill: e.fill, strokeLinecap: 'round' as const, strokeLinejoin: 'round' as const };
  if (e.type === 'text') return <text fill={e.color} fontFamily="monospace" fontSize={e.fontSize}>{e.text.split('\n').map((line, i) => <tspan key={i} x={e.x} y={e.y + e.fontSize + i * e.fontSize * 1.35}>{line || ' '}</tspan>)}</text>;
  if (e.type === 'pen') return e.points.length === 1 ? <circle cx={e.x + e.points[0].x} cy={e.y + e.points[0].y} r={e.strokeWidth / 2} fill={e.color} /> : <polyline points={e.points.map(p => `${p.x + e.x},${p.y + e.y}`).join(' ')} {...style} fill="none" />;
  if (e.type === 'rectangle') return <rect x={b.x} y={b.y} width={b.width} height={b.height} {...style} />;
  if (e.type === 'ellipse') return <ellipse cx={b.x + b.width / 2} cy={b.y + b.height / 2} rx={b.width / 2} ry={b.height / 2} {...style} />;
  return <><line x1={e.x} y1={e.y} x2={e.x + e.width} y2={e.y + e.height} {...style} />{e.type === 'arrow' && <polyline points={arrowHead(e)} {...style} fill="none" />}</>;
}

export function BoardPreview({ document, label = 'Whiteboard preview' }: { document: BoardDocument; label?: string }) {
  const bounds = sceneBounds(document.elements);
  return (
    <div className="board-preview-frame">
      <svg className="board-preview-svg" role="img" aria-label={label} viewBox={`${bounds.x} ${bounds.y} ${bounds.width} ${bounds.height}`}>
        {document.elements.map(element => <ElementView key={element.id} element={element} />)}
      </svg>
    </div>
  );
}
